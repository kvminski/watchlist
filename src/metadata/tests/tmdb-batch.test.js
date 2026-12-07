import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setImmediate } from 'node:timers/promises';
import { test } from 'node:test';

import { openBatchStore, runBatch } from '../import/batches.js';
import { compileManifest, rankingSlotCeiling } from '../import/manifest.js';
import { createStagingExecutor } from '../import/staging.js';
import { createCoordinator } from '../requests/coordinator.js';

function setup(t, count) {
    const directory = mkdtempSync(join(tmpdir(), 'watchlist-import-'));
    const path = join(directory, 'staging.sqlite');
    const connections = [];
    function open() {
        const database = new DatabaseSync(path);
        connections.push(database);
        return openBatchStore(database, { excludedIds: new Set() });
    }
    t.after(() => {
        for (const database of connections) database.close();
        rmSync(directory, { force: true, recursive: true });
    });
    const store = open();
    store.seed(Array.from({ length: count }, (_, index) => ({ id: index + 1, memberships: [] })));
    return { store, open };
}

test('deduplicates TMDB IDs across rankings while preserving memberships and rank', () => {
    const lists = {
        allTimeBest: [1, 2], bestMiniseries: [3], longRunningSeries: [4],
        newReleases: [5], returningSeries: [6], bestOfPoland: [1], koreanDramas: [7],
    };
    const catalogue = compileManifest(lists);
    assert.equal(catalogue.length, 7);
    assert.deepEqual(catalogue[0].memberships, [{ ranking: 'allTimeBest', rank: 1 }, { ranking: 'bestOfPoland', rank: 1 }]);
    assert.equal(rankingSlotCeiling, 3470);
    assert.throws(() => compileManifest({ ...lists, allTimeBest: [1, 1] }), /Invalid ranked/);
    assert.throws(() => compileManifest({ ...lists, returningSeries: Array.from({ length: 101 }, (_, index) => index + 1) }), /Invalid ranked/);
});

test('appends a bounded expansion without requeuing completed targets', async t => {
    const { store, open } = setup(t, 1);
    await runBatch(store, async () => ({ result: {} }));
    const targets = [1, 2, 3].map(id => ({ id, memberships: [] }));
    assert.throws(() => store.seed(targets, { append: true, catalogueLimit: 0 }), /Invalid acquisition/);
    store.seed(targets, { append: true, catalogueLimit: 2 });
    const resumed = open();
    assert.equal(resumed.status().completed_series, 1);
    assert.deepEqual(resumed.pending().map(task => task.series_id), [2]);
});

test('finishes admitted work at the deadline, then resumes without repeating it', async t => {
    const { store, open } = setup(t, 3);
    let elapsed = 0;
    const called = [];
    const execution = async task => {
        called.push(task.series_id);
        elapsed += 61_000;
        return { result: {} };
    };
    const stopped = await runBatch(store, execution, { minutes: 1, concurrency: 1, now: () => elapsed });
    assert.equal(stopped.completed_series, 1);
    assert.equal(stopped.remaining_series, 2);
    assert.equal(stopped.outcome, 'paused');
    assert.equal((await runBatch(open(), execution, { now: () => elapsed })).remaining_series, 0);
    assert.deepEqual(called, [1, 2, 3]);
});

test('finishes in-flight work on a stop requested from another connection', async t => {
    const { store, open } = setup(t, 2);
    const external = open();
    let release;
    const run = runBatch(store, async () => {
        await new Promise(resolve => { release = resolve; });
        return { result: {} };
    }, { concurrency: 1 });
    while (!release) await setImmediate();
    assert.equal(external.requestStop(), true);
    release();
    assert.equal((await run).remaining_series, 1);
    assert.equal(external.requestStop(), false);
});

