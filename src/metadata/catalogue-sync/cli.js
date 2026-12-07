import { excludedCatalogueIds } from '../catalogue-origin-policy.js';
import { existsSync, mkdirSync } from 'node:fs';
import { assertMaintenanceAccess } from '../maintenance-access.js';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { DEFAULT_BATCH_MINUTES, openBatchStore, runBatch } from '../import/batches.js';
import { tmdbGet } from '../providers/tmdb/client.js';
import { getSharedCoordinator } from '../requests/coordinator.js';
import { catalogueRows, openRefreshExecutor } from './catalogue.js';
import { openSyncJournal } from './journal.js';
import { acquisitionBaseline, changedCatalogueIds, changeWindow, checkRunApproval, manualRequest, selectTargets, smallRunLimit } from './plan.js';

const root = fileURLToPath(new URL('../../../data/tmdb-catalogue-production/', import.meta.url));
const syncRoot = join(root, 'sync');
const journalFile = join(syncRoot, 'journal.sqlite');

function integer(value, name, min, max) {
    const number = Number(value);
    if (!Number.isSafeInteger(number) || number < min || number > max) throw new Error(`Invalid ${name}.`);
    return number;
}

const { positionals, values } = parseArgs({
    options: {
        confirmed: { type: 'boolean' }, locked: { type: 'boolean' }, retry: { type: 'boolean' },
        failed: { type: 'boolean' }, run: { type: 'string' },
        mode: { type: 'string' }, ids: { type: 'string' }, all: { type: 'boolean' }, resume: { type: 'boolean' },
        'approve-large': { type: 'boolean' }, 'fetch-changes': { type: 'boolean' },
        minutes: { type: 'string', default: String(DEFAULT_BATCH_MINUTES) },
        limit: { type: 'string', default: '100' },
    },
    allowPositionals: true,
});

function gapReport(catalogue, window, reason) {
    const reconciliation = selectTargets(catalogue, [], { mode: 'reconcile', ids: [], all: true }, window);
    return { outcome: 'reconciliation_required', reason, proposed_series: reconciliation.targets.length,
        estimated_detail_requests: reconciliation.estimated_detail_requests };
}

function changeBaseline(checkpoint) {
    if (checkpoint) return { through: checkpoint };
    const file = join(root, excludedCatalogueIds.size ? 'catalogue-active.sqlite' : 'catalogue.sqlite');
    if (!existsSync(file)) return null;
    const acquisition = new DatabaseSync(file, { readOnly: true });
    try {
        const { oldest, published, targets } = acquisition.prepare(`
            SELECT min(json_extract(input,'$.fetchedAt')) AS oldest,count(*) AS published,
                (SELECT count(*) FROM target) AS targets
            FROM work WHERE kind='publish' AND error IS NULL AND result IS NOT NULL
        `).get();
        return oldest && published === targets ? acquisitionBaseline([{ fetched_at: oldest }]) : null;
    } finally {
        acquisition.close();
    }
}

let journalDb, workDb, pool;
function openJournal(command) {
    const writable = command === 'run' || command === 'stop';
    if (command === 'run') mkdirSync(syncRoot, { recursive: true, mode: 0o700 });
    if (!existsSync(journalFile) && command !== 'run') return null;
    journalDb = new DatabaseSync(journalFile, { readOnly: !writable });
    return openSyncJournal(journalDb, { readOnly: !writable });
}

function openWork(id, readOnly = false) {
    const file = join(syncRoot, `run-${id}.sqlite`);
    if (readOnly && !existsSync(file)) return null;
    workDb = new DatabaseSync(file, { readOnly });
    if (readOnly && !workDb.prepare("SELECT 1 FROM sqlite_schema WHERE name='batch'").get()) return null;
    return openBatchStore(workDb, { publish: true, readOnly });
}

function reportRun(run) {
    if (!run) return null;
    const { plan, ...record } = run;
    return { ...record, plan: plan ? { ...plan, targets: plan.targets.length } : null };
}

