import assert from 'node:assert/strict';
import { once } from 'node:events';
import { request } from 'node:http';
import { test } from 'node:test';
import { createApp } from '../app.js';
import { errorHandler } from '../middleware/error-handler.js';
import { securityHeaders } from '../../security-settings.js';

async function listen(t, security) {
    const server = createApp({ security }).listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => new Promise(resolve => server.close(resolve)));
    return `http://127.0.0.1:${server.address().port}`;
}

test('protects API success and error responses and rejects cross-origin requests', async t => {
    const base = await listen(t);
    const response = await fetch(base + '/api/health');
    for (const [name, value] of Object.entries(securityHeaders)) assert.equal(response.headers.get(name), value);
    assert.equal(response.headers.get('x-powered-by'), null);

    const blocked = await fetch(base + '/api/health', { headers: { Origin: 'https://other.invalid' } });
    assert.equal(blocked.status, 403);
    assert.equal(blocked.headers.get('access-control-allow-origin'), null);
    assert.equal(blocked.headers.get('cache-control'), 'no-store');
    assert.equal(blocked.headers.get('x-frame-options'), 'DENY');
    assert.equal((await blocked.json()).error.code, 'ORIGIN_NOT_ALLOWED');

    const sameOrigin = await fetch(base + '/api/health', { headers: { Origin: base }, method: 'HEAD' });
    assert.equal(sameOrigin.status, 200);
});

test('rejects disallowed methods, oversized URLs and request bodies before queries', async t => {
    const base = await listen(t, { urlLimit: 128 });
    const post = await fetch(base + '/api/health', { method: 'POST', body: 'test' });
    assert.equal(post.status, 405);
    assert.equal(post.headers.get('allow'), 'GET, HEAD');
    assert.equal((await fetch(base + '/api/health?q=' + 'x'.repeat(130))).status, 414);

    const status = await new Promise((resolve, reject) => {
        const req = request(base + '/api/health', {
            method: 'GET', headers: { 'Content-Length': '1' },
        }, response => {
            response.resume();
            resolve(response.statusCode);
        });
        req.on('error', reject);
        req.end('x');
    });
    assert.equal(status, 413);
});

test('enforces separate bounded request budgets without trusting forwarded addresses', async t => {
    let time = 0;
    const base = await listen(t, { apiLimit: 2, artworkLimit: 1, now: () => time });
    assert.equal((await fetch(base + '/api/health')).status, 200);
    assert.equal((await fetch(base + '/api/health')).status, 200);
    const limited = await fetch(base + '/api/health', { headers: { 'X-Forwarded-For': '203.0.113.1' } });
    assert.equal(limited.status, 429);
    assert.equal(limited.headers.get('retry-after'), '60');
    assert.equal((await limited.json()).error.code, 'RATE_LIMITED');

    assert.equal((await fetch(base + '/api/tmdb/artwork/invalid')).status, 404);
    assert.equal((await fetch(base + '/api/tmdb/artwork/invalid')).status, 429);
    time += 60000;
    assert.equal((await fetch(base + '/api/health')).status, 200);
});

test('rejects malformed or non-hash artwork paths and has no private file route', async t => {
    const base = await listen(t);
    for (const path of ['/api/tmdb/artwork/%2e%2e%2fprobe.txt', '/api/tmdb/artwork/%ZZ', '/api/tmdb/artwork/%2Fprobe.txt']) {
        assert([400, 404].includes((await fetch(base + path)).status), path);
    }
    for (const path of ['/.git/config', '/backups/probe.dump', '/data/probe.json', '/PROJECT_CONTEXT.md']) {
        assert.equal((await fetch(base + path, { method: 'HEAD' })).status, 404, path);
    }
});

test('redacts internal error details and bounds repeated diagnostics', t => {
    const log = t.mock.method(console, 'error');
    const error = Object.assign(new Error('sensitive fixture path and query'), { code: '57014' });
    let body;
    const res = {
        setHeader() {}, removeHeader() {},
        status(code) { assert.equal(code, 503); return this; },
        json(value) { body = value; },
    };
    errorHandler(error, {}, res, () => assert.fail());
    errorHandler(error, {}, res, () => assert.fail());
    assert.equal(log.mock.callCount(), 1);
    assert.deepEqual(log.mock.calls[0].arguments, ['Database unavailable:', '57014']);
    assert.equal(body.error.code, 'DATABASE_UNAVAILABLE');
    assert.doesNotMatch(JSON.stringify(body), /sensitive fixture/);
});
