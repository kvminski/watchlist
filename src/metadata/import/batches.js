import { assertCatalogueOrigin } from '../catalogue-origin-policy.js';
import { performance } from 'node:perf_hooks';

const supportedWork = "NOT (kind = 'artwork' AND json_extract(input, '$.type') IS 'episode_still')";

export const DEFAULT_BATCH_MINUTES = 15;

function completionStatus({ total_series, completed_series, pending_items, failed_items }, active) {
    if (active) return 'running';
    if (!total_series) return 'unprepared';
    if (total_series === completed_series) return 'complete';
    if (pending_items > 0) return 'pending';
    return failed_items > 0 ? 'recovery_required' : 'incomplete';
}


export function openBatchStore(database, { publish = false, readOnly = false, excludedIds } = {}) {
    database.exec('PRAGMA busy_timeout = 5000');
    if (!readOnly) database.exec(`
        CREATE TABLE IF NOT EXISTS target (
            id INTEGER PRIMARY KEY,
            memberships TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS acquisition_priority (
            series_id INTEGER PRIMARY KEY REFERENCES target(id),
            priority INTEGER NOT NULL CHECK (priority IN (0, 1))
        );
        CREATE TABLE IF NOT EXISTS work (
            series_id INTEGER NOT NULL REFERENCES target(id),
            key TEXT NOT NULL,
            kind TEXT NOT NULL,
            input TEXT NOT NULL,
            result TEXT,
            error TEXT,
            PRIMARY KEY (series_id, key)
        );
        CREATE TABLE IF NOT EXISTS batch (
            id INTEGER PRIMARY KEY,
            started INTEGER NOT NULL,
            stop INTEGER NOT NULL DEFAULT 0,
            elapsed_seconds REAL,
            report TEXT
        );
        CREATE INDEX IF NOT EXISTS work_pending
            ON work (series_id, kind, key) WHERE result IS NULL AND error IS NULL;
        CREATE INDEX IF NOT EXISTS work_artwork_url
            ON work (json_extract(input, '$.url')) WHERE json_extract(result, '$.staging') = 1;
    `);
    database.exec('PRAGMA foreign_keys = ON');
    const insertTarget = database.prepare('INSERT OR IGNORE INTO target VALUES (?, ?)');
    const prioritize = database.prepare(`
        INSERT INTO acquisition_priority VALUES (?, ?)
        ON CONFLICT (series_id) DO UPDATE SET priority = min(acquisition_priority.priority, excluded.priority)
    `);
    const enqueue = database.prepare('INSERT OR IGNORE INTO work (series_id, key, kind, input) VALUES (?, ?, ?, ?)');
    const save = database.prepare('UPDATE work SET result = ?, error = NULL WHERE series_id = ? AND key = ? AND result IS NULL');
    const active = database.prepare('SELECT * FROM batch WHERE elapsed_seconds IS NULL ORDER BY id DESC LIMIT 1');

    function transaction(operation) {
        database.exec('BEGIN IMMEDIATE');
        try {
            const result = operation();
            database.exec('COMMIT');
            return result;
        } catch (error) {
            database.exec('ROLLBACK');
            throw error;
        }
    }

    return {
        seed(targets, { append = false, reserve = false, catalogueLimit = 4000 } = {}) {
            if (!Number.isSafeInteger(catalogueLimit) || catalogueLimit < 1) {
                throw new Error('Invalid acquisition catalogue limit.');
            }
            transaction(() => {
                if (!append && database.prepare('SELECT EXISTS(SELECT 1 FROM target) AS seeded').get().seeded) {
                    throw new Error('The staging manifest is already frozen.');
                }
                if (active.get()) throw new Error('Stop the active batch before changing the acquisition cohort.');
                let capacity = catalogueLimit - database.prepare('SELECT count(*) AS count FROM target').get().count;
                const contains = database.prepare('SELECT 1 FROM target WHERE id = ?');
                for (const { id, memberships, reserve: isReserve = reserve } of targets) {
                    assertCatalogueOrigin(id, null, { excludedIds });
                    if (capacity <= 0 && !contains.get(id)) continue;
                    if (insertTarget.run(id, JSON.stringify(memberships)).changes) {
                        enqueue.run(id, 'series', 'series', '{}');
                        capacity--;
                    }
                    prioritize.run(id, isReserve ? 1 : 0);
                }
            });
        },
        begin() {
            return transaction(() => {
                // The caller holds the OS lock, so any open row is from an interrupted batch.
                database.prepare('UPDATE batch SET elapsed_seconds = 0 WHERE elapsed_seconds IS NULL').run();
                return Number(database.prepare('INSERT INTO batch (started) VALUES (?)').run(Date.now()).lastInsertRowid);
            });
        },
        finish(id, seconds, report) {
            database.prepare('UPDATE batch SET elapsed_seconds = ?, report = ? WHERE id = ?').run(seconds, JSON.stringify(report), id);
        },
        requestStop() {
            return database.prepare('UPDATE batch SET stop = 1 WHERE id = ? AND elapsed_seconds IS NULL').run(active.get()?.id ?? 0).changes === 1;
        },
        shouldStop(id) {
            return Boolean(database.prepare('SELECT stop FROM batch WHERE id = ?').get(id)?.stop);
        },
        pending(limit = 100, includeFailures = false) {
            const rows = database.prepare(`
                SELECT work.series_id, key, kind, input, error FROM work
                LEFT JOIN acquisition_priority p ON p.series_id = work.series_id
                WHERE result IS NULL AND (? OR error IS NULL) AND ${supportedWork}
                ORDER BY coalesce(p.priority, 0), work.series_id, kind, key LIMIT ?
            `).all(Number(includeFailures), limit);
            return rows.map(row => ({ ...row, input: JSON.parse(row.input) }));
        },
        retryFailures() {
            database.prepare(`UPDATE work SET error = NULL WHERE result IS NULL AND error IS NOT NULL AND ${supportedWork}`).run();
        },
        complete(task, result, children) {
            transaction(() => {
                if (save.run(JSON.stringify(result), task.series_id, task.key).changes === 0) return;
                for (const child of children) {
                    if (child.kind === 'artwork' && child.input.type === 'episode_still') continue;
                    enqueue.run(task.series_id, child.key, child.kind, JSON.stringify(child.input));
                }
                if (publish && task.kind !== 'publish' && !database.prepare(
                    `SELECT 1 FROM work WHERE series_id = ? AND result IS NULL AND ${supportedWork} LIMIT 1`,
                ).get(task.series_id)) {
                    enqueue.run(task.series_id, 'publish', 'publish', JSON.stringify({ fetchedAt: new Date().toISOString() }));
                }
            });
        },
        publication(task) {
            const rows = database.prepare(`
                SELECT kind, input, result FROM work WHERE series_id = ? AND kind <> 'publish' AND ${supportedWork} ORDER BY key
            `).all(task.series_id).map(row => ({ ...row, input: JSON.parse(row.input), result: JSON.parse(row.result) }));
            return {
                series: rows.find(row => row.kind === 'series').result.series,
                seasons: rows.filter(row => row.kind === 'season').map(row => row.result),
                artwork: rows.filter(row => row.kind === 'artwork'),
                memberships: [],
                fetchedAt: task.input.fetchedAt,
            };
        },
        fail(task, error) {
            database.prepare('UPDATE work SET error = ? WHERE series_id = ? AND key = ? AND result IS NULL')
                .run(JSON.stringify({ code: typeof error.code === 'string' ? error.code : 'IMPORT_TASK_FAILED',
                    status: Number.isInteger(error.statusCode) ? error.statusCode : null }), task.series_id, task.key);
        },
        status() {
            const counts = database.prepare(`
                    SELECT (SELECT count(*) FROM target) AS total_series,
                    (SELECT count(*) FROM target t WHERE NOT EXISTS (
                        SELECT 1 FROM work w WHERE w.series_id = t.id AND w.result IS NULL AND ${supportedWork}
                    )) AS completed_series,
                    count(*) FILTER (WHERE result IS NOT NULL AND kind = 'season') AS completed_seasons,
                    COALESCE(sum(CASE WHEN kind = 'season' AND result IS NOT NULL
                        THEN json_array_length(result, '$.episodes') ELSE 0 END), 0) AS completed_episodes,
                    count(*) FILTER (WHERE json_extract(result, '$.artwork') = 'downloaded') AS downloaded_artwork,
                    count(*) FILTER (WHERE json_extract(result, '$.artwork') = 'reused') AS reused_artwork,
                    count(*) FILTER (WHERE result IS NULL AND error IS NULL) AS pending_items,
                    count(*) FILTER (WHERE error IS NOT NULL) AS failed_items
                    FROM work WHERE ${supportedWork}
                `).get();
            const { seconds, completed } = database.prepare(`
                SELECT coalesce(sum(elapsed_seconds), 0) AS seconds,
                       coalesce(sum(json_extract(report, '$.completed_this_batch')), 0) AS completed
                FROM batch WHERE elapsed_seconds > 0 AND report IS NOT NULL
            `).get();
            const remaining = counts.total_series - counts.completed_series;
            const activeBatch = active.get()?.id ?? null;
            return {
                ...counts,
                remaining_series: remaining,
                recorded_active_seconds: seconds,
                estimated_remaining_seconds_from_history: remaining === 0 ? 0
                    : completed > 0 && counts.pending_items > 0 ? Math.ceil(seconds * remaining / completed) : null,
                percent_complete: counts.total_series ? 100 * counts.completed_series / counts.total_series : 0,
                active_batch: activeBatch,
                completion_status: completionStatus(counts, activeBatch !== null),
                last_batch: JSON.parse(database.prepare('SELECT report FROM batch WHERE report IS NOT NULL ORDER BY id DESC LIMIT 1').get()?.report ?? 'null'),
            };
        },
    };
}

