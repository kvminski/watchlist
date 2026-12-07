import { assertCatalogueOrigin, excludedCatalogueIds } from '../catalogue-origin-policy.js';
import { join } from 'node:path';

import { ARTWORK_CONFIG, ARTWORK_TYPES } from '../artwork/config.js';
import { indexCanonicalArtwork, loadCanonicalArtwork } from '../artwork/canonical.js';
import { ARTWORK_SYNC_LIMITS } from '../artwork/synchronization/config.js';
import { storeArtworkFile } from '../artwork/synchronization/storage.js';
import { publishSeries } from '../import/catalogue-writer.js';
import { productionExecutor } from '../import/production.js';
import { createStagingExecutor } from '../import/staging.js';

export async function catalogueRows(client) {
    const { rows } = await client.query(`
        SELECT s.id,
            (SELECT count(*)::int FROM tmdb_catalogue.seasons season WHERE season.series_id=s.id) AS season_count
        FROM tmdb_catalogue.series s ORDER BY s.id
    `);
    return rows.filter(row => !excludedCatalogueIds.has(row.id));
}

function votes(record) {
    return { id: record.providerId, average: record.averageRating ?? null, votes: record.numVotes ?? null };
}

async function publishRatings(client, { series, seasons }) {
    assertCatalogueOrigin(series.providerId, series.originCountries, { refresh: true });
    for (const [table, parent, entries] of [
        ['series', 'true', [votes(series)]],
        ['seasons', 'record.series_id=$2', seasons.map(({ season }) => votes(season))],
        ['episodes', 'record.season_id=incoming.season_id AND EXISTS (SELECT 1 FROM tmdb_catalogue.seasons s WHERE s.id=record.season_id AND s.series_id=$2)',
            seasons.flatMap(({ episodes }) => episodes.map(episode => ({ ...votes(episode), season_id: episode.seasonProviderId })))],
    ]) {
        await client.query(`
            UPDATE tmdb_catalogue.${table} AS record
            SET vote_average=incoming.average,vote_count=incoming.votes,
                metadata=record.metadata || jsonb_build_object('averageRating',incoming.average,'numVotes',incoming.votes)
            FROM jsonb_to_recordset($1) incoming(id int,average numeric,votes int,season_id int)
            WHERE record.id=incoming.id AND ${parent}
              AND (record.vote_average,record.vote_count) IS DISTINCT FROM (incoming.average,incoming.votes)
        `, table === 'series' ? [JSON.stringify(entries)] : [JSON.stringify(entries), series.providerId]);
    }
}

export async function openRefreshExecutor(pool, db, store, root, { transact, metadata, download, verify, ratingsOnly = false } = {}) {
    if (ratingsOnly) {
        const acquire = createStagingExecutor({ metadata, includeArtwork: false, refresh: true });
        return productionExecutor(acquire, store, { transact, publish: publishRatings });
    }
    const storage = {
        provider: 'tmdb', storageDir: join(root, 'artwork'),
        dryRun: false, confirmed: true, syncEnabled: true,
        maxImageBytes: ARTWORK_CONFIG.maxImageBytes, minFreeDiskBytes: ARTWORK_SYNC_LIMITS.minFreeDiskBytes,
    };
    const rows = await loadCanonicalArtwork(pool);
    const findCanonicalArtwork = indexCanonicalArtwork(rows);
    const ownerPaths = new Map();
    for (const row of rows) {
        if (row.episode_id !== null) continue;
        const owner = row.series_id ?? row.season_id;
        const type = row.series_id ? (row.kind === 'poster' ? ARTWORK_TYPES.SERIES_POSTER : ARTWORK_TYPES.SERIES_BACKDROP)
            : ARTWORK_TYPES.SEASON_POSTER;
        const key = `${type}:${owner}`;
        if (!ownerPaths.has(key)) ownerPaths.set(key, row.source_path);
    }
    const staged = db.prepare(`
        SELECT result FROM work
        WHERE json_extract(input,'$.url')=? AND json_extract(result,'$.staging')=1
        ORDER BY series_id,key LIMIT 1
    `);
    const acquire = createStagingExecutor({
        storage, metadata, download, verify, refresh: true,
        storeFile: (download, config) => storeArtworkFile(download, config, { repair: true }),
        selectArtworkPath: (type, owner, path) => path ?? ownerPaths.get(`${type}:${owner}`),
        async findArtwork({ path, variant, url }) {
            const cached = staged.get(url);
            if (cached) return { storage, reference: { ...JSON.parse(cached.result), artwork_file_id: 'staged' } };
            const reference = findCanonicalArtwork(path, variant);
            return reference ? { storage, reference: { ...reference, staging: true } } : null;
        },
    });
    return productionExecutor(acquire, store, {
        transact, publish: (client, payload) => publishSeries(client, payload, { refresh: true }),
    });
}
