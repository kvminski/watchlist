import assert from 'node:assert/strict';
import test from 'node:test';
import pg from 'pg';
import { searchSql } from '../queries/tmdb-search.js';

const socket = process.env.WATCHLIST_SEARCH_FIXTURE_SOCKET;

test('PostgreSQL search preserves relevance, Unicode, punctuation and catalogue visibility', { skip: !socket }, async () => {
    const client = new pg.Client({ host: socket, port: Number(process.env.WATCHLIST_SEARCH_FIXTURE_PORT),
        database: 'postgres' });
    await client.connect();
    try {
        await client.query(`
            CREATE TEMP TABLE series (id int, name text, first_air_date date, vote_average numeric,
                vote_count int, metadata jsonb);
            CREATE TEMP TABLE artwork_files (content_hash text, width int, height int);
            CREATE TEMP TABLE artwork_links (id bigint, series_id int, kind text, state text, variant text, content_hash text);
            INSERT INTO series VALUES
              (1, 'Łódź', '2020-01-01', 8, 10, '{}'),
              (2, 'The City', '2023-01-01', 0, 0, '{"originalName":"Łódź"}'),
              (3, 'Łódź Stories', '2020-01-01', 8, 10, '{}'),
              (4, 'Tales of Łódź', '2020-01-01', 8, 10, '{}'),
              (5, 'Łódź', '2024-01-01', 8, 10, '{}'),
              (6, 'Łódź Excluded', NULL, NULL, 0, '{"originCountries":["TR"]}'),
              (7, 'Łódź Removed', NULL, NULL, 0, '{}'),
              (8, '100%_Real?', NULL, NULL, 0, '{"originalName":"나의 드라마"}'),
              (9, '100 Percent Real', NULL, NULL, 0, '{"originalName":"Борщ"}'),
              (10, 'Łódź Excluded', NULL, NULL, 0, '{"originCountries":["IN"]}');
            INSERT INTO artwork_files VALUES ('poster-key', 342, 513);
            INSERT INTO artwork_links VALUES (1,1,'poster','verified','w342','poster-key');
        `);
        const lookup = async (q, limit = 20, offset = 0) => {
            const { rows } = await client.query(searchSql.replaceAll('tmdb_catalogue.', 'pg_temp.'), [q, limit, offset, [7]]);
            return rows[0];
        };
        const results = await lookup('LoDz');
        assert.equal(results.total, 5);
        assert.deepEqual(results.items.map(row => row.tmdb_id), [1, 5, 2, 3, 4]);
        assert.deepEqual(results.items.map(row => row.startYear), [2020, 2024, 2023, 2020, 2020]);
        assert.equal(results.items[0].poster.url, '/api/tmdb/artwork/poster-key');
        assert.equal(results.items[2].poster, null);
        assert.equal(results.items[2].rating, null);
        assert.deepEqual((await lookup('ódź', 2, 2)).items.map(row => row.tmdb_id), [3, 4]);
        assert.deepEqual((await lookup('100%_')).items.map(row => row.tmdb_id), [8]);
        assert.deepEqual((await lookup('Real?')).items.map(row => row.tmdb_id), [8]);
        assert.deepEqual((await lookup('나의')).items.map(row => row.tmdb_id), [8]);
        assert.deepEqual((await lookup('борщ')).items.map(row => row.tmdb_id), [9]);
        assert.deepEqual(await lookup("abc' OR 1=1 --"), { total: 0, items: [] });
        assert.deepEqual(await lookup('Łódź', 6, 20), { total: 5, items: [] });
    } finally {
        await client.end();
    }
});
