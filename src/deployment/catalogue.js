import { assertCatalogueOrigin } from '../metadata/catalogue-origin-policy.js';
import { createHash } from 'node:crypto';

export const schema = 'tmdb-catalogue-012-v1';
export const tables = {
    series: ['id', 'name', 'first_air_date', 'vote_average', 'vote_count', 'metadata', 'fetched_at'],
    seasons: ['id', 'series_id', 'season_number', 'air_date', 'vote_average', 'vote_count', 'metadata', 'fetched_at'],
    episodes: ['id', 'season_id', 'episode_number', 'air_date', 'vote_average', 'vote_count', 'metadata', 'fetched_at'],
    artwork_files: ['content_hash', 'storage_root', 'storage_path', 'mime_type', 'size_bytes', 'width', 'height', 'verified_at'],
    artwork_links: ['id', 'series_id', 'season_id', 'episode_id', 'kind', 'variant', 'source_path', 'content_hash', 'state'],
};

function canonical(value) {
    if (Array.isArray(value)) return value.map(canonical);
    if (value !== null && typeof value === 'object') {
        return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
    }
    return value;
}

export const sha256 = value => createHash('sha256').update(value).digest('hex');
export const digest = value => sha256(JSON.stringify(canonical(value)));
export const isHash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
export const keyFor = (table, record) => String(record[tables[table][0]]);

export function recordCheck(table, key, row) {
    const columns = tables[table];
    if (!columns || !row || Array.isArray(row) || Object.keys(row).length !== columns.length ||
        columns.some(column => !Object.hasOwn(row, column)) || keyFor(table, row) !== key ||
        !(table === 'artwork_files' ? isHash(key) : /^[1-9][0-9]*$/.test(key))) {
        throw new Error('Bad catalogue record or identifier');
    }
    if (table === 'series') assertCatalogueOrigin(row.id, row.metadata?.originCountries);
    if ((table === 'artwork_links' && row.episode_id !== null) ||
        (table === 'episodes' && Object.hasOwn(row.metadata ?? {}, 'stillPath'))) {
        throw new Error('Episode artwork is retired');
    }
    if (table === 'artwork_files' && (row.storage_root !== 'catalogue' ||
        !/^tmdb\/[a-f0-9]{2}\/[a-f0-9]{64}\.(jpg|png|webp)$/.test(row.storage_path) ||
        row.storage_path.split('/').at(-1).split('.')[0] !== key || row.storage_path.slice(5, 7) !== key.slice(0, 2) ||
        !Number.isSafeInteger(row.size_bytes) || row.size_bytes < 1)) {
        throw new Error('Bad canonical artwork record');
    }
}

export async function assertSchema(client) {
    const { rows } = await client.query(`SELECT table_name, array_agg(column_name::text ORDER BY ordinal_position) AS columns
        FROM information_schema.columns WHERE table_schema='tmdb_catalogue'
        GROUP BY table_name`);
    const actual = Object.fromEntries(rows.map(row => [row.table_name, row.columns]));
    for (const [table, columns] of Object.entries(tables)) {
        if (digest(actual[table] ?? []) !== digest(columns)) throw new Error('Incompatible catalogue schema');
    }
}

export async function readCatalogue(client) {
    await assertSchema(client);
    const result = {};
    for (const [table, columns] of Object.entries(tables)) {
        // Text conversion preserves JSONB numbers exactly. Wire payloads store PostgreSQL row JSON as text.
        const { rows } = await client.query(
            `SELECT ${rowJson(table)} AS raw FROM tmdb_catalogue.${table} item ORDER BY ${columns[0]}`);
        result[table] = rows.map(({ raw }) => ({ raw, row: JSON.parse(raw) }));
    }
    return result;
}

export function wireIndex(rows) {
    return Object.fromEntries(Object.keys(tables).map(table => [
        table, Object.fromEntries(rows[table].map(({ raw, row }) => {
            const key = keyFor(table, row);
            recordCheck(table, key, row);
            return [key, sha256(raw)];
        })),
    ]));
}

export async function writeCatalogue(client, changes) {
    for (const [table, columns] of Object.entries(tables)) {
        const [key, ...fields] = columns;
        for (const change of changes[table]) {
            if (change.before === null) {
                await client.query(`INSERT INTO tmdb_catalogue.${table} (${columns.join(', ')})
                    ${table === 'artwork_links' ? 'OVERRIDING SYSTEM VALUE' : ''}
                    SELECT ${columns.join(', ')} FROM jsonb_populate_record(NULL::tmdb_catalogue.${table}, $1::jsonb)`,
                [change.raw]);
            } else {
                const { rowCount } = await client.query(`UPDATE tmdb_catalogue.${table} AS target
                    SET (${fields.join(', ')}) = (${fields.map(field => 'source.' + field).join(', ')})
                    FROM jsonb_populate_record(NULL::tmdb_catalogue.${table}, $1::jsonb) AS source
                    WHERE target.${key} = source.${key}`, [change.raw]);
                if (rowCount !== 1) throw new Error('Stale catalogue row');
            }
        }
    }
}

function rowJson(table) {
    return table === 'artwork_links'
        ? "(to_jsonb(item) || jsonb_build_object('id', item.id::text))::text"
        : 'to_jsonb(item)::text';
}

// Runs inside the deployment transaction. Only keys and digests cross the connection.
export async function scanFingerprints(client, add) {
    const result = {};
    for (const [table, [key]] of Object.entries(tables)) {
        const algorithm = createHash('sha256');
        let count = 0;
        await client.query(`DECLARE deployment_fingerprint NO SCROLL CURSOR FOR
            SELECT item.${key}::text AS key, encode(sha256(convert_to(${rowJson(table)}, 'UTF8')), 'hex') AS fingerprint
            FROM tmdb_catalogue.${table} item ORDER BY item.${key}::text COLLATE "C"`);
        for (;;) {
            const { rows } = await client.query('FETCH FORWARD 1024 FROM deployment_fingerprint');
            for (const { key, fingerprint } of rows) add(algorithm,key,fingerprint);
            count += rows.length;
            if (rows.length < 1024) break;
        }
        await client.query('CLOSE deployment_fingerprint');
        result[table] = { count, hash: algorithm.digest('hex') };
    }
    return result;
}

export async function previousRows(client, changes) {
    const recovery = {};
    for (const [table,[key]] of Object.entries(tables)) {
        recovery[table] = [];
        for (const change of changes[table]) {
            const {rows:[row]} = await client.query(
                `SELECT ${rowJson(table)} AS raw FROM tmdb_catalogue.${table} item WHERE item.${key}=$1`,[change.key]);
            if ((row ? sha256(row.raw) : null) !== change.before) throw new Error('Stale catalogue row');
            recovery[table].push({ key:change.key, raw:row?.raw ?? null });
        }
    }
    return recovery;
}