async function runSync(journal, minutes) {
    const deadline = performance.now() + minutes * 60_000;
    let catalogue;
    let run = journal.active();
    if (run) {
        if (!values.resume || values.mode || values.ids || values.all) throw new Error('Resume the pending run with --resume.');
        checkRunApproval(run.request, minutes, run.plan?.targets ?? run.request.ids, values['approve-large']);
        journal.resume(run.id);
    } else {
        if (values.resume) throw new Error('There is no unfinished synchronization run.');
        const request = manualRequest(values);
        const started = Date.now();
        catalogue = await catalogueRows(pool);
        const checkpoint = journal.checkpoint();
        const window = changeWindow(started, changeBaseline(checkpoint));
        if (request.mode === 'changes' && window.gap) return gapReport(catalogue, window, 'change_window_expired');
        const local = selectTargets(catalogue, [], request, window);
        checkRunApproval(request, minutes, local.targets, values['approve-large']);
        run = journal.begin(new Date(started).toISOString(), request, window);
    }

    const stop = new AbortController();
    const pause = () => stop.abort();
    const timer = setTimeout(pause, Math.max(0, deadline - performance.now()));
    const monitor = setInterval(() => { if (journal.stopped(run.id)) pause(); }, 250);
    process.on('SIGINT', pause);
    process.on('SIGTERM', pause);
    try {
        const coordinator = getSharedCoordinator();
        const lanes = ['api', 'artwork'];
        const keys = ['started', 'completed', 'retries', 'failures', 'rateLimited', 'bytes'];
        const before = lanes.map(lane => coordinator.getStatistics(lane));
        const metrics = () => Object.fromEntries(lanes.map((lane, index) => {
            const after = coordinator.getStatistics(lane);
            return [lane, Object.fromEntries(keys.map(key => [key, (after[key] ?? 0) - (before[index][key] ?? 0)]))];
        }));
        let plan = run.plan;
        if (!plan) {
            catalogue ??= await catalogueRows(pool);
            if (!catalogue.length) throw new Error('Production TMDB catalogue is empty.');
            const ids = new Set(catalogue.map(row => row.id));
            let changed = new Set();
            try {
                if (run.request.mode === 'changes') {
                    changed = await changedCatalogueIds(tmdbGet, run.window.window, ids,
                        { admissionSignal: stop.signal, maxAttempts: 5 });
                }
            } catch (error) {
                if (error.code !== 'CHANGE_FEED_LIMIT') throw error;
                journal.failPlanning(run.id, error);
                journal.closePlanning(run.id, new Date().toISOString());
                return gapReport(catalogue, run.window, 'change_page_limit');
            }
            stop.signal.throwIfAborted();
            plan = selectTargets(catalogue, changed, run.request, run.window);
            journal.savePlan(run.id, plan);
        }
        checkRunApproval(run.request, minutes, plan.targets, values['approve-large']);
        const store = openWork(run.id);
        if (!store.status().total_series && plan.targets.length) {
            store.seed(plan.targets.map(id => ({ id, memberships: [] })), { catalogueLimit: plan.targets.length });
        }
        const current = store.status();
        if (!current.remaining_series && !current.active_batch) {
            journal.finish(run.id, new Date().toISOString(), current);
            return { run: run.id, ...current, completion_status: 'complete', ...metrics() };
        }
        stop.signal.throwIfAborted();
        const execute = await openRefreshExecutor(pool, workDb, store, root, { ratingsOnly: run.request.mode === 'ratings' });
        stop.signal.throwIfAborted();
        const remainingMinutes = (deadline - performance.now()) / 60_000;
        if (remainingMinutes <= 0) return { run: run.id, outcome: 'paused', ...store.status(), ...metrics() };
        const report = await runBatch(store, execute, {
            minutes: remainingMinutes, signal: stop.signal, retryFailures: values.retry, metrics,
        });
        journal.finish(run.id, new Date().toISOString(), report);
        if (report.failed_items) process.exitCode = 1;
        return { run: run.id, ...report };
    } catch (error) {
        if (stop.signal.aborted && error === stop.signal.reason) return { run: run.id, outcome: 'paused' };
        journal.failPlanning(run.id, error);
        throw error;
    } finally {
        clearTimeout(timer);
        clearInterval(monitor);
        process.off('SIGINT', pause);
        process.off('SIGTERM', pause);
    }
}

