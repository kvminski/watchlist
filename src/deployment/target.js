import { catalogueOriginPolicyFingerprint, excludedCatalogueIds } from '../metadata/catalogue-origin-policy.js';
import { createHash } from 'node:crypto';
import { digest, isHash, recordCheck, schema, tables } from './catalogue.js';

export function addRecord(hash, key, fingerprint) {
    hash.update(key).update(' ').update(fingerprint).update('\n');
}

function summarize(records) {
    const hash = createHash('sha256');
    const keys = Object.keys(records).sort();
    for (const key of keys) addRecord(hash, key, records[key]);
    return { count: keys.length, hash: hash.digest('hex') };
}

// Only local preparation projects the full reviewed manifest. Target receipts are small.
export function targetReceipt(manifest) {
    for (const id of excludedCatalogueIds) {
        if (Object.hasOwn(manifest.records.series,id)) throw new Error('Deployment manifest contains an excluded catalogue series');
    }
    const { id, previous, classification, source, requires, application, ranking } = manifest;
    const body = {
        format: 2, id, previous, schema, classification, source, requires, application, ranking,
        artworkHash: digest(manifest.artwork), originPolicy: catalogueOriginPolicyFingerprint,
        records: Object.fromEntries(Object.keys(tables).map(table => [table, summarize(manifest.records[table])])),
    };
    return { ...body, receipt: digest(body) };
}

export function inspectTarget(value, appPath, descriptorCheck) {
    const { receipt, ...body } = value;
    if (value.format !== 2 || value.schema !== schema || value.classification !== 'private' ||
        value.originPolicy !== catalogueOriginPolicyFingerprint ||
        !isHash(value.id) || (value.previous !== null && !isHash(value.previous)) || receipt !== digest(body) ||
        Object.keys(value.requires).length !== 2 || Object.keys(value.source).length !== 2 ||
        value.requires.node !== '24' || value.requires.postgres !== 17 ||
        !/^[a-f0-9]{40,64}$/.test(value.source.commit) || !isHash(value.source.changes) ||
        !isHash(value.artworkHash) || Object.keys(value.records).length !== Object.keys(tables).length) {
        throw new Error('Invalid or incompatible target receipt');
    }
    for (const table of Object.keys(tables)) {
        const { count, hash } = value.records[table];
        if (!isHash(hash) || !Number.isSafeInteger(count) || count < 0) throw new Error('Invalid target table receipt');
    }
    for (const [path, descriptor] of Object.entries(value.application)) {
        if (!appPath(path)) throw new Error('File outside application allowlist');
        descriptorCheck(descriptor);
    }
    if (value.ranking) descriptorCheck(value.ranking);
    return value;
}

export function inspectTransition(base, payload, appPath, descriptorCheck) {
    const next = inspectTarget(payload.target, appPath, descriptorCheck);
    if (payload.format !== 2 || payload.schema !== schema || payload.classification !== 'private' ||
        payload.base !== base.id || payload.baseReceipt !== base.receipt ||
        payload.next !== next.id || next.previous !== base.id || digest(base.ranking) !== digest(next.ranking) ||
        digest(payload.source) !== digest(next.source) || digest(payload.requires) !== digest(next.requires)) {
        throw new Error('Stale or incompatible target receipt');
    }
    const application = { ...base.application, ...payload.application };
    for (const path of payload.removeFromRelease) {
        if (!Object.hasOwn(base.application,path) || Object.hasOwn(payload.application,path)) throw new Error('Invalid release removal');
        delete application[path];
    }
    if (digest(application) !== digest(next.application)) throw new Error('Application changes do not match target receipt');
    for (const [path, descriptor] of Object.entries(payload.artwork)) {
        descriptorCheck(descriptor);
        if (!/^tmdb\/[a-f0-9]{2}\/[a-f0-9]{64}\.(?:jpg|png|webp)$/.test(path) ||
            path.slice(8,72) !== descriptor.hash || path.slice(5,7) !== descriptor.hash.slice(0,2)) throw new Error('Invalid artwork path');
    }
    if (Object.keys(payload.records).length !== Object.keys(tables).length) throw new Error('Unexpected catalogue table');
    for (const table of Object.keys(tables)) {
        const keys = new Set();
        let added = 0;
        for (const { key, before, raw } of payload.records[table]) {
            if (keys.has(key) || (before !== null && !isHash(before)) || typeof raw !== 'string') throw new Error('Invalid or duplicate delta record');
            keys.add(key);
            if (before === null) added++;
            const row = JSON.parse(raw);
            recordCheck(table,key,row);
            if (table === 'artwork_links' && before && row.state === 'unavailable') throw new Error('Association removal requires separate approval');
        }
        if (base.records[table].count+added !== next.records[table].count ||
            (!keys.size && base.records[table].hash !== next.records[table].hash)) throw new Error('Catalogue changes do not match target receipt');
    }
    return next;
}