test('preserves a deferred item and admits no later request while draining', async t => {
    const { store } = setup(t, 2);
    const db = new DatabaseSync(':memory:');
    t.after(() => db.close());
    const queue = createCoordinator(db);
    const started = [];
    let release;
    const run = runBatch(store, (task, admissionSignal) => queue.request('api', async () => {
        started.push(task.series_id);
        await new Promise(resolve => { release = resolve; });
        return { result: {} };
    }, { rate: 1, admissionSignal }), { minutes: 0.001 });
    while (!release) await setImmediate();
    await new Promise(resolve => setTimeout(resolve, 90));
    release();
    const report = await run;
    assert.deepEqual(started, [1]);
    assert.equal(report.pending_items, 1);
    assert.equal(report.failed_items, 0);
});

test('durably saves seasons, episodes and verified artwork across batches', async t => {
    const { store, open } = setup(t, 1);
    const fetched = [];
    const execute = createStagingExecutor({
        storage: {},
        metadata: {
            async getSeriesDetails(id) {
                fetched.push(id);
                return { series: { posterPath: '/abc.jpg' }, seasons: [{ seasonNumber: 1 }] };
            },
            async getSeasonDetails(id, number) {
                fetched.push([id, number]);
                return { season: { providerId: number, seasonNumber: number, posterPath: '/xyz.jpg' }, episodes: [{ providerId: 7, stillPath: '/retired.jpg' }] };
            },
        },
        findArtwork: async ({ path }) => path === '/abc.jpg' ? { reference: {}, storage: {} } : null,
        verify: async () => ({ needsDownload: false }),
        download: async url => { fetched.push(url); return {}; },
        storeFile: async () => ({ storagePath: 'checked.jpg', sizeBytes: 10 }),
    });
    let elapsed = 0;
    await runBatch(store, async (...args) => {
        elapsed = 61_000;
        return execute(...args);
    }, { minutes: 1, now: () => elapsed });
    const resumed = await runBatch(open(), execute);
    assert.equal(resumed.completed_series, 1);
    assert.equal(resumed.completed_seasons, 1);
    assert.equal(resumed.completed_episodes, 1);
    assert.equal(resumed.downloaded_artwork, 1);
    assert.equal(resumed.reused_artwork, 1);
    assert.deepEqual(fetched, [1, [1, 1], 'https://image.tmdb.org/t/p/w185/xyz.jpg']);
});

test('retains failed items for review and retries only unfinished work', async t => {
    const { store, open } = setup(t, 2);
    await runBatch(store, task => {
        if (task.series_id === 2) throw Object.assign(new Error('Do not persist error text'), { code: 'TIMEOUT' });
        return { result: {} };
    });
    const resumed = open();
    assert.equal(resumed.status().failed_items, 1);
    assert.deepEqual(JSON.parse(resumed.pending(10, true)[0].error), { code: 'TIMEOUT', status: null });
    await runBatch(resumed, task => {
        assert.equal(task.series_id, 2);
        return { result: {} };
    }, { retryFailures: true });
    assert.equal(resumed.status().completed_series, 2);
});

test('uses the real checksum writer to store and reuse a staged artwork file', async t => {
    const directory = mkdtempSync(join(tmpdir(), 'watchlist-stage-image-'));
    t.after(() => rmSync(directory, { force: true, recursive: true }));
    const buffer = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
        'base64',
    );
    const storage = {
        storageDir: directory, provider: 'tmdb', maxImageBytes: 1024, minFreeDiskBytes: 0n,
        dryRun: false, confirmed: true, syncEnabled: true,
    };
    let downloads = 0;
    let reference;
    const execute = createStagingExecutor({
        storage,
        findArtwork: async () => reference ? { storage, reference } : null,
        download: async () => {
            downloads++;
            return { buffer, contentType: 'image/png', sizeBytes: buffer.length };
        },
    });
    const task = { kind: 'artwork', input: { type: 'series_poster', url: 'https://image.tmdb.org/t/p/w342/test.png' } };
    await assert.rejects(execute({ ...task, input: { ...task.input, type: 'episode_still' } }), /Unsupported artwork/);
    assert.equal(downloads, 0);
    const first = (await execute(task)).result;
    assert.equal(first.artwork, 'downloaded');
    assert.match(first.content_hash, /^[a-f0-9]{64}$/);
    reference = { ...first, artwork_file_id: 'staged' };
    assert.equal((await execute(task)).result.artwork, 'reused');
    assert.equal(downloads, 1);
});

