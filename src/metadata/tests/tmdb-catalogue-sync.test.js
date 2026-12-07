import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';

import { acquisitionBaseline, changedCatalogueIds, changeWindow, checkRunApproval, manualRequest, selectTargets } from '../catalogue-sync/plan.js';
import { openSyncJournal } from '../catalogue-sync/journal.js';
import { openBatchStore, runBatch } from '../import/batches.js';
import { createStagingExecutor } from '../import/staging.js';

const now = Date.parse('2026-12-10T12:00:00Z');
const previous = { through: '2026-12-08', reconciledOn: '2026-12-01', reconcileAfter: 2 };
const catalogue = [
    { id: 1, fetched_at: '2026-12-01', status: 'Ended', season_count: 0 },
    { id: 2, fetched_at: '2026-12-09', status: 'Returning Series', season_count: 0 },
    { id: 3, fetched_at: '2026-12-10', status: 'Ended', season_count: 0 },
    { id: 4, fetched_at: '2026-12-10', status: 'Ended', season_count: 0 },
];

test('scans all overlapping UTC change pages, deduplicating only existing catalogue IDs', async () => {
    const { window } = changeWindow(now, previous);
    assert.deepEqual(window, { start: '2026-12-07', end: '2026-12-09' });
    const dates = [];
    const selected = await changedCatalogueIds(async (endpoint, query) => {
        assert.equal(endpoint, 'tv/changes');
        assert.equal(query.start_date, query.end_date);
        dates.push([query.start_date, query.page]);
        return { page: query.page, total_pages: 2, total_results: 2, results: [{ id: query.page === 1 ? 3 : 800 }] };
    }, window, new Set(catalogue.map(row => row.id)));
    assert.deepEqual([...selected], [3]);
    assert.deepEqual(dates, [['2026-12-07', 1], ['2026-12-07', 2], ['2026-12-08', 1],
        ['2026-12-08', 2], ['2026-12-09', 1], ['2026-12-09', 2]]);
});

test('rejects truncated pagination and waits for authorized retries after a bounded-feed failure', async () => {
    const window = { start: '2026-12-09', end: '2026-12-09' };
    const ids = new Set([1]);
    await assert.rejects(changedCatalogueIds(async () => ({ page: 1, total_pages: 500, results: [] }), window, ids),
        { code: 'CHANGE_FEED_LIMIT' });
    await assert.rejects(changedCatalogueIds(async () => ({ page: 1, total_pages: 1, total_results: 2, results: [{ id: 1 }] }),
        window, ids), /Incomplete/);
    const signal = AbortSignal.abort(new Error('Stopped'));
    await assert.rejects(changedCatalogueIds(() => assert.fail('would schedule another page'), window, ids, { admissionSignal: signal }),
        /Stopped/);
});

test('manual changes never select old or active records by age or reconcile without approval', () => {
    const window = changeWindow(now, previous);
    const request = manualRequest({});
    assert.deepEqual(selectTargets(catalogue, new Set([3, 800]), request, window).targets, [3]);
    const gap = changeWindow(now, { through: '2026-11-01' });
    assert.equal(gap.window, null);
    assert.equal(gap.gap, true);
    assert.deepEqual(selectTargets(catalogue, new Set(), request, gap), {
        targets: [], through: null, estimated_detail_requests: 0,
    });
    assert.deepEqual(acquisitionBaseline(catalogue), { through: '2026-11-30' });
});

