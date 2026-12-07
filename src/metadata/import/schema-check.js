import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import pool from '../../db.js';
import { DatabaseSync } from 'node:sqlite';
import { openBatchStore, runBatch } from './batches.js';
import { productionExecutor } from './production.js';
import { publishSeries } from './catalogue-writer.js';

const mode = process.argv[2];
if (!['--validate', '--apply', '--verify'].includes(mode) || process.argv.length !== 3) {
    throw new Error('Choose --validate, --apply or --verify for the applied schema.');
}

const sql = await readFile(new URL('../../../sql/012_add_tmdb_catalogue.sql', import.meta.url), 'utf8');
const client = await pool.connect();

async function reject(statement, code) {
    await client.query('SAVEPOINT expected_failure');
    try {
        await assert.rejects(client.query(statement), { code });
    } finally {
        await client.query('ROLLBACK TO SAVEPOINT expected_failure');
        await client.query('RELEASE SAVEPOINT expected_failure');
    }
}

try {
    await client.query('BEGIN');
    await client.query("SET LOCAL lock_timeout = '5s'");
    await client.query("SET LOCAL statement_timeout = '30s'");
    const legacy = () => client.query(`
        SELECT to_regclass('public.titles')::oid AS titles,
               to_regclass('public.episodes')::oid AS episodes,
               to_regclass('public.title_rankings')::oid AS rankings
    `);
    const before = (await legacy()).rows[0];
    assert.ok(Object.values(before).every(Boolean), 'Expected existing IMDb tables and ranking view');
    if (mode !== '--verify') await client.query(sql);
    await client.query('SAVEPOINT schema_fixture');
    await client.query(`
        INSERT INTO tmdb_catalogue.series VALUES (1, 'Test series', '2020-01-01', 8, 100, '{}', now());
        INSERT INTO tmdb_catalogue.seasons VALUES (2, 1, 0, '2020-01-01', 8, NULL, '{}', now());
        INSERT INTO tmdb_catalogue.episodes VALUES (3, 2, 1, '2020-01-01', 7, 5, '{}', now());
        INSERT INTO tmdb_catalogue.artwork_files VALUES
            (repeat('a',64), 'existing', 'tmdb/aa/' || repeat('a',64) || '.jpg', 'image/jpeg', 10, 1, 1, now());
        INSERT INTO tmdb_catalogue.artwork_links (series_id, kind, variant, source_path, content_hash, state)
            VALUES (1, 'poster', 'w342', '/test.jpg', repeat('a',64), 'verified');
        INSERT INTO tmdb_catalogue.ranking_snapshots (id, policy_version) VALUES (repeat('b',64), 'test');
        INSERT INTO tmdb_catalogue.ranking_entries VALUES (repeat('b',64), 'allTimeBest', 1, 1);
    `);
    await reject("INSERT INTO tmdb_catalogue.seasons VALUES (4, 99, 1, NULL, NULL, NULL, '{}', now())", '23503');
    await reject("INSERT INTO tmdb_catalogue.seasons VALUES (4, 1, 0, NULL, NULL, NULL, '{}', now())", '23505');
    await reject("INSERT INTO tmdb_catalogue.episodes VALUES (4, 2, 2, NULL, 11, 5, '{}', now())", '23514');
    await reject("INSERT INTO tmdb_catalogue.artwork_links (series_id, season_id, kind, variant, source_path, state) VALUES (1, 2, 'poster', 'w342', '/test.jpg', 'unavailable')", '23514');
    await reject("INSERT INTO tmdb_catalogue.artwork_links (series_id, kind, variant, source_path, state) VALUES (1, 'poster', 'w342', '/test.jpg', 'verified')", '23514');
    await reject("INSERT INTO tmdb_catalogue.ranking_entries VALUES (repeat('b',64), 'reserve', 2, 1)", '23514');
    const payload = {
        series: { providerId: 2147483601, name: 'Writer fixture', averageRating: 8, numVotes: 20 },
        seasons: [{
            season: { providerId: 2147483602, seriesProviderId: 2147483601, seasonNumber: 0 },
            episodes: [{
                providerId: 2147483603, seriesProviderId: 2147483601, seasonProviderId: 2147483602,
                seasonNumber: 0, episodeNumber: 1, averageRating: 7.5, numVotes: 4,
            }],
        }],
        artwork: [{
            input: { type: 'series_poster', ownerId: 2147483601, variant: 'w342', path: '/writer.jpg' },
            result: {
                artwork: 'reused', content_hash: 'a'.repeat(64), storage_path: `tmdb/aa/${'a'.repeat(64)}.jpg`,
                mime_type: 'image/jpeg', size_bytes: 10, width: 1, height: 1,
            },
        }],
        memberships: [{ ranking: 'allTimeBest', rank: 1 }],
        snapshot: { id: 'c'.repeat(64), policyVersion: 'writer-test' },
        fetchedAt: '2026-12-05T00:00:00Z',
    };
    await publishSeries(client, payload);
    await publishSeries(client, payload);
    const persisted = await client.query(`
        SELECT e.vote_average::text AS rating, a.state, r.rank
        FROM tmdb_catalogue.episodes e
        JOIN tmdb_catalogue.seasons s ON s.id = e.season_id
        JOIN tmdb_catalogue.artwork_links a ON a.series_id = s.series_id
        JOIN tmdb_catalogue.ranking_entries r ON r.series_id = s.series_id
        WHERE e.id = 2147483603
    `);
    assert.deepEqual(persisted.rows, [{ rating: '7.500', state: 'verified', rank: 1 }]);
    const rehearsal = new DatabaseSync(':memory:');
    try {
        const store = openBatchStore(rehearsal, { publish: true });
        store.seed([{ id: 2147483611, memberships: [] }]);
        const stages = [];
        const acquire = async task => {
            stages.push(task.kind);
            if (task.kind === 'series') {
                return {
                    result: { series: { providerId: 2147483611, name: 'Timed fixture', numVotes: 0 } },
                    children: [{ kind: 'season', key: 'season:0', input: { number: 0 } }],
                };
            }
            return { result: { season: { providerId: 2147483612, seriesProviderId: 2147483611, seasonNumber: 0 }, episodes: [] } };
        };
        let clock = 0;
        const timed = productionExecutor(async task => {
            const result = await acquire(task);
            clock += 61_000;
            return result;
        }, store, { transact: operation => operation(client) });
        assert.equal((await runBatch(store, timed, { minutes: 1, now: () => clock })).completed_series, 0);
        const resume = productionExecutor(acquire, store, { transact: operation => operation(client) });
        assert.equal((await runBatch(store, resume)).completed_series, 1);
        assert.deepEqual(stages, ['series', 'season']);
        assert.equal((await client.query('SELECT 1 FROM tmdb_catalogue.seasons WHERE series_id = 2147483611')).rowCount, 1);
    } finally {
        rehearsal.close();
    }
    assert.deepEqual((await legacy()).rows[0], before);

    await client.query('ROLLBACK TO SAVEPOINT schema_fixture');
    await client.query(mode === '--apply' ? 'COMMIT' : 'ROLLBACK');
    console.log(JSON.stringify({ validated: true, applied: mode === '--apply', fixtureRowsRetained: 0 }));
} catch (error) {
    await client.query('ROLLBACK');
    console.error(`TMDB schema verification failed (${error.code ?? 'VALIDATION_ERROR'}).`);
    process.exitCode = 1;
} finally {
    client.release();
    await pool.end();
}