test('keeps the reserve private and ranks eligible candidates deterministically', async () => {
    const { selectReserve } = await import('../import/reserve.js');
    const base = { adult: false, name: 'Test', first_air_date: '2020-12-01', genre_ids: [18], vote_count: 25, vote_average: 7 };
    const candidates = [
        { ...base, id: 3 }, { ...base, id: 4, vote_average: 8 }, { ...base, id: 2 },
        { ...base, id: 1, vote_count: 30 }, { ...base, id: 1, vote_count: 40 },
        { ...base, id: 5, adult: true }, { ...base, id: 6, genre_ids: [16] },
        { ...base, id: 7, vote_count: 24 }, { ...base, id: 8, first_air_date: '2027-01-01' },
        { ...base, id: 9, vote_average: 6.9 }, { ...base, id: 10, vote_count: 100 },
    ];
    assert.deepEqual(selectReserve(candidates, [10], '2026-12-05'), [1, 4, 2, 3]);
    const staged = compileManifest({
        allTimeBest: [1], bestMiniseries: [1], longRunningSeries: [1],
        newReleases: [1], returningSeries: [1], bestOfPoland: [1], koreanDramas: [1],
    }, [1, 2]);
    assert.deepEqual(staged[1], { id: 2, memberships: [] });
});

test('retains provider season and episode ratings and schedules special seasons', async () => {
    const { normalizeSeason, normalizeEpisode } = await import('../providers/tmdb/normalizers.js');
    const season = normalizeSeason({ id: 2, season_number: 0, vote_average: 7.5 }, 1);
    const episode = normalizeEpisode({ id: 3, season_number: 0, episode_number: 1, vote_count: 7, vote_average: 8.5 }, 1, 2);
    assert.deepEqual([season.numVotes, season.averageRating], [null, 7.5]);
    assert.deepEqual([episode.numVotes, episode.averageRating], [7, 8.5]);
    const execute = createStagingExecutor({
        metadata: { getSeriesDetails: async () => ({ series: {}, seasons: [season] }) },
    });
    const result = await execute({ series_id: 1, kind: 'series' });
    assert.equal(result.children[0].input.number, 0);
});

test('one shared image keeps distinct owner checkpoints without extra downloads', async () => {
    let calls = 0;
    const execute = createStagingExecutor({
        storage: {}, findArtwork: async () => null,
        download: async () => { calls++; return {}; },
        storeFile: async () => ({ storagePath: 'checked.jpg' }),
        metadata: {
            getSeasonDetails: async (_id, number) => ({
                season: { providerId: number, seasonNumber: number, posterPath: '/same.jpg' },
                episodes: [{ providerId: 9, stillPath: '/retired.jpg' }],
            }),
        },
    });
    const [first, second] = await Promise.all([4, 5].map(number =>
        execute({ kind: 'season', series_id: 1, input: { number } })));
    assert.equal(first.children.length, 1);
    assert.equal(second.children.length, 1);
    const children = [...first.children, ...second.children];
    assert.notEqual(children[0].key, children[1].key);
    const results = await Promise.all(children.map(child => execute(child)));
    assert.deepEqual(results.map(item => item.result.artwork), ['downloaded', 'reused']);
    assert.equal(calls, 1);
});

test('identity fallback searches original titles and years but sends candidates to review', async () => {
    const { resolveIdentity } = await import('../import/identity.js');
    const source = { imdbId: 'tt1234567', originalTitle: 'Original', primaryTitle: 'Translated', startYear: 2020 };
    const queries = [];
    const result = await resolveIdentity(source, {
        find: async () => [],
        search: async (name, year) => {
            queries.push([name, year]);
            return [{ providerId: 7 }, { providerId: 8 }];
        },
    });
    assert.deepEqual(queries, [['Original', 2020], ['Translated', 2020]]);
    assert.equal(result.status, 'review');
    assert.equal(result.tmdbId, null);
});

