import { Client } from 'pg';
import { copyFile, mkdir, readFile, readlink, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { applyBundle, rollbackApplication } from './apply.js';
import { digest, keyFor, readCatalogue, schema, wireIndex } from './catalogue.js';
import { describe, publishJson, readJson, runChecked, verifyFile } from './files.js';
import { appPath, descriptorCheck, format, inspectManifest, makePayload, planDeployment, reconstruct, seal } from './plan.js';

import { inspectTarget, inspectTransition, targetReceipt } from './target.js';

const { positionals:[action], values } = parseArgs({ allowPositionals:true, options:Object.fromEntries([
    'root','staging','base','next','config','output','approve','source','artwork','target','health','restart',
].map(key=>[key,{type:'string'}])) });
const required = key => {
    if (!values[key]) throw new Error('Required option: --'+key);
    return values[key];
};
const connect = async (label, readOnly = false) => {
    const local = readOnly && process.env.POSTGRES_HOST ? {
        host:process.env.POSTGRES_HOST, port:Number(process.env.POSTGRES_PORT),
        database:process.env.POSTGRES_DB, user:process.env.POSTGRES_USER, password:process.env.POSTGRES_PASSWORD,
    } : {};
    const client = new Client({ ...local, application_name:'watchlist-deployment-'+label,
        connectionTimeoutMillis:3000,
        options: '-c timezone=UTC' + (readOnly ? ' -c default_transaction_read_only=on' : '') });
    await client.connect();
    return client;
};

async function snapshot() {
    const config = await readJson(required('config'));
    const allowlist = (await readFile(config.allowlist,'utf8')).trim().split(/\r?\n/);
    const application = {};
    for (const path of allowlist) {
        if (!appPath(path)) throw new Error('File outside application allowlist');
        application[path] = await describe(config.application,path);
    }
    const client = await connect('snapshot',true);
    try {
        await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
        const rows = await readCatalogue(client);
        await client.query('ROLLBACK');
        const artwork = Object.fromEntries(rows.artwork_files.map(({row})=>[
            row.storage_path,{ hash:row.content_hash,bytes:row.size_bytes },
        ]));
        return seal({format,schema,application,artwork,records:wireIndex(rows),
            previous: config.previous, source:config.source, requires:{node:'24',postgres:17},
            classification:'private', ranking:await describe(dirname(config.ranking),basename(config.ranking))});
    } finally { await client.end(); }
}

async function generate() {
    const base=await readJson(required('base'));
    const next=await readJson(required('next'));
    const plan=planDeployment(base,next);
    const changes={};
    if (plan.database && !plan.blocked) {
        const client=await connect('generate',true);
        try {
            await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
            const rows=await readCatalogue(client);
            if (digest(wireIndex(rows)) !== digest(next.records)) throw new Error('Source changed since planning');
            for (const [table, entries] of Object.entries(rows)) {
                const keys=new Set([...plan.records[table].added,...plan.records[table].changed]);
                changes[table]=Object.fromEntries(entries.filter(({row})=>keys.has(keyFor(table,row))).map(({raw,row})=>[keyFor(table,row),raw]));
            }
            await client.query('ROLLBACK');
        } finally { await client.end(); }
    }
    const payload=makePayload(base,next,changes);
    if (!payload) { console.log('No changes. No payload created.'); return; }
    const output=required('output');
    await mkdir(output,{mode:0o700});
    for (const [type, source] of [['application','source'],['artwork','artwork']]) {
        for (const [path,descriptor] of Object.entries(payload[type])) {
            await verifyFile(required(source),path,descriptor);
            const destination=join(output,type,path);
            await mkdir(dirname(destination),{recursive:true,mode:0o700});
            await copyFile(join(required(source),path),destination);
        }
    }
    await publishJson(join(output,'payload.json'),payload);
    console.log(JSON.stringify({ approvalDigest:digest(payload), payloadBytes:(await stat(join(output,'payload.json'))).size, stagedFileBytes:plan.fileBytes }));
}

function deployOptions() {
    const health = new URL(required('health'));
    if (health.origin !== 'http://127.0.0.1:3000' || health.pathname !== '/api/health/db') throw new Error('Use loopback database health URL');
    if (Number(process.versions.node.split('.')[0]) !== 24) throw new Error('Target requires Node.js 24');
    const root=resolve(required('root'));
    return {
        root, approved:required('approve'),
        restart:values.restart === 'watchlist.service' ? ()=>runChecked('sudo',['-n','systemctl','restart','watchlist.service']) : undefined,
        health:async()=>{
            for(let attempt=0;attempt<12;attempt++) {
                try {
                    const response=await fetch(health,{redirect:'error',signal:AbortSignal.timeout(2000)});
                    if (response.ok && (await response.json()).database === 'connected') return;
                } catch { /* Brief startup unavailability is expected. */ }
                await new Promise(resolve=>setTimeout(resolve,500));
            }
            throw new Error('Target health check failed');
        },
    };
}

try {
    switch (action) {
        case 'snapshot': await publishJson(required('output'),await snapshot()); break;
        case 'target-receipt': await publishJson(required('output'),targetReceipt(inspectManifest(await readJson(required('base'))))); break;
        case 'plan': console.log(JSON.stringify(planDeployment(await readJson(required('base')),await readJson(required('next'))),null,2)); break;
        case 'generate': await generate(); break;
        case 'validate':
        case 'transfer-list': {
            const payload=await readJson(join(required('staging'),'payload.json'));
            if(digest(payload)!==required('approve')) throw new Error('Approval digest mismatch');
            const base=await readJson(required('base'));
            if(base.format===2) inspectTransition(inspectTarget(base,appPath,descriptorCheck),payload,appPath,descriptorCheck);
            else reconstruct(base,payload);
            for(const type of ['application','artwork']) for(const [path,descriptor] of Object.entries(payload[type])) {
                await verifyFile(join(required('staging'),type),path,descriptor);
            }
            if(action==='transfer-list') {
                console.log(['payload.json',...['application','artwork'].flatMap(type=>
                    Object.keys(payload[type]).map(path=>type+'/'+path))].join('\n'));
            } else console.log('Payload integrity verified');
            break;
        }
        case 'status': {
            const root=required('root');
            const manifest=inspectTarget(await readJson(join(root,'accepted.json')),appPath,descriptorCheck);
            const pending=await readJson(join(root,'pending.json')).catch(error=>{if(error.code!=='ENOENT')throw error;return null;});
            console.log(JSON.stringify({ accepted:manifest.id, current:await readlink(join(root,'current')),pending }));
            break;
        }
        case 'apply': {
            const options=deployOptions();
            // The operator must provision the target marker outside the application account.
            const marker=await readFile('/etc/watchlist/deployment-target','utf8');
            if(marker.trim()!==required('target')) throw new Error('Wrong deployment target');
            const staging=required('staging');
            const payload=await readJson(join(staging,'payload.json'));
            console.log(await applyBundle({...options,staging,payload,connect:async()=>{
                const client=await connect('target');
                try {
                    if (process.env.PGUSER !== 'watchlist_deployment_login') throw new Error('Use the dedicated deployment login');
                    const {rows:[row]}=await client.query(`SELECT current_user AS role, current_database() AS database, current_setting('server_version_num')::int AS version,
                        rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls AS privileged
                        FROM pg_roles WHERE rolname=current_user`);
                    if (row.role !== 'watchlist_deployment_login' || row.database !== marker.trim() || Math.floor(row.version/10000) !== 17 || row.privileged) throw new Error('Wrong database deployment target');
                    return client;
                } catch (error) {await client.end();throw error;}
            }}));
            break;
        }
        case 'rollback': {
            const marker=await readFile('/etc/watchlist/deployment-target','utf8');
            if(marker.trim()!==required('target')) throw new Error('Wrong deployment target');
            console.log(await rollbackApplication(deployOptions()));
            break;
        }
        default: throw new Error('Use snapshot, target-receipt, plan, generate, validate, status, apply or rollback');
    }
} catch (error) {
    console.error('Deployment command failed:',error.code ?? error.message);
    process.exitCode=1;
}
