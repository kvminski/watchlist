import { digest, isHash, recordCheck, schema, sha256, tables } from './catalogue.js';

import { targetReceipt } from './target.js';

export const format = 1;
export const emptyRecords = () => Object.fromEntries(Object.keys(tables).map(table => [table, {}]));
const releaseName = /^[a-f0-9]{64}$/;
export function appPath(path) {
    // Search shares this read-only policy with the local maintenance tools.
    if (path === 'src/metadata/catalogue-origin-policy.js') return true;
    return /^(?:package(?:-lock)?\.json|(?:src|shared)\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+\.js|public\/(?:assets\/)?[A-Za-z0-9_-]+\.(?:html|js|css|woff2?|svg|png|ico|webp)|templates\/(?:[A-Za-z0-9_-]+\.)+[A-Za-z0-9_-]+)$/.test(path) &&
        !/(?:^|\/)(?:test|tests|coverage|node_modules|importers|metadata|scripts|deployment)(?:\/|\.|$)/.test(path);
}

export function descriptorCheck(entry) {
    if (!entry || Object.keys(entry).length !== 2 || !isHash(entry.hash) || !Number.isSafeInteger(entry.bytes) || entry.bytes < 0) throw new Error('Invalid file descriptor');
}

export function inspectManifest(value) {
    const { id, ...body } = value;
    if (value.format !== format || id !== digest(body) || value.schema !== schema ||
        !['private', 'public-cleared'].includes(value.classification) ||
        (value.previous !== null && !releaseName.test(value.previous)) ||
        (value.ranking && value.classification !== 'private')) throw new Error('Invalid or incompatible deployment manifest');
    if (Object.keys(value.source).length !== 2 || Object.keys(value.requires).length !== 2 ||
        !/^[a-f0-9]{40,64}$/.test(value.source.commit) || !isHash(value.source.changes) ||
        value.requires.node !== '24' || value.requires.postgres !== 17) throw new Error('Invalid source or runtime requirements');
    for (const [path, descriptor] of Object.entries(value.application)) {
        if (!appPath(path)) throw new Error('File outside application allowlist');
        descriptorCheck(descriptor);
    }
    for (const [path, descriptor] of Object.entries(value.artwork)) {
        if (!/^tmdb\/[a-f0-9]{2}\/[a-f0-9]{64}\.(?:jpg|png|webp)$/.test(path) ||
            path.slice(8, 72) !== descriptor.hash || path.slice(5, 7) !== descriptor.hash.slice(0, 2)) throw new Error('Invalid artwork path');
        descriptorCheck(descriptor);
    }
    if (value.ranking) descriptorCheck(value.ranking);
    for (const table of Object.keys(tables)) {
        if (Object.entries(value.records[table]).some(([key, hash]) => !isHash(hash) ||
            !(table === 'artwork_files' ? isHash(key) : /^[1-9][0-9]*$/.test(key)))) throw new Error('Invalid catalogue index');
    }
    if (Object.keys(value.records).length !== Object.keys(tables).length) throw new Error('Unexpected catalogue table');
    return value;
}

export function seal(body) {
    return inspectManifest({ ...body, id: digest(body) });
}

function compare(previous, next) {
    const added = [], changed = [], removed = [];
    let unchanged = 0;
    for (const [key, value] of Object.entries(next).sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0)) {
        if (!Object.hasOwn(previous, key)) added.push(key);
        else if (digest(previous[key]) !== digest(value)) changed.push(key);
        else unchanged++;
    }
    for (const key of Object.keys(previous).sort()) if (!Object.hasOwn(next, key)) removed.push(key);
    return { added, changed, removed, unchanged };
}