test('an existing IMDb Find link can verify an unrated candidate but conflicts require review', async () => {
    const { resolveIdentity } = await import('../import/identity.js');
    const source = { imdbId: 'tt1234567', originalTitle: 'Test title', primaryTitle: 'Test title', startYear: 2020, country: 'PL' };
    const candidate = { providerId: 7, name: 'Test title', firstAirDate: '2020-01-01', originCountries: ['PL'], numVotes: 0 };
    assert.equal((await resolveIdentity(source, { find: async () => [candidate] })).tmdbId, 7);
    assert.equal((await resolveIdentity(source, { find: async () => [candidate, { ...candidate, providerId: 8 }] })).status, 'review');
    assert.equal((await resolveIdentity(source, { find: async () => [{ ...candidate, originCountries: ['US'] }] })).status, 'review');
});

test('TMDB-only score keeps zero-vote catalogue entries eligible and shrinks low-confidence scores', async () => {
    const { previewTmdbScores } = await import('../import/calibration.js');
    const base = { name: 'Test', adult: false, firstAirDate: '2020-01-01', genres: ['Drama'], episodeCount: 20 };
    const preview = previewTmdbScores([
        { ...base, providerId: 1, numVotes: 0 },
        { ...base, providerId: 2, numVotes: 1, averageRating: 10 },
        { ...base, providerId: 3, numVotes: 500, averageRating: 9.5 },
        { ...base, providerId: 4, numVotes: 500, averageRating: 5 },
        { ...base, providerId: 5, numVotes: 500, averageRating: 10, genres: ['News'] },
    ], { asOf: '2026-12-05' });
    assert.equal(preview.eligible, 4);
    assert.equal(preview.unrated, 1);
    assert.equal(preview.scores[0].id, 3);
    assert.equal(preview.confidence[100], 2);
});

test('verified matches retain scheduling priority over supplemental reserve IDs', t => {
    const { store } = setup(t, 1);
    store.seed([{ id: 2, memberships: [] }], { append: true, reserve: true });
    store.seed([{ id: 100, memberships: [] }], { append: true });
    assert.deepEqual(store.pending().map(row => row.series_id), [1, 100, 2]);
    store.seed([{ id: 2, memberships: [] }], { append: true });
    assert.deepEqual(store.pending().map(row => row.series_id), [1, 2, 100]);
});

test('a failed PostgreSQL publish is retried using durable acquisition work only', async t => {
    const { productionExecutor } = await import('../import/production.js');
    const database = new DatabaseSync(':memory:');
    t.after(() => database.close());
    const store = openBatchStore(database, { publish: true });
    store.seed([{ id: 1, memberships: [] }]);
    let acquisitions = 0;
    let writes = 0;
    const publishTimes = [];
    const execute = productionExecutor(async () => {
        acquisitions++;
        return { result: { series: { providerId: 1, name: 'Test' } } };
    }, store, {
        transact: operation => operation({}),
        async publish(_, payload) {
            assert.equal(payload.series.providerId, 1);
            assert.deepEqual(payload.memberships, []);
            publishTimes.push(payload.fetchedAt);
            if (++writes === 1) throw Object.assign(new Error('Database outage'), { code: '08006' });
        },
    });
    const first = await runBatch(store, execute);
    assert.equal(first.completed_series, 0);
    assert.equal(first.failed_items, 1);
    assert.equal(store.pending(1, true)[0].kind, 'publish');

    const resumed = await runBatch(store, execute, { retryFailures: true });
    assert.equal(resumed.completed_series, 1);
    assert.equal(acquisitions, 1);
    assert.equal(writes, 2);
    assert.equal(publishTimes[0], publishTimes[1]);
});

