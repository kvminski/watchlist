import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setImmediate } from 'node:timers/promises';
import { test } from 'node:test';
import { Worker } from 'node:worker_threads';

import { createCoordinator } from '../requests/coordinator.js';
import { openPilotCheckpoint } from '../requests/pilot-checkpoint.js';
import { createTmdbHttpError } from '../providers/tmdb/errors.js';

function setup(t) {
    const directory = mkdtempSync(join(tmpdir(), 'watchlist-queues-'));
    const path = join(directory, 'state.sqlite');
    const first = new DatabaseSync(path);
    const second = new DatabaseSync(path);
    t.after(() => {
        first.close();
        second.close();
        rmSync(directory, { force: true, recursive: true });
    });
    let time = 0;
    const clocks = { now: () => time, wait: async delay => { time += delay; }, random: () => 0 };
    return {
        first, second, path, clocks,
        a: createCoordinator(first, clocks),
        b: createCoordinator(second, clocks),
    };
}

test('spaces API starts across connections and gives artwork its own budget', async t => {
    const { a, b, clocks } = setup(t);
    const results = [];
    await a.request('api', () => results.push(clocks.now()), { rate: 5 });
    await b.request('artwork', () => results.push(clocks.now()));
    await b.request('api', () => results.push(clocks.now()), { rate: 5 });
    assert.deepEqual(results, [0, 0, 200]);
});

test('enforces a shared start budget across independent Node workers', async t => {
    const { path } = setup(t);
    const moduleUrl = new URL('../requests/coordinator.js', import.meta.url).href;
    function run() {
        return new Promise((resolve, reject) => {
            const worker = new Worker(`
                const { parentPort, workerData } = require('node:worker_threads');
                const { DatabaseSync } = require('node:sqlite');
                import(workerData.moduleUrl).then(async ({ createCoordinator }) => {
                    const coordinator = createCoordinator(new DatabaseSync(workerData.path));
                    const start = () => coordinator.request('api', () => Date.now(), { rate: 5 });
                    parentPort.postMessage([await start(), await start()]);
                });
            `, { eval: true, workerData: { moduleUrl, path } });
            worker.once('message', resolve);
            worker.once('error', reject);
        });
    }
    const starts = (await Promise.all([run(), run()])).flat().sort((a, b) => a - b);
    assert.ok(starts.slice(1).every((time, index) => time - starts[index] >= 190), String(starts));
});

test('shares Retry-After, halves rate, retries with backoff and recovers gradually', async t => {
    const { a, b, clocks } = setup(t);
    const times = [];
    await a.request('api', () => {
        times.push(clocks.now());
        if (times.length === 1) throw createTmdbHttpError(429, '75');
        if (times.length === 2) throw createTmdbHttpError(503);
    }, { rate: 10, maxAttempts: 3 });
    assert.deepEqual(times, [0, 75_000, 79_000]);
    assert.equal(b.getStatistics('api').adaptiveCeiling, 5);
    await clocks.wait(60_000);
    await b.request('api', () => {}, { rate: 10 });
    assert.equal(a.getStatistics('api').adaptiveCeiling, 6);
    assert.equal(a.getStatistics('api').retries, 2);
});

test('halts API authorization failures across connections without stopping artwork', async t => {
    const { a, b } = setup(t);
    await assert.rejects(a.request('api', () => { throw createTmdbHttpError(401); }), { statusCode: 401 });
    await assert.rejects(b.request('api', () => assert.fail()), { code: 'TMDB_QUEUE_STOPPED' });
    assert.equal(await b.request('artwork', () => 1), 1);
    assert.equal(b.resumeStoppedQueue('api'), true);
    assert.equal(await a.request('api', () => 2), 2);
    assert.equal(b.resumeStoppedQueue('api'), false);
});