async function main() {
    const [command] = positionals;
    if (positionals.length !== 1 || !['plan', 'run', 'status', 'items', 'stop', 'history'].includes(command)) {
        throw new Error('Choose plan, run, status, items, stop or history.');
    }
    const minutes = command === 'run' ? Number(values.minutes) : null;
    if (command === 'run' && (!values.confirmed || !values.locked || !Number.isFinite(minutes) || minutes <= 0 || minutes > 1440)) {
        throw new Error('Use npm run sync:tmdb:batch -- --confirmed --minutes=15 for an approved live sync.');
    }
    if (command === 'run') {
        pool = (await import('../../db.js')).default;
        await assertMaintenanceAccess(pool);
    }
    const journal = openJournal(command);
    const active = journal?.active();
    const previous = journal?.previous();
    if (command === 'stop') return { stop_requested: journal?.stop() ?? false };
    if (command === 'history') {
        const limit = integer(values.limit, 'limit', 1, 1000);
        if (!values.run) return journal?.history(limit).map(reportRun) ?? [];
        const store = openWork(integer(values.run, 'run ID', 1, Number.MAX_SAFE_INTEGER), true);
        if (!store) return [];
        return workDb.prepare('SELECT * FROM batch ORDER BY id DESC LIMIT ?').all(limit)
            .map(row => ({ ...row, report: JSON.parse(row.report) }));
    }
    if (command === 'status') {
        const latest = active ?? previous;
        return { checkpoint: journal?.checkpoint() ?? null, run: reportRun(latest),
            work: latest ? openWork(latest.id, true)?.status() ?? null : null };
    }
    if (command === 'items') {
        const limit = integer(values.limit, 'limit', 1, 10000);
        const store = active ? openWork(active.id, true) : null;
        const items = values.failed && store ? workDb.prepare(`
            SELECT series_id,key,kind,error FROM work WHERE error IS NOT NULL ORDER BY series_id,key LIMIT ?
        `).all(limit) : store?.pending(limit, true) ?? [];
        return items.map(({ series_id, key, kind, error }) => ({
            series_id, key, kind, error: JSON.parse(error),
        }));
    }
    pool ??= (await import('../../db.js')).default;
    if (command === 'run') return runSync(journal, minutes);
    if (active) return { dry_run: true, existing_run: reportRun(active) };
    const catalogue = await catalogueRows(pool);
    const now = Date.now();
    const request = manualRequest(values);
    const checkpoint = journal?.checkpoint();
    const window = changeWindow(now, changeBaseline(checkpoint));
    if (request.mode === 'changes' && window.gap) {
        return { dry_run: true, provider_calls: false, ...gapReport(catalogue, window, 'change_window_expired') };
    }
    if (values['fetch-changes'] && request.mode !== 'changes') throw new Error('Use --fetch-changes only with change tracking.');
    const queryFeed = values['fetch-changes'] && window.window !== null;
    let changed = new Set();
    if (queryFeed) {
        try {
            changed = await changedCatalogueIds(tmdbGet, window.window, new Set(catalogue.map(row => row.id)), { maxAttempts: 5 });
        } catch (error) {
            if (error.code !== 'CHANGE_FEED_LIMIT') throw error;
            return { dry_run: true, provider_calls: true, ...gapReport(catalogue, window, 'change_page_limit') };
        }
    }
    const { targets, estimated_detail_requests } = selectTargets(catalogue, changed, request, window);
    const scopeUnknown = request.mode === 'changes' && window.window !== null && !queryFeed;
    return { dry_run: true, provider_calls: Boolean(queryFeed), mode: request.mode, catalogue: catalogue.length,
        window, targets: scopeUnknown ? null : targets.length,
        estimated_detail_requests: scopeUnknown ? null : estimated_detail_requests,
        change_feed_days: request.mode === 'changes' && window.window
            ? 1 + (Date.parse(window.window.end) - Date.parse(window.window.start)) / 86_400_000 : 0,
        approve_large_required: scopeUnknown ? null : targets.length > smallRunLimit };
}

try {
    console.log(JSON.stringify(await main(), null, 2));
} catch (error) {
    console.error(`TMDB catalogue sync: ${error.code ?? error.message}`);
    process.exitCode = 1;
} finally {
    workDb?.close();
    journalDb?.close();
    await pool?.end();
}
