import { mkdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { performance } from 'node:perf_hooks';

import pool from '../../db.js';
import { downloadArtwork } from '../artwork/client.js';
import { ARTWORK_CONFIG, ARTWORK_TYPES, DEFAULT_ARTWORK_VARIANTS } from '../artwork/config.js';
import { buildArtworkUrl } from '../artwork/plan.js';
import { validateDownloadedArtwork } from '../artwork/synchronization/validation.js';
import { verifyArtworkReference } from '../artwork/synchronization/verification.js';
import { loadMetadataConfig } from '../config.js';
import { tmdbProvider } from '../providers/tmdb/provider.js';
import { getSharedCoordinator } from './coordinator.js';
import { openPilotCheckpoint } from './pilot-checkpoint.js';

const rates = [5, 10, 15];
const sampleSize = 60;
const storage = {
    provider: 'tmdb',
    storageDir: loadMetadataConfig().artworkStorageDir,
    maxImageBytes: ARTWORK_CONFIG.maxImageBytes,
    normalizeDownloadedContentType: true,
};

async function readOnly(operation) {
    const client = await pool.connect();
    try {
        await client.query('BEGIN READ ONLY');
        try {
            return await operation(client);
        } finally {
            await client.query('ROLLBACK');
        }
    } finally {
        client.release();
    }
}

async function selectTargets() {
    const { rows } = await readOnly(client => client.query(`
        SELECT m.external_id AS id
        FROM series_provider_mappings m
        JOIN metadata_providers p ON p.id = m.provider_id AND p.code = 'tmdb'
        JOIN series_metadata s ON s.mapping_id = m.id
        WHERE m.match_status = 'matched' AND NOT m.review_required
        ORDER BY s.season_count NULLS LAST, s.episode_count NULLS LAST, m.external_id
    `));
    const ids = [...new Set(rows.map(({ id }) => Number(id)).filter(id => Number.isSafeInteger(id) && id > 0))];
    if (ids.length < sampleSize) throw new Error('Insufficient confirmed TMDB mappings for pilot.');
    return Array.from({ length: sampleSize }, (_, index) => ({
        id: ids[Math.floor(index * (ids.length - 1) / (sampleSize - 1))],
        rate: rates[index % rates.length],
    }));
}

async function findStoredArtwork(id) {
    const { rows } = await readOnly(client => client.query(`
        SELECT f.*, r.artwork_file_id, r.artwork_type, r.provider_path, r.variant
        FROM series_provider_mappings m
        JOIN metadata_providers p ON p.id = m.provider_id AND p.code = 'tmdb'
        JOIN artwork_files f ON f.provider_id = p.id
        JOIN artwork_references r ON r.artwork_file_id = f.id
        LEFT JOIN episode_metadata e ON e.id = r.episode_id
        LEFT JOIN season_metadata s ON s.id = COALESCE(r.season_id, e.season_id)
        WHERE m.external_id = $1 AND COALESCE(r.series_mapping_id, s.mapping_id) = m.id
          AND r.provider_path = r.stored_provider_path AND r.variant = r.stored_variant
    `, [String(id)]));
    return new Map(rows.map(row => [
        buildArtworkUrl(row.artwork_type, row.variant, row.provider_path), row,
    ]));
}

async function forEachConcurrent(items, concurrency, operation, controller) {
    let next = 0;
    async function worker() {
        try {
            while (next < items.length) {
                controller.signal.throwIfAborted();
                await operation(items[next++]);
            }
        } catch (error) {
            controller.abort(error);
            throw error;
        }
    }
    const workers = Array.from({ length: Math.min(concurrency, items.length) }, worker);
    const results = await Promise.allSettled(workers);
    const failure = results.find(result => result.status === 'rejected');
    if (failure) throw controller.signal.reason;
}

function urlsFor(type, paths) {
    return paths.filter(Boolean).map(path => buildArtworkUrl(type, DEFAULT_ARTWORK_VARIANTS[type], path));
}

function numericDelta(before, after, key) {
    return (after[key] ?? 0) - (before[key] ?? 0);
}

async function runPilot(checkpoint, signalController) {
    const coordinator = getSharedCoordinator();
    const { signal } = signalController;
    if (!checkpoint.list().length) checkpoint.initialize(await selectTargets());

    const completedArtwork = new Map();

    function checkArtwork(url, existing) {
        if (completedArtwork.has(url)) return completedArtwork.get(url);
        const result = (async () => {
            if (existing && !(await verifyArtworkReference(existing, storage)).needsDownload) return 'reused';
            try {
                const download = await downloadArtwork(url, { signal, maxAttempts: 5 });
                validateDownloadedArtwork(download, storage);
                return 'downloaded';
            } catch (error) {
                if (error.statusCode === 404) return 'unavailable';
                throw error;
            }
        })();
        completedArtwork.set(url, result);
        return result;
    }

    for (const rate of rates) {
        const batch = checkpoint.list().filter(row => row.rate === rate && row.result === null);
        if (!batch.length) continue;
        const startedAt = performance.now();
        const apiBefore = coordinator.getStatistics('api');
        const cdnBefore = coordinator.getStatistics('artwork');
        let done = 0;
        const progress = setInterval(() => {
            const api = coordinator.getStatistics('api');
            const cdn = coordinator.getStatistics('artwork');
            console.log(JSON.stringify({
                rate, done, remaining: batch.length - done, api, cdn,
                etaSeconds: done ? Math.ceil((performance.now() - startedAt) / 1000 / done * (batch.length - done)) : null,
            }));
        }, 10_000);
        try {
            await forEachConcurrent(batch, 6, async ({ id }) => {
                const options = { rate, maxAttempts: 5, signal };
                const dbStarted = performance.now();
                const existing = await findStoredArtwork(id);
                const dbMs = performance.now() - dbStarted;
                const { series, seasons } = await tmdbProvider.getSeriesDetails(id, options);
                const selected = seasons.filter(season => season.seasonNumber !== 0);
                const records = [];
                await forEachConcurrent(selected, 2, async season => {
                    records.push(await tmdbProvider.getSeasonDetails(id, season.seasonNumber, options));
                }, signalController);
                records.sort((a, b) => a.season.seasonNumber - b.season.seasonNumber);

                const urls = new Set([
                    ...urlsFor(ARTWORK_TYPES.SERIES_POSTER, [series.posterPath]),
                    ...urlsFor(ARTWORK_TYPES.SERIES_BACKDROP, [series.backdropPath]),
                    ...urlsFor(ARTWORK_TYPES.SEASON_POSTER, records.map(record => record.season.posterPath)),
                ]);
                const artwork = { reused: 0, downloaded: 0, unavailable: 0 };
                await forEachConcurrent([...urls], 2, async url => {
                    artwork[await checkArtwork(url, existing.get(url))]++;
                }, signalController);
                checkpoint.complete(id, {
                    seasons: records.length,
                    episodes: records.reduce((sum, record) => sum + record.episodes.length, 0),
                    dbMs,
                    ...artwork,
                });
                done++;
            }, signalController);
        } finally {
            clearInterval(progress);
            const seconds = (performance.now() - startedAt) / 1000;
            const metrics = (queue, before) => {
                const after = coordinator.getStatistics(queue);
                const keys = ['started', 'completed', 'retries', 'failures', 'rateLimited', 'latencyMs', 'bytes'];
                return Object.fromEntries(keys.map(key => [key, numericDelta(before, after, key)]));
            };
            console.log(JSON.stringify({
                tier: rate, done, seconds,
                api: metrics('api', apiBefore), cdn: metrics('artwork', cdnBefore),
            }));
        }
    }
    const rows = checkpoint.list().filter(row => row.result);
    const sum = key => rows.reduce((total, row) => total + row.result[key], 0);
    console.log(JSON.stringify({
        series: rows.length, remaining: sampleSize - rows.length,
        seasons: sum('seasons'), episodes: sum('episodes'),
        sampledStills: sum('sampledStills'), reused: sum('reused'), downloaded: sum('downloaded'),
        unavailable: sum('unavailable'), dbMs: sum('dbMs'),
    }));
}

if (process.argv.length !== 3 || process.argv[2] !== '--confirmed') {
    console.error('Use --confirmed to run the bounded 60-series TMDB pilot.');
    process.exitCode = 1;
} else {
    const directory = new URL('../../../data/tmdb-runtime/', import.meta.url);
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    const database = new DatabaseSync(new URL('pilot.sqlite', directory));
    const controller = new AbortController();
    const abort = () => controller.abort(Object.assign(new Error('Pilot interrupted'), { code: 'PILOT_INTERRUPTED' }));
    process.once('SIGINT', abort);
    process.once('SIGTERM', abort);
    try {
        await runPilot(openPilotCheckpoint(database), controller);
    } catch (error) {
        console.error(JSON.stringify({ pilot: 'stopped', code: error.code ?? 'PILOT_ERROR', status: error.statusCode ?? null }));
        process.exitCode = 1;
    } finally {
        process.off('SIGINT', abort);
        process.off('SIGTERM', abort);
        database.close();
        await pool.end();
    }
}
