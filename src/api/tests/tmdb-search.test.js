import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import express from 'express';

import createTmdbRouter from '../routes/tmdb.js';
import { searchSql, searchTmdbCatalogue } from '../queries/tmdb-search.js';

test('local search endpoint validates bounds before touching PostgreSQL and binds literal queries', async t => {
    const calls = [];
    const client = {
        async query(...args) {
            calls.push(args);
            return { rows: [{ total: 0, items: [] }] };
        },
        release() {},
    };
    const app = express();
    app.use('/api/tmdb', createTmdbRouter({ client: { connect: async () => client } }));
    app.use((error, _req, res, _next) => res.status(error.statusCode ?? error.status ?? 500).json({ code: error.code }));
    const server = app.listen(0, '127.0.0.1');
    t.after(() => server.close());
    await once(server, 'listening');
    const endpoint = `http://127.0.0.1:${server.address().port}/api/tmdb/search`;
    for (const suffix of ['', '?q=+++']) {
        const response = await fetch(endpoint + suffix);
        assert.equal(response.status, 200);
        assert.deepEqual(await response.json(), { items: [], total: 0, page: 1, limit: 20 });
    }
    for (const invalid of ['q=a', 'q=%%25_', 'q=%00ab', 'q=ab&q=cd', 'q=ab&page=201', 'q=ab&page=0',
        'q=ab&page=1.5', 'q=ab&limit=21', 'q=ab&limit=-1', 'q=' + 'a'.repeat(101)]) {
        const response = await fetch(endpoint + '?' + invalid);
        assert.equal(response.status, 400, invalid);
    }
    assert.equal(calls.length, 0);
    const query = "TV%_ ' OR 1=1 --";
    const response = await fetch(endpoint + '?' + new URLSearchParams({ q: query, limit: 6, page: 2 }));
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { total: 0, items: [], page: 2, limit: 6 });
    assert.equal(calls[0][0], 'BEGIN READ ONLY');
    assert.match(calls[1][0], /750ms/);
    assert.equal(calls[2][0], searchSql);
    assert.deepEqual(calls[2][1].slice(0, 3), [query, 6, 6]);
    assert(!searchSql.includes(query));
    assert.equal(calls[3][0], 'COMMIT');
});

test('failed search rolls back and discards a broken connection', async () => {
    const commands = [];
    const failure = new Error('search timed out');
    await assert.rejects(searchTmdbCatalogue({ connect: async () => ({
        async query(sql) {
            commands.push(sql);
            if (sql === searchSql || sql === 'ROLLBACK') throw failure;
        },
        release(discard) { assert.equal(discard, true); },
    }) }, 'Narcos', 1, 6), failure);
    assert.equal(commands.at(-1), 'ROLLBACK');
});
