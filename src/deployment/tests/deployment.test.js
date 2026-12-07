import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdir, mkdtemp, readFile, readlink, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { applyBundle, rollbackApplication } from '../apply.js';
import { digest, recordCheck, schema, sha256 } from '../catalogue.js';
import { appPath, emptyRecords, makePayload, planDeployment, seal } from '../plan.js';
import { targetReceipt } from '../target.js';
import { readJson, runChecked } from '../files.js';

const file = content => ({ hash:sha256(content),bytes:Buffer.byteLength(content) });
const source = {commit:'a'.repeat(40),changes:'b'.repeat(64)};
const baseManifest = (options = {}) => seal({
    format:1, previous:null, source, schema, requires:{node:'24',postgres:17},
    classification:'private', application:{'public/index.html':file('old'),'src/api/server.js':file('old api')},
    artwork:{}, records:emptyRecords(), ranking:file('private'), ...options,
});
const nextManifest = (base, options = {}) => {
    const {id,...body}=base;
    return seal({...body,previous:id,...options});
};

async function fixture() {
    const root=await mkdtemp(join(tmpdir(),'watchlist-deploy-test-'));
    const base=baseManifest();
    const previous=join(root,'releases',base.id);
    for(const dir of ['artwork','private','staging/application/public','staging/application/src/api', 'staging/artwork', 'releases/'+base.id+'/public','releases/'+base.id+'/src/api']) {
        await mkdir(join(root,dir),{recursive:true});
    }
    await writeFile(join(previous,'public/index.html'),'old');
    await writeFile(join(previous,'src/api/server.js'),'old api');
    await writeFile(join(root,'private/rankings.json'),'private');
    await symlink('releases/'+base.id,join(root,'current'));
    await writeFile(join(root,'accepted.json'),JSON.stringify(targetReceipt(base)));
    return {root,base,staging:join(root,'staging')};
}

test('no change emits no payload; stale, incompatible, ranking edits and catalogue removals are blocked',()=>{
    const base=baseManifest();
    assert.equal(makePayload(base,nextManifest(base),{}),null);
    assert.throws(()=>planDeployment(base,base),/Stale/);
    const next=nextManifest(base,{ranking:file('changed')});
    assert.equal(planDeployment(base,next).blocked,true);
    assert.throws(()=>makePayload(base,next,{}),/separate/);
    assert.throws(()=>baseManifest({schema:'different'}),/incompatible/);
    assert.throws(()=>baseManifest({classification:'public-cleared'}),/Invalid/);
    const withRecord=baseManifest({records:{...emptyRecords(),series:{1:'a'.repeat(64)}}});
    assert.equal(planDeployment(withRecord,nextManifest(withRecord,{records:emptyRecords()})).blocked,true);
});

test('frontend-only delta verifies, activates, replays idempotently and rolls back without restart',async()=>{
    const context=await fixture();
    const {base,root,staging}=context;
    const next=nextManifest(base,{application:{...base.application,'public/index.html':file('new')}});
    const plan=planDeployment(base,next);
    assert.deepEqual([plan.restart,plan.database,plan.fileBytes],[false,false,3]);
    const payload=makePayload(base,next,{});
    console.log('Frontend delta JSON + files:',Buffer.byteLength(JSON.stringify(payload)+'\n')+plan.fileBytes);
    const approved=digest(payload);
    const options={...context,payload,approved,health:async()=>{}};
    const path=join(staging,'application/public/index.html');
    await writeFile(path,'bad');
    await assert.rejects(applyBundle(options),/checksum/);
    await writeFile(path,'new');
    assert.equal(await applyBundle(options),'applied');
    assert.equal(await applyBundle(options),'already-applied');
    assert.equal(await readFile(join(root,'current/public/index.html'),'utf8'),'new');
    assert.equal(await rollbackApplication({root,approved:next.id,health:async()=>{}}),'rolled-back');
    assert.equal(await readFile(join(root,'current/public/index.html'),'utf8'),'old');
});

test('backend/dependency changes require restart; failed activation reselects prior release and keeps journal',async()=>{
    const context=await fixture();
    const {base,root,staging}=context;
    const next=nextManifest(base,{application:{...base.application,'src/api/server.js':file('new api')}});
    const dependencies=nextManifest(base,{application:{...base.application,'package-lock.json':file('{}')}});
    assert.equal(planDeployment(base,dependencies).restart,true);
    assert.equal(planDeployment(base,next).restart,true);
    const payload=makePayload(base,next,{});
    console.log('Backend delta JSON + files:',Buffer.byteLength(JSON.stringify(payload)+'\n')+planDeployment(base,next).fileBytes);
    await writeFile(join(staging,'application/src/api/server.js'),'new api');
    await assert.rejects(applyBundle({...context,payload,approved:digest(payload),health:async()=>{}}),/restart/);
    let restarts=0;
    await assert.rejects(applyBundle({...context,payload,approved:digest(payload),restart:async()=>{restarts++;},
        health:async()=>{throw Error('health failed');}}),/health failed/);
    assert.equal(restarts,2);
    assert.equal(await readlink(join(root,'current')),'releases/'+base.id);
    assert.equal((await readJson(join(root,'pending.json'))).next,next.id);
});