test('mixed expansion preserves completed work and history while capping and prioritizing new targets', async t => {
    const { store, open } = setup(t, 2);
    await runBatch(store, async () => ({ result: { cached: true } }));
    const history = store.status().last_batch;
    const reserve = Array.from({ length: 4000 }, (_, index) => ({ id: index + 10, memberships: [], reserve: true }));
    const reopened = open();
    reopened.seed([{ id: 2, memberships: [] }, { id: 7000, memberships: [] }, ...reserve], { append: true });
    reopened.seed([{ id: 7000, memberships: [] }, ...reserve], { append: true });
    assert.equal(reopened.status().total_series, 4000);
    assert.equal(reopened.status().completed_series, 2);
    assert.equal(reopened.status().pending_items, 3998);
    assert.deepEqual(reopened.status().last_batch, history);
    assert.deepEqual(reopened.pending(3).map(row => row.series_id), [7000, 10, 11]);
});

test('title-based identity requires an exact title and year with a corroborating external ID', async () => {
    const { resolveIdentity } = await import('../import/identity.js');
    const source = { imdbId: 'tt1234567', originalTitle: 'Original', primaryTitle: 'Original', startYear: 2020, country: 'PL', language: 'pl' };
    const accepted = { providerId: 7, name: 'Original', firstAirDate: '2020-01-01', originCountries: ['PL'], originalLanguage: 'pl' };
    const find = async () => [];
    const result = await resolveIdentity(source, { find, search: async () => [accepted], externalId: async () => source.imdbId });
    assert.equal(result.tmdbId, 7);
    assert.equal(result.evidence.method, 'search_external_id');
    assert.equal((await resolveIdentity(source, { find, search: async () => [accepted], externalId: async () => 'tt9876543' })).status, 'review');
    assert.equal((await resolveIdentity(source, {
        find, search: async () => [{ ...accepted, originalLanguage: 'en' }], externalId: () => assert.fail(),
    })).status, 'review');
});

test('status updates the estimate from saved batch time when the manifest expands', async t => {
    const { store } = setup(t, 2);
    let elapsed = 0;
    await runBatch(store, async () => {
        elapsed += 10_000;
        return { result: {} };
    }, { concurrency: 1, now: () => elapsed });
    store.seed([{ id: 3, memberships: [] }, { id: 4, memberships: [] }], { append: true });
    assert.equal(store.status().recorded_active_seconds, 20);
    assert.equal(store.status().estimated_remaining_seconds_from_history, 20);
});

test('accepts a bounded structurally valid headerless CDN JPEG and rejects invalid or explicitly unsupported responses', async () => {
    const { downloadArtwork } = await import('../artwork/client.js');
    const jpeg = Buffer.from('ffd8ffc0000b080001000101011100ffd9', 'hex');
    const request = (body, headers) => downloadArtwork('https://image.tmdb.org/t/p/w300/test.jpg', {
        fetchImpl: async () => new Response(body, { headers }),
    });
    assert.equal((await request(jpeg)).contentType, 'image/jpeg');
    await assert.rejects(request(jpeg.subarray(0, -2)), { code: 'UNSUPPORTED_CONTENT_TYPE' });
    await assert.rejects(request(Buffer.from('<html>bad response</html>')), { code: 'UNSUPPORTED_CONTENT_TYPE' });
    await assert.rejects(request(jpeg, { 'Content-Type': 'text/html' }), { code: 'UNSUPPORTED_CONTENT_TYPE' });
});

test('the batch report includes its own recorded active time', async t => {
    const { store } = setup(t, 2);
    let elapsed = 0;
    const report = await runBatch(store, async () => {
        elapsed += 61_000;
        return { result: {} };
    }, { minutes: 1, concurrency: 1, now: () => elapsed });
    assert.equal(report.recorded_active_seconds, 61);
    assert.equal(report.estimated_remaining_seconds_from_history, 61);
    assert.equal(store.status().recorded_active_seconds, report.recorded_active_seconds);
});
