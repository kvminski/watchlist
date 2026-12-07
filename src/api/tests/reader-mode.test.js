import assert from 'node:assert/strict';
import { once } from 'node:events';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import pool from '../../db.js';

async function start(t, options) {
    const { createApp } = await import('../app.js');
    const app = createApp(options);
    const server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => new Promise(resolve => server.close(resolve)));
    return `http://127.0.0.1:${server.address().port}`;
}

test('TMDB startup and routing do not load or fall back to legacy readers or provider clients', async t => {
    const forbidden = /\/(?:ranking|importers|metadata\/(?:import|catalogue-sync|providers))\/|\/api\/(?:routes\/(?:rankings|series|artwork)|queries\/(?:series|seasons|ranking-metadata))\.js$/;
    const hooks = registerHooks({
        resolve(specifier, context, next) {
            const result = next(specifier, context);
            assert(!forbidden.test(result.url), `Unexpected runtime dependency ${result.url}`);
            return result;
        },
    });
    t.after(() => hooks.deregister());
    const localFetch = globalThis.fetch;
    const providerFetch = t.mock.method(globalThis, 'fetch', () => assert.fail('Unexpected provider request'));
    const query = t.mock.method(pool, 'query', async sql => {
        assert.match(sql, /FROM tmdb_catalogue\./);
        return { rows: [] };
    });
    const origin = await start(t, { reader: 'legacy' });
    assert.equal(query.mock.callCount(), 0, 'Startup must not query the database.');
    for (const path of ['/api/rankings', '/api/rankings/allTimeBest', '/api/series/tt2707408',
        '/api/series/tt2707408/seasons', '/artwork/tmdb/aa/' + 'a'.repeat(64) + '.jpg']) {
        const response = await localFetch(origin + path);
        assert.equal(response.status, 404, path);
        await response.arrayBuffer();
    }
    assert.equal(query.mock.callCount(), 0, 'Legacy requests must not reach SQL.');
    const health = await localFetch(origin + '/api/health');
    assert.equal(health.status, 200);
    assert.deepEqual(await health.json(), { status: 'ok', service: 'watchlist-api' });
    const response = await localFetch(origin + '/api/tmdb/series/999999');
    assert.equal(response.status, 404);
    assert.equal((await response.json()).error.code, 'SERIES_NOT_FOUND');
    assert(query.mock.callCount() > 0, 'Canonical lookup should reach the catalogue.');
    assert.equal(providerFetch.mock.callCount(), 0);
});

test('canonical artwork rejects references to the retired artwork directory', async t => {
    const hash = 'a'.repeat(64);
    const query = t.mock.method(pool, 'query', async (sql, params) => {
        assert.match(sql, /FROM tmdb_catalogue\.artwork_files/);
        assert.deepEqual(params, [hash]);
        return { rows: [{ storage_root: 'existing', storage_path: `tmdb/aa/${hash}.webp`, mime_type: 'image/webp' }] };
    });
    const origin = await start(t);
    const response = await fetch(origin + '/api/tmdb/artwork/' + hash);
    assert.equal(response.status, 404);
    assert.equal((await response.json()).error.code, 'ARTWORK_NOT_FOUND');
    assert.equal(query.mock.callCount(), 1);
});