export async function runBatch(store, execute, {
    minutes = DEFAULT_BATCH_MINUTES,
    concurrency = 6,
    now = performance.now.bind(performance),
    signal,
    metrics = () => ({}),
    retryFailures = false,
} = {}) {
    if (!Number.isFinite(minutes) || minutes <= 0 || minutes > 1440 ||
        !Number.isInteger(concurrency) || concurrency < 1 || concurrency > 10) {
        throw new RangeError('Invalid batch duration or concurrency.');
    }
    const before = store.status();
    if (!before.total_series) throw new Error('Prepare a validated staging manifest before running a batch.');
    if (retryFailures) store.retryFailures();
    const id = store.begin();
    const start = now();
    const admission = new AbortController();
    const pause = () => admission.abort(new Error('Batch admission closed.'));
    const timer = setTimeout(pause, minutes * 60_000);
    const stopMonitor = setInterval(() => { if (store.shouldStop(id)) pause(); }, 250);
    signal?.addEventListener('abort', pause, { once: true });
    let outcome = 'drained';
    let report;
    try {
        if (signal?.aborted) pause();
        while (!admission.signal.aborted) {
            if (now() - start >= minutes * 60_000 || store.shouldStop(id)) {
                pause();
                break;
            }
            const tasks = store.pending(concurrency);
            if (!tasks.length) break;
            const settled = await Promise.allSettled(tasks.map(async task => {
                try {
                    const { result, children = [] } = await execute(task, admission.signal);
                    store.complete(task, result, children);
                } catch (error) {
                    if (admission.signal.aborted && error === admission.signal.reason) return;
                    store.fail(task, error);
                    if (error.code === 'TMDB_QUEUE_STOPPED' || error.statusCode === 401 || error.statusCode === 403) {
                        pause();
                        outcome = 'provider-stopped';
                    }
                }
            }));
            const failed = settled.find(item => item.status === 'rejected');
            if (failed) throw failed.reason;
        }
        if (admission.signal.aborted && outcome === 'drained') outcome = 'paused';
    } catch (error) {
        outcome = 'failed';
        throw error;
    } finally {
        clearTimeout(timer);
        clearInterval(stopMonitor);
        signal?.removeEventListener('abort', pause);
        const seconds = (now() - start) / 1000;
        const { last_batch: previous, ...status } = store.status();
        const completed = status.completed_series - before.completed_series;
        const remaining = status.total_series - status.completed_series;
        const recordedSeconds = status.recorded_active_seconds + seconds;
        report = {
            ...status, active_batch: null, completion_status: completionStatus(status, false),
            recorded_active_seconds: recordedSeconds,
            estimated_remaining_seconds_from_history: remaining === 0 ? 0
                : status.pending_items > 0 && status.completed_series > 0
                    ? Math.ceil(recordedSeconds * remaining / status.completed_series) : null, batch: id, outcome, seconds, completed_this_batch: completed,
            eta_seconds: !remaining ? 0 : !status.pending_items ? null
                : completed ? Math.ceil(seconds * remaining / completed) : previous?.eta_seconds ?? null,
        };
        try {
            Object.assign(report, await metrics());
        } finally {
            store.finish(id, seconds, report);
        }
    }
    return report;
}