test('manual single and group refresh validate and deduplicate existing IDs without advancing change history', () => {
    const window = changeWindow(now, previous);
    for (const mode of ['refresh','ratings','reconcile','pilot']) {
        assert.deepEqual(selectTargets(catalogue, [], manualRequest({ mode, ids: '2' }), window).targets, [2]);
        assert.deepEqual(selectTargets(catalogue, [], manualRequest({ mode, ids: '3,1,1' }), window),
            { targets: [1,3], through: null, estimated_detail_requests: 2 });
    }
    assert.throws(() => selectTargets(catalogue, [], manualRequest({ mode: 'refresh', ids: '900' }), window), /already exist/);
    const broad = manualRequest({ mode: 'reconcile', all: true });
    assert.equal(selectTargets(catalogue, [], broad, window).through, '2026-12-09');
    assert.throws(() => manualRequest({ all: true }), /--all/);
    assert.throws(() => manualRequest({ mode: 'pilot', ids: '1, bad' }), /Invalid canonical/);
    const wide = Array.from({length:51}, (_, index)=>index+1);
    assert.throws(() => manualRequest({ mode: 'pilot', ids: wide.join(',') }), /50 unique/);
    assert.throws(() => checkRunApproval({mode:'pilot'}, 16, [1], true), /15 minutes/);
    assert.throws(() => checkRunApproval({mode:'pilot'}, 15, wide, true), /50 series/);
    assert.throws(() => checkRunApproval(broad, 15, wide, false), /explicit approval/);
    assert.doesNotThrow(() => checkRunApproval(broad, 15, wide, true));
});

test('keeps the previous checkpoint through a failed publication and resumes the same work', async t => {
    const journalDb = new DatabaseSync(':memory:');
    const workDb = new DatabaseSync(':memory:');
    t.after(() => { journalDb.close(); workDb.close(); });
    const journal = openSyncJournal(journalDb);
    const window = changeWindow(now, previous);
    const run = journal.begin('2026-12-10', { mode: 'changes' }, window);
    journal.failPlanning(run.id, { code: 'TIMEOUT' });
    assert.deepEqual(journal.active().planning_error, { code: 'TIMEOUT', status: null });
    journal.resume(run.id);
    assert.equal(journal.active().planning_error, null);
    journal.savePlan(run.id, { targets: [1], through: window.through });
    journal.stop();
    assert.equal(journal.stopped(run.id), true);
    journal.resume(run.id);
    assert.equal(journal.stopped(run.id), false);
    const work = openBatchStore(workDb, { publish: true });
    work.seed([{ id: 1, memberships: [] }]);
    let metadataRequests = 0;
    const runOnce = () => runBatch(work, task => {
        if (task.kind === 'publish') throw Object.assign(new Error('Transient'), { code: '08006' });
        metadataRequests++;
        return { result: { series: { providerId: 1 } } };
    });
    const failed = await runOnce();
    assert.equal(journal.finish(run.id, '2026-12-10', failed), false);
    assert.equal(journal.previous(), null);
    const complete = await runBatch(openBatchStore(workDb, { publish: true }), task => {
        assert.equal(task.kind, 'publish');
        return { result: { published: true } };
    }, { retryFailures: true });
    assert.equal(journal.finish(run.id, '2026-12-10', complete), true);
    assert.equal(metadataRequests, 1);
    assert.equal(journal.checkpoint(), '2026-12-09');
    const pilot = journal.begin('2026-12-11', { mode: 'pilot' }, {});
    journal.savePlan(pilot.id, { targets: [1], through: null });
    assert.equal(journal.finish(pilot.id, '2026-12-11', complete), true);
    assert.equal(journal.checkpoint(), '2026-12-09');
});

test('preserves usable artwork when a source path is absent, rechecks new paths, and detects season identity drift', async () => {
    const downloads = [];
    const executor = createStagingExecutor({
        storage: {},
        metadata: {
            getSeriesDetails: async () => ({ series: { backdropPath: '/new.jpg' }, seasons: [{ providerId: 11, seasonNumber: 1 }] }),
            getSeasonDetails: async () => ({ season: { providerId: 12 }, episodes: [] }),
        },
        selectArtworkPath: (type, owner, path) => path ?? (type === 'series_poster' && owner === 1 ? '/stored.jpg' : null),
        findArtwork: async input => input.path === '/stored.jpg' ? { reference: {}, storage: {} } : null,
        verify: async () => ({ needsDownload: false }),
        download: async url => { downloads.push(url); throw Object.assign(new Error('Unavailable'), { statusCode: 404 }); },
    });
    const { children } = await executor({ series_id: 1, kind: 'series' });
    assert.equal((await executor(children[1])).result.artwork, 'reused');
    assert.equal((await executor(children[2])).result.artwork, 'unavailable');
    assert.equal(downloads.length, 1);
    await assert.rejects(executor({ ...children[0], series_id: 1 }), { code: 'INVALID_RESPONSE' });
});
