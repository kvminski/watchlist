import { excludedCatalogueIds } from '../catalogue-origin-policy.js';
import { mkdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { assertMaintenanceAccess } from '../maintenance-access.js';
import { ARTWORK_CONFIG } from '../artwork/config.js';
import { indexCanonicalArtwork, loadCanonicalArtwork } from '../artwork/canonical.js';
import { ARTWORK_SYNC_LIMITS } from '../artwork/synchronization/config.js';
import { getSharedCoordinator } from '../requests/coordinator.js';
import { DEFAULT_BATCH_MINUTES, openBatchStore, runBatch } from './batches.js';
import { compileManifest, rankingSlotCeiling } from './manifest.js';
import { createStagingExecutor } from './staging.js';
import { productionExecutor } from './production.js';

let database;
let pool;

async function readReserve(path) {
    const { candidates } = JSON.parse(await readFile(path, 'utf8'));
    if (!Array.isArray(candidates) || candidates.length > 4000 || new Set(candidates).size !== candidates.length ||
        candidates.some(id => !Number.isSafeInteger(id) || id < 1 || id > 2_147_483_647)) {
        throw new Error('Invalid reserve preview IDs.');
    }
    const { readIdentityReviewIds } = await import('./identity.js');
    const review = readIdentityReviewIds();
    return { eligible: candidates.filter(id => !review.has(id)), held: candidates.filter(id => review.has(id)).length };
}


async function executeCommand() {
    const { values, positionals } = parseArgs({
        options: {
            manifest: { type: 'string' },
            minutes: { type: 'string', default: String(DEFAULT_BATCH_MINUTES) },
            retry: { type: 'boolean' },
            confirmed: { type: 'boolean' },
            production: { type: 'boolean' },
            'as-of': { type: 'string' },
            'locked-batch': { type: 'boolean' },
            limit: { type: 'string', default: '100' },
        },
        allowPositionals: true,
    });
    const [command] = positionals;
    if (positionals.length !== 1) throw new Error('Choose prepare, status, stop, items or readiness.');
    const production = values.production === true;
    const directory = production ? 'tmdb-catalogue-production' : 'tmdb-catalogue-stage';
    const root = fileURLToPath(new URL(`../../../data/${directory}/`, import.meta.url));
    const file = join(root, production && excludedCatalogueIds.size ? 'catalogue-active.sqlite' : 'catalogue.sqlite');

    if (command === 'prepare-matched' || command === 'expand') {
        throw new Error('Legacy cohort preparation is available only in the isolated recovery checkout.');
    }

    async function checkReadiness(store) {
        const { total_series: targets } = store.status();
        pool ??= (await import('../../db.js')).default;
        const { rows } = await pool.query(`
            SELECT count(*)::int AS tables FROM pg_catalog.pg_tables
            WHERE schemaname = 'tmdb_catalogue' AND tablename IN
            ('series', 'seasons', 'episodes', 'artwork_files', 'artwork_links', 'ranking_snapshots', 'ranking_entries')
        `);
        const blockers = [];
        if (targets === 0) blockers.push('Prepare a verified TMDB acquisition cohort.');
        if (rows[0].tables !== 7) blockers.push('Apply and verify migration 012.');
        return { ready: blockers.length === 0, targets, blockers };
    }

    if (command === 'readiness' && !production) {
        return { ready: false, ranking_slot_ceiling: rankingSlotCeiling, blockers: ['Use --production to check the verified acquisition cohort.'] };
    }

    if (command === 'prepare') {
        if (production) throw new Error('Use the approved production manifest and existing ledger.');
        if (!values.manifest) throw new Error('Provide --manifest with ranked TMDB IDs.');
        const manifest = JSON.parse(await readFile(values.manifest, 'utf8'));
        const targets = compileManifest(manifest.rankings ?? manifest, manifest.reserve ?? []);
        await mkdir(root, { recursive: true, mode: 0o700 });
        database = new DatabaseSync(file);
        const store = openBatchStore(database);
        store.seed(targets);
        return store.status();
    }

    if (!['batch', 'status', 'stop', 'items', 'calibration', 'add-reserve', 'readiness'].includes(command)) throw new Error('Unknown staging command.');
    if (command === 'batch') {
        if (!values['locked-batch']) throw new Error('Run batches through the npm batch commands, which take the import lock.');
        if (!values.confirmed) throw new Error('Use --confirmed to run a live staging batch.');
        pool = (await import('../../db.js')).default;
        await assertMaintenanceAccess(pool);
    }
    await stat(file).catch(error => {
        if (error.code === 'ENOENT') throw new Error('Prepare a local staging manifest first.');
        throw error;
    });
    database = new DatabaseSync(file);
    const store = openBatchStore(database, { publish: production });
    if (command === 'readiness') {
        const readiness = await checkReadiness(store);
        if (!readiness.ready) process.exitCode = 1;
        return readiness;
    }
    if (command === 'add-reserve') {
        if (!production || !values.confirmed || !values.manifest) {
            throw new Error('Use --production --confirmed --manifest pointing at the reviewed reserve preview.');
        }
        const reserve = await readReserve(values.manifest);
        store.seed(reserve.eligible.map(id => ({ id, memberships: [] })), { append: true, reserve: true });
        return store.status();
    }
    if (command === 'calibration') {
        if (!production || !/^\d{4}-\d{2}-\d{2}$/.test(values['as-of'] ?? '')) {
            throw new Error('Provide --production and an explicit --as-of date.');
        }
        pool = (await import('../../db.js')).default;
        const { previewTmdbScores } = await import('./calibration.js');
        const { rows } = await pool.query(`
            SELECT s.metadata, ARRAY(
                SELECT e.air_date::text FROM tmdb_catalogue.seasons season
                JOIN tmdb_catalogue.episodes e ON e.season_id = season.id AND e.episode_number = 1
                WHERE season.series_id = s.id AND season.season_number >= 2 AND e.air_date IS NOT NULL
            ) AS premieres FROM tmdb_catalogue.series s ORDER BY s.id
        `);
        const series = rows.map(row => ({ ...row.metadata, laterSeasonPremieres: row.premieres }));
        return [25, 100, 250].map(priorWeight => {
            const result = previewTmdbScores(series, { asOf: values['as-of'], priorWeight });
            return {
                prior_weight: priorWeight, eligible: result.eligible, unrated: result.unrated,
                reference_rating: result.referenceRating, confidence: result.confidence,
                category_confidence: result.categoryConfidence, leading_ids: result.scores.slice(0, 10).map(row => row.id),
            };
        });
    }
    if (command === 'status') return store.status();
    if (command === 'stop') return { stop_requested: store.requestStop() };
    if (command === 'items') {
        const limit = Number(values.limit);
        if (!Number.isSafeInteger(limit) || limit < 1 || limit > 10000) throw new Error('Invalid item limit.');
        return store.pending(limit, true).map(({ series_id, key, kind, error }) => ({
            series_id, key, kind, status: error ? 'failed' : 'pending',
            error: error ? JSON.parse(error) : null,
        }));
    }

    if (production && !(await checkReadiness(store)).ready) throw new Error('Production readiness checks failed.');
    const storage = {
        provider: 'tmdb', storageDir: join(root, 'artwork'), maxImageBytes: ARTWORK_CONFIG.maxImageBytes,
        dryRun: false, confirmed: true, syncEnabled: true,
        minFreeDiskBytes: ARTWORK_SYNC_LIMITS.minFreeDiskBytes,
    };
    await mkdir(storage.storageDir, { recursive: true, mode: 0o700 });

    const cached = database.prepare(`
        SELECT result FROM work
        WHERE json_extract(input, '$.url') = ? AND json_extract(result, '$.staging') = 1 LIMIT 1
    `);
    const stagingBytes = database.prepare(`
        SELECT COALESCE(sum(size), 0) AS bytes FROM (
            SELECT DISTINCT json_extract(result, '$.storage_path') AS path, json_extract(result, '$.size_bytes') AS size
            FROM work WHERE json_extract(result, '$.staging') = 1
        )
    `);
    const databaseUsage = async () => {
        const { rows } = await pool.query('SELECT pg_database_size(current_database())::text AS bytes');
        return Number(rows[0].bytes);
    };

    // Verify that the application database is reachable before admitting provider work.
    await databaseUsage();
    const findCanonicalArtwork = indexCanonicalArtwork(production ? await loadCanonicalArtwork(pool) : []);
    const coordinator = getSharedCoordinator();
    const queueNames = ['api', 'artwork'];
    const snapshots = queueNames.map(name => coordinator.getStatistics(name));
    const stop = new AbortController();
    const pause = () => stop.abort();
    process.on('SIGINT', pause);
    process.on('SIGTERM', pause);
    try {
        const acquire = createStagingExecutor({
            storage,
            async findArtwork({ path, variant, url }) {
                const stage = cached.get(url);
                if (stage) {
                    const reference = JSON.parse(stage.result);
                    return { storage, reference: { ...reference, artwork_file_id: 'staged' } };
                }
                const reference = findCanonicalArtwork(path, variant);
                return reference ? { storage, reference: { ...reference, staging: true } } : null;
            },
        });
        return await runBatch(store, production ? productionExecutor(acquire, store) : acquire, {
            minutes: Number(values.minutes), retryFailures: values.retry, signal: stop.signal,
            async metrics() {
                const [api, artwork] = queueNames.map((name, index) => {
                    const after = coordinator.getStatistics(name);
                    return Object.fromEntries(['started', 'completed', 'retries', 'failures', 'rateLimited', 'bytes'].map(key =>
                        [key, (after[key] ?? 0) - (snapshots[index][key] ?? 0)]));
                });
                return {
                    api, cdn: artwork,
                    staging_database_bytes: (await stat(file)).size,
                    staging_artwork_bytes: stagingBytes.get().bytes,
                    application_database_bytes: await databaseUsage().catch(() => null),
                    tmdb_catalogue_database_bytes: production ? (await pool.query(`
                        SELECT COALESCE(sum(pg_total_relation_size(oid)), 0)::text AS bytes
                        FROM pg_class WHERE relnamespace = 'tmdb_catalogue'::regnamespace AND relkind = 'r'
                    `)).rows[0].bytes : null,
                };
            },
        });
    } finally {
        process.off('SIGINT', pause);
        process.off('SIGTERM', pause);
    }
}

try {
    console.log(JSON.stringify(await executeCommand(), null, 2));
} catch (error) {
    console.error(error.code ? `TMDB staging error (${error.code}).` : error.message);
    process.exitCode = 1;
} finally {
    database?.close();
    await pool?.end();
}
