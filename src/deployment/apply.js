import { mkdir, readlink, realpath, rmdir, statfs, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { assertSchema, digest, previousRows, scanFingerprints, writeCatalogue } from './catalogue.js';
import { appPath, descriptorCheck } from './plan.js';
import { addRecord, inspectTarget, inspectTransition } from './target.js';
import { installArtwork, prepareRelease, publishJson, readJson, switchRelease, verifyFile } from './files.js';

export async function transaction(client, base, next, payload, beforeCommit) {
    await client.query('BEGIN ISOLATION LEVEL SERIALIZABLE');
    try {
        await client.query("SET LOCAL TIME ZONE 'UTC'");
        await client.query("SET LOCAL lock_timeout = '5s'");
        await client.query('SELECT pg_advisory_xact_lock(169485)');
        await assertSchema(client);
        if (digest(await scanFingerprints(client,addRecord)) !== digest(base.records)) throw new Error('Target catalogue fingerprint is stale');
        const recovery = await previousRows(client,payload.records);
        await writeCatalogue(client,payload.records);
        if (digest(await scanFingerprints(client,addRecord)) !== digest(next.records)) throw new Error('Resulting catalogue fingerprint does not match');
        await beforeCommit(recovery);
        await client.query('COMMIT');
    } catch (error) {
        await client.query('ROLLBACK');
        throw error;
    }
}

async function withLock(root, operation) {
    const lock = join(root,'.deployment-lock');
    await mkdir(lock);
    try { return await operation(); } finally { await rmdir(lock); }
}

export async function applyBundle({ root, staging, approved, payload, connect, restart, health }) {
    if (digest(payload) !== approved) throw new Error('Owner-approved payload digest does not match');
    root = await realpath(root);
    return withLock(root,async()=>{
        const acceptedPath = join(root,'accepted.json');
        const pending = join(root,'pending.json');
        const base = inspectTarget(await readJson(acceptedPath),appPath,descriptorCheck);
        const existing = await readJson(pending).catch(error=>{ if (error.code !== 'ENOENT') throw error; return null; });
        if (existing) throw new Error('A pending deployment requires operator review');
        if (base.ranking) await verifyFile(join(root,'private'),'rankings.json',base.ranking);
        if (base.id === payload.next && base.receipt === payload.target?.receipt) return 'already-applied';
        const next = inspectTransition(base,payload,appPath,descriptorCheck);
        const appChanges = [...Object.keys(payload.application),...payload.removeFromRelease];
        const plan = {
            applicationChanged: appChanges.length > 0,
            restart: appChanges.some(path=>!path.startsWith('public/')&&!path.startsWith('templates/')),
            database: Object.values(payload.records).some(changes=>changes.length > 0),
            fileBytes: [...Object.values(payload.application),...Object.values(payload.artwork)].reduce((sum,file)=>sum+file.bytes,0),
        };
        const disk = await statfs(root,{bigint:true});
        const releaseBytes = plan.applicationChanged
            ? Object.values(next.application).reduce((sum,file)=>sum+file.bytes,0) : 0;
        if (disk.bavail * disk.bsize < BigInt(releaseBytes + plan.fileBytes + 1024 * 1024)) {
            throw new Error('Insufficient staging space');
        }
        if (plan.restart && !restart) throw new Error('Backend change requires an explicit restart operation');
        for (const [path, descriptor] of Object.entries(payload.application)) await verifyFile(join(staging,'application'),path,descriptor);
        for (const [path, descriptor] of Object.entries(payload.artwork)) await verifyFile(join(staging,'artwork'),path,descriptor);
        const current = await readlink(join(root,'current'));
        if (!/^releases\/[a-f0-9]{64}$/.test(current)) throw new Error('Invalid current release pointer');
        const previousApp = current.slice('releases/'.length);
        if (plan.applicationChanged) await prepareRelease({root,staging,previousApp,next,payload});
        await publishJson(pending,{ base:base.id,next:next.id,previousApp,database:plan.database,approved });
        const artworkRoot = join(root,'artwork');
        let switched = false;
        let acceptedWritten = false;
        try {
            await installArtwork(join(staging,'artwork'),artworkRoot,payload.artwork);
            if (plan.database) {
                const client = await connect();
                try {
                    const changed = new Map(payload.records.artwork_files.map(({raw})=>{
                        const row=JSON.parse(raw);
                        return [row.content_hash,row];
                    }));
                    for (const {raw} of payload.records.artwork_links) {
                        const {content_hash:hash}=JSON.parse(raw);
                        if (!hash || changed.has(hash)) continue;
                        const {rows:[row]} = await client.query(
                            'SELECT content_hash,storage_path,size_bytes FROM tmdb_catalogue.artwork_files WHERE content_hash=$1',[hash]);
                        if (!row) throw new Error('Artwork association references a missing file');
                        changed.set(hash,row);
                    }
                    for (const row of changed.values()) {
                        const hash = row.content_hash;
                        const path = row.storage_path;
                        if (!/^tmdb\/[a-f0-9]{2}\/[a-f0-9]{64}\.(jpg|png|webp)$/.test(path) ||
                            path.slice(8,72)!==hash || path.slice(5,7)!==hash.slice(0,2)) throw new Error('Invalid canonical artwork path');
                        await verifyFile(artworkRoot,path,{hash,bytes:row.size_bytes});
                    }
                    await transaction(client,base,next,payload,recovery=>publishJson(join(root,'recovery-'+next.id+'.json'),recovery));
                } finally { await client.end(); }
            }
            if (plan.applicationChanged) {
                await switchRelease(root,next.id);
                switched = true;
                if (plan.restart) await restart();
            }
            await health();
            await publishJson(join(root,'accepted-'+base.id+'.json'),base);
            await publishJson(join(root,'activation-'+next.id+'.json'),{ previousApp, restart:plan.restart, database:plan.database });
            await publishJson(acceptedPath,next);
            acceptedWritten = true;
            await unlink(pending);
            return 'applied';
        } catch (error) {
            if (switched && !acceptedWritten) {
                await switchRelease(root,previousApp);
                if (plan.restart) await restart();
            }
            // Keep the journal. A lost commit acknowledgement must never trigger automatic replay.
            throw error;
        }
    });
}

export async function rollbackApplication({root, approved, restart, health}) {
    root=await realpath(root);
    return withLock(root,async()=>{
        const accepted=inspectTarget(await readJson(join(root,'accepted.json')),appPath,descriptorCheck);
        const pending = await readJson(join(root,'pending.json')).catch(error=>{ if(error.code!=='ENOENT') throw error; return null; });
        if (pending) throw new Error('Pending deployment must be reconciled before rollback');
        if (accepted.id!==approved) throw new Error('Rollback approval does not match active deployment');
        const activation=await readJson(join(root,'activation-'+approved+'.json'));
        if (activation.database) throw new Error('Mixed/data rollback requires a reviewed compensating operation');
        const previous=inspectTarget(await readJson(join(root,'accepted-'+accepted.previous+'.json')),appPath,descriptorCheck);
        if(previous.id!==accepted.previous) throw new Error('Previous target receipt does not match');
        const current=await readlink(join(root,'current'));
        if (activation.restart&&!restart) throw new Error('Backend rollback requires restart authorization');
        if (accepted.artworkHash !== previous.artworkHash) {
            throw new Error('Combined application/artwork rollback requires a reviewed recovery manifest');
        }
        try {
            await switchRelease(root,activation.previousApp);
            if (activation.restart) await restart();
            await health();
            await publishJson(join(root,'accepted.json'),previous);
        } catch (error) {
            await switchRelease(root,current.slice('releases/'.length));
            if (activation.restart) await restart();
            throw error;
        }
        return 'rolled-back';
    });
}
