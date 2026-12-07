import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import pool from '../../db.js';
import { openRefreshExecutor } from '../catalogue-sync/catalogue.js';
import { openBatchStore, runBatch } from '../import/batches.js';
import { publishSeries } from '../import/catalogue-writer.js';

assert.equal(process.env.POSTGRES_DB, 'watchlist_sync_test', 'Use the isolated synchronization test database.');
const migration = await readFile(new URL('../../../sql/012_add_tmdb_catalogue.sql', import.meta.url), 'utf8');
const client = await pool.connect();
const seriesId = 2147483500;
const hash = char => char.repeat(64);
const artwork = (path, char) => ({
    input: { type: 'series_poster', ownerId: seriesId, variant: 'w342', path },
    result: char ? { artwork: 'downloaded', staging: true, content_hash: hash(char),
        storage_path: `tmdb/${char.repeat(2)}/${hash(char)}.jpg`, mime_type: 'image/jpeg', size_bytes: 20, width: 10, height: 15 }
        : { artwork: 'unavailable' },
});
const episode = (id, seasonProviderId, seasonNumber, episodeNumber, averageRating, numVotes) => ({
    providerId: id, seriesProviderId: seriesId, seasonProviderId, seasonNumber, episodeNumber, averageRating, numVotes,
});
const season = (id, seasonNumber, episodes, averageRating, numVotes) => ({
    season: { providerId: id, seriesProviderId: seriesId, seasonNumber, averageRating, numVotes }, episodes,
});
try {
    await client.query('BEGIN');
    const { rows: [{ catalogue }] } = await client.query("SELECT to_regnamespace('tmdb_catalogue') AS catalogue");
    if (catalogue === null) await client.query(migration);
    const first = {
        series: { providerId: seriesId, name: 'Before', averageRating: 7, numVotes: 10 },
        seasons: [season(2147483501, 1, [episode(2147483502, 2147483501, 1, 1, 7, 5)], 7, null)],
        artwork: [artwork('/old.jpg', 'a')], fetchedAt: '2026-12-01T00:00:00Z',
        memberships: [{ ranking: 'allTimeBest', rank: 1 }],
        snapshot: { id: hash('e'), policyVersion: 'sync-fixture' },
    };
    await publishSeries(client, first);
    const next = {
        ...first,
        series: { ...first.series, name: 'After', firstAirDate: '2025-01-01', status: 'Returning Series', averageRating: 8, numVotes: 11 },
        seasons: [
            season(2147483501, 1, [
                episode(2147483502, 2147483501, 1, 1, 9, 12),
                episode(2147483503, 2147483501, 1, 2, null, 0),
            ], 8, null),
            season(2147483504, 2, [], null, null),
        ],
        fetchedAt: '2026-12-02T00:00:00Z', artwork: [artwork('/new.jpg')], memberships: [],
    };
    await publishSeries(client, next, { refresh: true });
    const currentArt = async () => (await client.query(
        'SELECT source_path,state FROM tmdb_catalogue.artwork_links WHERE series_id=$1', [seriesId],
    )).rows;
    assert.deepEqual(await currentArt(), [{ source_path: '/old.jpg', state: 'verified' }]);
    const replacement = { ...next, artwork: [artwork('/new.jpg', 'b')] };
    await publishSeries(client, replacement, { refresh: true });
    await publishSeries(client, replacement, { refresh: true });
    assert.deepEqual(await currentArt(), [{ source_path: '/new.jpg', state: 'verified' }]);
    const { rows: [state] } = await client.query(`
        SELECT name,first_air_date::text AS first_air_date,metadata->>'status' AS status,vote_average::text AS rating,vote_count,
          (SELECT count(*)::int FROM tmdb_catalogue.seasons WHERE series_id=s.id) AS seasons,
          (SELECT count(*)::int FROM tmdb_catalogue.episodes WHERE season_id=2147483501) AS episodes,
          (SELECT vote_average::text FROM tmdb_catalogue.seasons WHERE id=2147483501) AS season_rating,
          (SELECT vote_count FROM tmdb_catalogue.seasons WHERE id=2147483501) AS season_votes,
          (SELECT vote_count FROM tmdb_catalogue.episodes WHERE id=2147483502) AS episode_votes,
          (SELECT vote_average FROM tmdb_catalogue.episodes WHERE id=2147483503) AS unrated,
          (SELECT count(*)::int FROM tmdb_catalogue.artwork_files WHERE content_hash IN ($2,$3)) AS files,
          (SELECT rank FROM tmdb_catalogue.ranking_entries WHERE snapshot_id=$4) AS original_rank
        FROM tmdb_catalogue.series s WHERE id=$1
    `, [seriesId, hash('a'), hash('b'), hash('e')]);
    assert.deepEqual(state, {
        name: 'After', first_air_date: '2025-01-01', status: 'Returning Series', rating: '8.000', vote_count: 11,
        seasons: 2, episodes: 2, season_rating: '8.000', season_votes: null, episode_votes: 12, unrated: null, files: 2, original_rank: 1,
    });
    await assert.rejects(publishSeries(client, first, { refresh: true }), /without ranking writes/);
    await assert.rejects(publishSeries(client, { ...next, series: { ...next.series, providerId: seriesId - 1 } }, { refresh: true }),
        /existing series/);
    const ledger = new DatabaseSync(':memory:');
    try {
        const store = openBatchStore(ledger, { publish: true });
        store.seed([{ id: seriesId, memberships: [] }]);
        const execute = await openRefreshExecutor(client, ledger, store, '/unused-test-storage', {
            metadata: {
                getSeriesDetails: async () => ({ series: { ...next.series, posterPath: '/new.jpg', numVotes: 12 },
                    seasons: next.seasons.map(row => row.season) }),
                getSeasonDetails: async (_id, number) => next.seasons[number - 1],
            },
            download: () => assert.fail('refresh must reuse verified artwork'),
            verify: async reference => {
                assert.equal(reference.content_hash, hash('b'));
                return { needsDownload: false };
            },
            transact: operation => operation(client),
        });
        const batch = await runBatch(store, execute);
        assert.equal(batch.completed_series, 1);
        assert.equal(batch.reused_artwork, 1);
        assert.equal((await client.query('SELECT vote_count FROM tmdb_catalogue.series WHERE id=$1', [seriesId])).rows[0].vote_count, 12);
        const replay = await runBatch(store, () => assert.fail('completed work must not be fetched or republished'));
        assert.equal(replay.completed_this_batch, 0);
    } finally {
        ledger.close();
    }
    const ratingsLedger = new DatabaseSync(':memory:');
    try {
        const store = openBatchStore(ratingsLedger, { publish: true });
        store.seed([{ id: seriesId, memberships: [] }]);
        const before = (await client.query('SELECT name,fetched_at FROM tmdb_catalogue.series WHERE id=$1', [seriesId])).rows[0];
        const execute = await openRefreshExecutor(client, ratingsLedger, store, '/unused-test-storage', {
            ratingsOnly: true,
            metadata: {
                getSeriesDetails: async () => ({ series: { ...next.series, name: 'Ignored', posterPath: '/ignored.jpg', numVotes: 42 },
                    seasons: next.seasons.map(row => row.season) }),
                getSeasonDetails: async (_id, number) => next.seasons[number - 1],
            },
            transact: operation => operation(client),
        });
        const report = await runBatch(store, execute);
        assert.equal(report.completed_series, 1);
        assert.equal(report.downloaded_artwork, 0);
        assert.equal(report.reused_artwork, 0);
        assert.deepEqual((await client.query('SELECT name,fetched_at,vote_count FROM tmdb_catalogue.series WHERE id=$1',
            [seriesId])).rows[0], { ...before, vote_count: 42 });
        assert.deepEqual(await currentArt(), [{ source_path: '/new.jpg', state: 'verified' }]);
    } finally {
        ratingsLedger.close();
    }
    console.log('TMDB refresh PostgreSQL checks passed. The fixture was rolled back.');
} finally {
    await client.query('ROLLBACK');
    client.release();
    await pool.end();
}