test('shared artwork transfers one content hash; resume from a partial file and reject corrupt source',async()=>{
    const context=await fixture();
    const {base,root,staging}=context;
    const content=Buffer.alloc(64*1024,23);
    const entry=file(content);
    const path='tmdb/'+entry.hash.slice(0,2)+'/'+entry.hash+'.jpg';
    const next=nextManifest(base,{artwork:{[path]:entry}});
    const payload=makePayload(base,next,{});
    const remote=join(staging,'artwork',path);
    const local=join(root,'upload',path);
    await mkdir(join(local,'..'),{recursive:true});
    await mkdir(join(remote,'../.rsync-partial'),{recursive:true});
    await writeFile(local,content);
    await writeFile(join(remote,'../.rsync-partial',entry.hash+'.jpg'),content.subarray(0,8192));
    await runChecked('rsync',['--archive','--checksum','--partial-dir=.rsync-partial','--no-whole-file',local,remote]);
    assert.deepEqual(await readFile(remote),content);
    const opts={...context,payload,approved:digest(payload),health:async()=>{}};
    const missingPayload=structuredClone(payload);
    missingPayload.artwork={};
    await assert.rejects(applyBundle({...opts,payload:missingPayload}),/digest/);
    await assert.rejects(applyBundle({...opts,staging:join(root,'does-not-exist')}),{code:'ENOENT'});
    console.log('Artwork delta JSON + files:',Buffer.byteLength(JSON.stringify(payload)+'\n')+content.length);
    assert.equal(await applyBundle(opts),'applied');
    assert.deepEqual(await readFile(join(root,'artwork',path)),content);
    assert.equal(planDeployment(base,next).fileBytes,content.length);
});

test('dependency-only release verifies the preinstalled lock-keyed store and restarts once',async()=>{
    const context=await fixture();
    const {base,root,staging}=context;
    const manifest='{"name":"synthetic"}\n';
    const lock='{"lockfileVersion":3}\n';
    const application={...base.application,'package.json':file(manifest),'package-lock.json':file(lock)};
    const next=nextManifest(base,{application});
    const payload=makePayload(base,next,{});
    const store=join(root,'dependencies',application['package-lock.json'].hash);
    await writeFile(join(staging,'application/package.json'),manifest);
    await writeFile(join(staging,'application/package-lock.json'),lock);
    const options={...context,payload,approved:digest(payload),health:async()=>{}};
    let restarts=0;
    options.restart=async()=>{restarts++;};
    await assert.rejects(applyBundle(options),{code:'ENOENT'});
    await mkdir(join(store,'node_modules'),{recursive:true});
    await writeFile(join(store,'package.json'),manifest);
    await writeFile(join(store,'package-lock.json'),lock);
    assert.equal(await applyBundle(options),'applied');
    assert.equal(await readlink(join(root,'current/node_modules')),join(store,'node_modules'));
    assert.equal(restarts,1);
});

test('deployment validation rejects retired episode artwork while keeping season posters', () => {
    const link = { id: '1', series_id: null, season_id: 2, episode_id: null, kind: 'poster',
        variant: 'w185', source_path: '/poster.jpg', content_hash: 'a'.repeat(64), state: 'verified' };
    const episode = { id: 3, season_id: 2, episode_number: 1, air_date: null, vote_average: 0,
        vote_count: 0, metadata: { name: 'Pilot' }, fetched_at: '2026-01-01T00:00:00Z' };
    assert.doesNotThrow(() => recordCheck('artwork_links', '1', link));
    assert.doesNotThrow(() => recordCheck('episodes', '3', episode));
    assert.throws(() => recordCheck('artwork_links', '1', { ...link, episode_id: 3 }), /retired/);
    assert.throws(() => recordCheck('episodes', '3', { ...episode, metadata: { stillPath: null } }), /retired/);
});

test('the release allows the search origin policy without admitting metadata maintenance tools', () => {
    assert.equal(appPath('src/metadata/catalogue-origin-policy.js'), true);
    assert.equal(appPath('src/metadata/import/cli.js'), false);
    assert.equal(appPath('data/catalogue-origin-exclusions.json'), false);
    assert.equal(appPath('src/metadata/../metadata/catalogue-origin-policy.js'), false);
});
