import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdir, mkdtemp, readFile, symlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { Client } from 'pg';
import { targetReceipt } from '../target.js';
import { applyBundle, transaction } from '../apply.js';
import { digest, keyFor, readCatalogue, schema, sha256, wireIndex } from '../catalogue.js';
import { makePayload, seal } from '../plan.js';

const socket = process.env.WATCHLIST_DEPLOY_FIXTURE_SOCKET;
const port = Number(process.env.WATCHLIST_DEPLOY_FIXTURE_PORT);
const queryPath = new URL('../../../sql/012_add_tmdb_catalogue.sql',import.meta.url);
const connect = async user => {
    const client = new Client({host:socket,port,database:'watchlist_deployment_fixture',user,options:'-c timezone=UTC'});
    await client.connect();
    return client;
};

test('isolated PostgreSQL verifies restricted transactional catalogue changes and rollback', {skip:!socket}, async()=>{
    const setup=await connect('postgres');
    try {
        await setup.query(await readFile(queryPath,'utf8'));
        await setup.query(`CREATE ROLE watchlist_deployment_login LOGIN;
            CREATE ROLE watchlist_runtime_fixture LOGIN;
            GRANT USAGE ON SCHEMA tmdb_catalogue TO watchlist_deployment_login, watchlist_runtime_fixture;
            GRANT SELECT ON ALL TABLES IN SCHEMA tmdb_catalogue TO watchlist_deployment_login, watchlist_runtime_fixture;
            GRANT INSERT, UPDATE ON tmdb_catalogue.series,tmdb_catalogue.seasons,tmdb_catalogue.episodes,
                tmdb_catalogue.artwork_files,tmdb_catalogue.artwork_links TO watchlist_deployment_login`);
        const columns="id,name,first_air_date,vote_average,vote_count,metadata,fetched_at";
        await setup.query(`INSERT INTO tmdb_catalogue.series (${columns}) VALUES (1,'Original',NULL,8,2,'{}','2026-01-01Z')`);
        const before=await readCatalogue(setup);
        const base=seal({format:1,previous:null,source:{commit:'a'.repeat(40),changes:'b'.repeat(64)},schema,
            requires:{node:'24',postgres:17},classification:'private',application:{}, artwork:{}, records:wireIndex(before),ranking:null});
        const client=await connect('watchlist_deployment_login');
        const reader=await connect('watchlist_runtime_fixture');
        try {
            await assert.rejects(reader.query("UPDATE tmdb_catalogue.series SET name='blocked'"),{code:'42501'});
            await assert.rejects(client.query('DELETE FROM tmdb_catalogue.series'),{code:'42501'});
            await setup.query('BEGIN');
            const artwork=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==','base64');
            const hash=sha256(artwork), path='tmdb/'+hash.slice(0,2)+'/'+hash+'.png';
            await setup.query("UPDATE tmdb_catalogue.series SET vote_average=8.2,vote_count=3 WHERE id=1");
            await setup.query(`INSERT INTO tmdb_catalogue.series (${columns}) VALUES (2,'New',NULL,NULL,0,'{"specific":null}','2026-01-01Z')`);
            await setup.query(`INSERT INTO tmdb_catalogue.seasons VALUES (20,2,1,NULL,NULL,NULL,'{}','2026-01-01Z');
                INSERT INTO tmdb_catalogue.episodes VALUES (30,20,1,NULL,NULL,NULL,'{}','2026-01-01Z'),
                    (31,20,2,NULL,NULL,NULL,'{}','2026-01-01Z')`);
            await setup.query("INSERT INTO tmdb_catalogue.artwork_files VALUES ($1,'catalogue',$2,'image/png',$3,1,1,'2026-01-01Z')",[hash,path,artwork.length]);
            await setup.query(`INSERT INTO tmdb_catalogue.artwork_links (id,series_id,season_id,episode_id,kind,variant,source_path,content_hash,state)
                OVERRIDING SYSTEM VALUE VALUES (101,2,NULL,NULL,'poster','w342','/test.jpg',$1,'verified'),
                (102,NULL,20,NULL,'poster','w342','/test.jpg',$1,'verified')`,[hash]);
            const after=await readCatalogue(setup);
            await setup.query('ROLLBACK');
            const {id,...body}=base;
            const next=seal({...body,previous:id,records:wireIndex(after),artwork:{[path]:{hash,bytes:artwork.length}}});
            const changes=Object.fromEntries(Object.entries(after).map(([table,rows])=>[table,Object.fromEntries(rows.map(({raw,row})=>[keyFor(table,row),raw]))]));
            const payload=makePayload(base,next,changes);
            assert.equal(Object.keys(payload.artwork).length,1);
            assert.deepEqual(Object.values(payload.records).map(rows=>rows.length),[2,1,2,1,2]);
            // Force a real FK violation after the series and season writes.
            const broken=structuredClone(payload);
            broken.records.episodes[0].raw=broken.records.episodes[0].raw.replace('"season_id": 20','"season_id": 99999');
            await assert.rejects(transaction(client,targetReceipt(base),targetReceipt(next),broken,async()=>{}),{code:'23503'});
            assert.deepEqual(wireIndex(await readCatalogue(setup)),base.records);
            await assert.rejects(transaction(client,targetReceipt(base),targetReceipt(next),payload,async()=>{throw Error('Recovery write failed');}),/Recovery write failed/);
            assert.deepEqual(wireIndex(await readCatalogue(setup)),base.records);
            const root=await mkdtemp(join(tmpdir(),'watchlist-compact-combined-'));
            const staging=join(root,'incoming');
            const image=join(staging,'artwork',path);
            for (const dir of ['artwork','releases/'+base.id,dirname(image)]) await mkdir(dir.startsWith('/')?dir:join(root,dir),{recursive:true});
            await writeFile(join(root,'accepted.json'),JSON.stringify(targetReceipt(base)));
            await symlink('releases/'+base.id,join(root,'current'));
            const options={root,staging,payload,approved:digest(payload),connect:()=>connect('watchlist_deployment_login'),health:async()=>{}};
            await assert.rejects(applyBundle(options),{code:'ENOENT'});
            await writeFile(image,artwork);
            assert.equal(await applyBundle(options),'applied');
            assert.equal(await applyBundle(options),'already-applied');
            assert.deepEqual(await readFile(join(root,'artwork',path)),artwork);
            const recovery=JSON.parse(await readFile(join(root,'recovery-'+next.id+'.json')));
            assert.match(recovery.series.find(row=>row.key==='1').raw,/Original/);
            assert.equal(recovery.series.find(row=>row.key==='2').raw,null);
            assert.deepEqual(wireIndex(await readCatalogue(reader)),next.records);
            await assert.rejects(transaction(client,targetReceipt(base),targetReceipt(next),payload,async()=>{}),/stale/);
            const original=before.series[0].raw;
            const {id:active,...activeBody}=next;
            const recovered=seal({...activeBody,previous:active,records:{...next.records,
                series:{...next.records.series,'1':base.records.series['1']}}});
            const compensation=makePayload(next,recovered,{series:{1:original}});
            await transaction(client,targetReceipt(next),targetReceipt(recovered),compensation,async()=>{});
            assert.deepEqual(wireIndex(await readCatalogue(reader)),recovered.records);
            console.log('Synthetic PostgreSQL delta JSON bytes:',Buffer.byteLength(JSON.stringify(payload)+'\n'));
        } finally { await reader.end(); await client.end(); }
    } finally { await setup.end(); }
});