export function planDeployment(base, next) {
    inspectManifest(base);
    inspectManifest(next);
    if (base.schema !== next.schema || next.previous !== base.id || base.classification !== next.classification ||
        next.classification !== 'private') throw new Error('Stale or incompatible target, or publication is not approved');
    const application = compare(base.application,next.application);
    const artwork = compare(base.artwork,next.artwork);
    const records = Object.fromEntries(Object.keys(tables).map(table => [table, compare(base.records[table],next.records[table])]));
    const ranking = digest(base.ranking) !== digest(next.ranking);
    const blocked = artwork.removed.length > 0 || Object.values(records).some(diff => diff.removed.length > 0) || ranking;
    const restart = [...application.added,...application.changed,...application.removed].some(path => !path.startsWith('public/') && !path.startsWith('templates/'));
    const database = Object.values(records).some(diff => diff.added.length || diff.changed.length);
    return { application, artwork, records, ranking, blocked, restart, database,
        compatibility: { schema, ...next.requires },
        actions: {
            catalogue: database ? 'serializable-upsert' : 'none',
            artwork: artwork.added.length || artwork.changed.length ? 'verify-and-place-before-catalogue' : 'none',
            ranking: ranking ? 'separate-review-required' : 'keep-accepted-private-snapshot',
        },
        rollback: database ? 'retain-recovery-receipt-and-review-compensation-or-restore' : 'retain-previous-release-and-manifest',
        applicationChanged: Boolean(application.added.length || application.changed.length || application.removed.length),
        fileBytes: [...application.added,...application.changed].reduce((sum,path)=>sum+next.application[path].bytes,0) +
            [...artwork.added,...artwork.changed].reduce((sum,path)=>sum+next.artwork[path].bytes,0),
    };
}

export function makePayload(base, next, changes) {
    const plan = planDeployment(base, next);
    if (plan.blocked) throw new Error('Ranking changes and catalogue/artwork removals require a separate reviewed workflow');
    if (!plan.applicationChanged && !plan.database && !plan.fileBytes) return null;
    const payload = {
        format: 2, base: base.id, next: next.id, schema, classification: next.classification,
        baseReceipt: targetReceipt(base).receipt, target: targetReceipt(next),
        source: next.source, requires: next.requires,
        application: Object.fromEntries([...plan.application.added,...plan.application.changed].map(path => [path,next.application[path]])),
        removeFromRelease: plan.application.removed,
        artwork: Object.fromEntries([...plan.artwork.added,...plan.artwork.changed].map(path => [path,next.artwork[path]])),
        records: Object.fromEntries(Object.keys(tables).map(table => [table, [...plan.records[table].added,...plan.records[table].changed].map(key => ({
            key, before: base.records[table][key] ?? null, raw: changes[table]?.[key],
        }))])),
    };
    reconstruct(base,payload);
    return payload;
}

export function reconstruct(base, payload) {
    inspectManifest(base);
    if (payload.format !== 2 || payload.base !== base.id || payload.schema !== base.schema ||
        payload.classification !== 'private' || payload.classification !== base.classification) throw new Error('Stale or incompatible payload');
    const application = { ...base.application, ...payload.application };
    for (const path of payload.removeFromRelease) {
        if (!appPath(path) || !Object.hasOwn(base.application,path) || Object.hasOwn(payload.application,path)) throw new Error('Invalid release removal');
        delete application[path];
    }
    const artwork = { ...base.artwork, ...payload.artwork };
    const records = structuredClone(base.records);
    for (const table of Object.keys(tables)) {
        for (const change of payload.records[table]) {
            if ((records[table][change.key] ?? null) !== change.before || typeof change.raw !== 'string') throw new Error('Stale row or invalid delta');
            const row = JSON.parse(change.raw);
            recordCheck(table,change.key,row);
            if (table === 'artwork_links' && change.before && row.state === 'unavailable') throw new Error('Association removal requires separate approval');
            if (table === 'artwork_files' && artwork[row.storage_path]?.bytes !== row.size_bytes) throw new Error('Missing artwork descriptor');
            records[table][change.key] = sha256(change.raw);
        }
    }
    const next = seal({ format, previous: base.id, schema, classification: base.classification, source: payload.source,
        requires: payload.requires, application, artwork, records, ranking: base.ranking });
    if (next.id !== payload.next || targetReceipt(next).receipt !== payload.target.receipt ||
        targetReceipt(base).receipt !== payload.baseReceipt) throw new Error('Payload does not reproduce the proposed manifest');
    return next;
}