test('enforces the in-flight cap, cancels queued work and recovers a dead lease', async t => {
    const { first, second, clocks } = setup(t);
    const a = createCoordinator(first, { ...clocks, wait: async (delay, _, { signal }) => {
        await setImmediate();
        signal?.throwIfAborted();
        await clocks.wait(delay);
    } });
    const b = createCoordinator(second, { ...clocks, wait: aWait });
    async function aWait(delay, _, { signal }) {
        await setImmediate();
        signal?.throwIfAborted();
        await clocks.wait(delay);
    }
    const finishes = [];
    const downloads = Array.from({ length: 6 }, () => a.request('artwork', () =>
        new Promise(resolve => finishes.push(resolve))));
    while (finishes.length < 6) await setImmediate();
    assert.equal(b.getStatistics('artwork').active, 6);

    const abort = new AbortController();
    const queued = b.request('artwork', () => assert.fail(), { signal: abort.signal });
    abort.abort();
    await assert.rejects(queued, { name: 'AbortError' });
    for (const finish of finishes) finish();
    await Promise.all(downloads);

    first.prepare('INSERT INTO lease VALUES (?, ?, ?)').run('abandoned', 'artwork', clocks.now());
    await b.request('artwork', () => assert.equal(b.getStatistics('artwork').active, 1));
    assert.equal(a.getStatistics('artwork').active, 0);
});

test('recovers unfinished pilot items and prevents duplicate completion', t => {
    const { first, second } = setup(t);
    const initial = openPilotCheckpoint(first);
    initial.initialize([{ id: 1, rate: 5 }, { id: 2, rate: 10 }]);
    assert.equal(initial.complete(1, { episodes: 12 }), true);
    const resumed = openPilotCheckpoint(second);
    resumed.initialize([{ id: 3, rate: 15 }]);
    assert.deepEqual(resumed.list().filter(row => row.result === null).map(row => row.id), [2]);
    assert.equal(resumed.complete(1, {}), false);
    assert.deepEqual(resumed.list()[0].result, { episodes: 12 });
});

test('stops repeated service failures and keeps the shared cooldown after a resume', async t => {
    const { a, b, clocks } = setup(t);
    const start = () => a.request('api', () => {
        throw createTmdbHttpError(503, new Date(clocks.now() + 10_000).toUTCString());
    });
    for (let i = 0; i < 8; i++) await assert.rejects(start(), { statusCode: 503 });
    const resumeAt = clocks.now();
    const cooldown = a.getStatistics('api').cooldownUntil;
    assert.equal(cooldown, resumeAt + 10_000);
    await assert.rejects(b.request('api', () => assert.fail()), { code: 'TMDB_QUEUE_STOPPED' });
    assert.equal(b.resumeStoppedQueue('api'), true);
    await a.request('api', () => assert.equal(clocks.now(), cooldown));
});

test('coalesces canonical API URLs in flight and keeps locale and cancellation separate', async t => {
    const { a } = setup(t);
    const { createTmdbClient } = await import('../providers/tmdb/client.js');
    const requests = [];
    const get = createTmdbClient({
        coordinator: () => a,
        getAccessToken: () => 'test-only',
        fetchImpl: async (url, { signal }) => {
            requests.push({ url: url.href, signal });
            return Response.json({ id: 12 });
        },
    });

    await Promise.all([
        get('tv/12', { language: 'pl-PL', page: 1 }),
        get('tv/12', { page: 1, language: 'pl-PL' }),
        get('tv/12', { language: 'en-US', page: 1 }),
        get('tv/12', { language: 'pl-PL', page: 1 }, { signal: new AbortController().signal }),
    ]);
    assert.equal(requests.length, 3);
    await get('tv/12', { language: 'pl-PL', page: 1 });
    assert.equal(requests.length, 4);
});

test('passes HTTP Retry-After from the API client to the coordinator', async t => {
    const { a, clocks } = setup(t);
    const { createTmdbClient } = await import('../providers/tmdb/client.js');
    let attempts = 0;
    const get = createTmdbClient({
        coordinator: () => a,
        getAccessToken: () => 'test-only',
        fetchImpl: async () => ++attempts === 1
            ? new Response(null, { status: 429, headers: { 'Retry-After': '8' } })
            : Response.json({ id: 12 }),
    });
    assert.deepEqual(await get('tv/12', {}, { maxAttempts: 2 }), { id: 12 });
    assert.equal(clocks.now(), 8000);
    assert.equal(a.getStatistics('api').rateLimited, 1);
});
