import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as sleep } from 'node:timers/promises';

import { parseRetryAfter } from '../synchronization/retry.js';

const LEASE_DURATION_MS = 60_000;
const STABLE_WINDOW_MS = 60_000;

const limits = {
    api: { rate: 10, maximum: 20, concurrency: 10, stopOnAuthorization: true },
    artwork: { rate: 10, maximum: 10, concurrency: 6, stopOnAuthorization: false },
};

export function createCoordinator(database, {
    now = Date.now,
    wait = sleep,
    random = Math.random,
} = {}) {
    database.exec(`
        PRAGMA busy_timeout = 5000;
        CREATE TABLE IF NOT EXISTS queue (
            name TEXT PRIMARY KEY, rate REAL NOT NULL, next_start INTEGER NOT NULL,
            cooldown INTEGER NOT NULL, recover_after INTEGER NOT NULL,
            failures INTEGER NOT NULL, stopped INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS lease (
            id TEXT PRIMARY KEY, queue TEXT NOT NULL, expires INTEGER NOT NULL
        );
    `);
    const initialize = database.prepare('INSERT OR IGNORE INTO queue VALUES (?, ?, 0, 0, 0, 0, 0)');
    const read = database.prepare('SELECT * FROM queue WHERE name = ?');
    const expired = database.prepare('DELETE FROM lease WHERE queue = ? AND expires <= ?');
    const count = database.prepare('SELECT count(*) AS active FROM lease WHERE queue = ?');
    const lease = database.prepare('INSERT INTO lease VALUES (?, ?, ?)');
    const release = database.prepare('DELETE FROM lease WHERE id = ?');
    const start = database.prepare('UPDATE queue SET next_start = ?, rate = ?, recover_after = ? WHERE name = ?');
    const finish = database.prepare(`
        UPDATE queue SET rate = ?, cooldown = ?, recover_after = ?, failures = ?, stopped = ?
        WHERE name = ?
    `);
    const statistics = new Map();
    const activeCount = database.prepare('SELECT count(*) AS active FROM lease WHERE queue = ? AND expires > ?');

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

    async function request(name, operation, { rate = limits[name]?.rate, signal, admissionSignal, maxAttempts = 1 } = {}) {
        const limit = Object.hasOwn(limits, name) ? limits[name] : null;
        if (!limit || !Number.isInteger(rate) || rate < 1 || rate > limit.maximum ||
            !Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 5) {
            throw new RangeError('Invalid TMDB request queue configuration');
        }

        const stats = statistics.get(name) ?? {
            started: 0, completed: 0, failures: 0, retries: 0, rateLimited: 0, latencyMs: 0, bytes: 0,
        };
        statistics.set(name, stats);

        const waitingSignal = signal && admissionSignal ? AbortSignal.any([signal, admissionSignal]) : signal ?? admissionSignal;
        for (let attempt = 0; attempt < maxAttempts; attempt++) {
            const id = randomUUID();
            for (;;) {
                waitingSignal?.throwIfAborted();
                const delay = transaction(() => {
                    const time = now();
                    initialize.run(name, limit.maximum);
                    const queue = read.get(name);
                    if (queue.stopped) {
                        throw Object.assign(new Error('TMDB queue stopped after repeated service or authorization failures.'), {
                            code: 'TMDB_QUEUE_STOPPED',
                        });
                    }

                    const next = Math.max(queue.cooldown, queue.next_start);
                    if (next > time) return Math.min(next - time, 1000);

                    expired.run(name, time);
                    if (count.get(name).active >= limit.concurrency) return 50;

                    const recovering = queue.rate < limit.maximum && time >= queue.recover_after;
                    const adaptiveRate = recovering ? Math.min(limit.maximum, queue.rate + 1) : queue.rate;
                    start.run(time + Math.ceil(1000 / Math.min(rate, adaptiveRate)), adaptiveRate,
                        recovering ? time + STABLE_WINDOW_MS : queue.recover_after, name);
                    lease.run(id, name, time + LEASE_DURATION_MS);
                    return 0;
                });
                if (!delay) break;
                try {
                    await wait(delay, undefined, { signal: waitingSignal });
                } catch (error) {
                    waitingSignal?.throwIfAborted();
                    throw error;
                }
            }

            stats.started++;
            if (attempt) stats.retries++;
            const startedAt = performance.now();
            let failure;
            try {
                const result = await operation(signal);
                stats.bytes += name === 'artwork'
                    ? result?.sizeBytes ?? 0
                    : Buffer.byteLength(JSON.stringify(result) ?? '');
                return result;
            } catch (error) {
                failure = error;
                stats.bytes += error.receivedBytes ?? 0;
                if (signal?.aborted || attempt + 1 === maxAttempts ||
                    !(error.retryable || error.statusCode === 429 || error.statusCode >= 500 ||
                        error.code === 'TIMEOUT' || error.code === 'NETWORK_ERROR')) throw error;
            } finally {
                stats.completed++;
                stats.latencyMs += performance.now() - startedAt;
                if (failure) stats.failures++;
                if (failure?.statusCode === 429) stats.rateLimited++;
                transaction(() => {
                    release.run(id);
                    const time = now();
                    const queue = read.get(name);
                    const limited = failure?.statusCode === 429;
                    const transient = !signal?.aborted && (failure?.retryable ||
                        failure?.statusCode >= 500 || failure?.code === 'TIMEOUT' || failure?.code === 'NETWORK_ERROR');
                    const authorization = limit.stopOnAuthorization &&
                        (failure?.statusCode === 401 || failure?.statusCode === 403);
                    const failures = transient && !limited ? queue.failures + 1 : failure ? queue.failures : 0;
                    const backoff = Math.min(60_000, 2000 * 2 ** attempt * (1 + random()));
                    const cooldown = limited || transient
                        ? Math.max(queue.cooldown, time + backoff, time + (parseRetryAfter(failure.retryAfter, time) ?? 0))
                        : queue.cooldown;
                    const adaptiveRate = limited ? Math.max(1, Math.min(rate, queue.rate) / 2) : queue.rate;
                    finish.run(adaptiveRate, cooldown, limited || transient ? cooldown + STABLE_WINDOW_MS : queue.recover_after,
                        failures, Number(Boolean(queue.stopped || authorization || failures >= 8)), name);
                });
            }
        }
    }

    function getStatistics(name) {
        const queue = read.get(name);
        return {
            ...statistics.get(name),
            active: activeCount.get(name, now()).active,
            adaptiveCeiling: queue?.rate ?? limits[name].maximum,
            cooldownUntil: queue?.cooldown ?? 0,
        };
    }

    function resumeStoppedQueue(name) {
        if (!Object.hasOwn(limits, name)) throw new RangeError('Invalid TMDB request queue');
        return transaction(() => {
            const time = now();
            const queue = read.get(name);
            if (!queue?.stopped) return false;
            if (activeCount.get(name, time).active) throw new Error('Wait for in-flight requests to finish.');
            finish.run(Math.min(queue.rate, limits[name].rate), queue.cooldown, Math.max(time, queue.cooldown) + STABLE_WINDOW_MS,
                0, 0, name);
            return true;
        });
    }

    return { request, getStatistics, resumeStoppedQueue };
}

let shared;

export function getSharedCoordinator() {
    if (!shared) {
        const directory = new URL('../../../data/tmdb-runtime/', import.meta.url);
        mkdirSync(directory, { recursive: true, mode: 0o700 });
        shared = createCoordinator(new DatabaseSync(new URL('queues.sqlite', directory)));
    }
    return shared;
}
