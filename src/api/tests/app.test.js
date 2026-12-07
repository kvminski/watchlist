import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';

import { createLegacyTestApp } from './legacy-app.js';
import pool from '../../db.js';

const app = await createLegacyTestApp();

let server;
let baseUrl;

before(async () => {
    server = createServer(app);

    await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', resolve);
    });

    const address = server.address();

    baseUrl = `http://127.0.0.1:${address.port}`;
});

after(async () => {
    if (server?.listening) {
        await new Promise((resolve, reject) => {
            server.close((error) => {
                if (error) {
                    reject(error);
                } else {
                    resolve();
                }
            });
        });
    }

    await pool.end();
});

async function request(path) {
    const response = await fetch(`${baseUrl}${path}`);

    assert.match(
        response.headers.get('content-type') ?? '',
        /^application\/json\b/,
    );

    return {
        status: response.status,
        headers: response.headers,
        body: await response.json(),
    };
}

test('GET /api/health returns 200', async () => {
    const response = await request('/api/health');

    assert.equal(response.status, 200);

    assert.deepEqual(response.body, {
        status: 'ok',
        service: 'watchlist-api',
    });

    assert.equal(
        response.headers.get('x-powered-by'),
        null,
    );
});

test('GET /api/health/db returns 200 when database is available', async (t) => {
    const query = t.mock.method(
        pool,
        'query',
        async () => ({
            rows: [{ '?column?': 1 }],
        }),
    );

    const response = await request('/api/health/db');

    assert.equal(response.status, 200);

    assert.deepEqual(response.body, {
        status: 'ok',
        database: 'connected',
    });

    assert.equal(query.mock.callCount(), 1);
});

test('GET /api/health/db returns 503 when database is unavailable', async (t) => {
    t.mock.method(console, 'error', () => {});

    t.mock.method(pool, 'query', async () => {
        const error = new Error('Connection refused.');
        error.code = 'ECONNREFUSED';

        throw error;
    });

    const response = await request('/api/health/db');

    assert.equal(response.status, 503);

    assert.deepEqual(response.body, {
        status: 'error',
        database: 'unavailable',
    });
});

test('GET /api/rankings returns all ranking presets', async (t) => {
    const query = t.mock.method(pool, 'query', async () => {
        assert.fail('Database should not be queried.');
    });

    const response = await request('/api/rankings');

    assert.equal(response.status, 200);
    assert.equal(response.body.algorithmVersion, '0.1.0');

    assert.deepEqual(
        response.body.rankings.map(ranking => ranking.id),
        [
            'overall',
            'series',
            'longRunning',
            'miniseries',
            'popular',
            'allTimeBest',
            'bestMiniseries',
            'longRunningSeries',
            'newReleases',
            'returningSeries',
            'bestOfPoland',
            'koreanDramas',
        ],
    );

    for (const id of ['newReleases', 'returningSeries']) {
        assert.equal(response.body.rankings.find(ranking => ranking.id === id).cap, 100);
    }

    assert.equal(query.mock.callCount(), 0);
});

for (const ranking of ['hiddenGems', 'globalFavorites']) {
    test(`Removed ranking ${ranking} returns 404`, async (t) => {
        const query = t.mock.method(pool, 'query', async () => {
            assert.fail('Database should not be queried.');
        });

        const response = await request(`/api/rankings/${ranking}`);

        assert.equal(response.status, 404);
        assert.equal(response.body.error.code, 'RANKING_NOT_FOUND');
        assert.equal(query.mock.callCount(), 0);
    });
}

test('Unknown endpoint returns JSON 404', async () => {
    const response = await request('/api/unknown');

    assert.equal(response.status, 404);

    assert.deepEqual(response.body, {
        error: {
            code: 'NOT_FOUND',
            message: 'Endpoint not found.',
        },
    });
});

test('Unknown ranking returns JSON 404 without querying database', async (t) => {
    const query = t.mock.method(pool, 'query', async () => {
        assert.fail('Database should not be queried.');
    });

    const response = await request(
        '/api/rankings/unknown',
    );

    assert.equal(response.status, 404);

    assert.equal(
        response.body.error.code,
        'RANKING_NOT_FOUND',
    );

    assert.equal(query.mock.callCount(), 0);
});

const invalidParameters = [
    '?limit=0',
    '?limit=-1',
    '?limit=201',
    '?limit=1.5',
    '?limit=abc',
    '?limit=',
    '?limit=1e2',
    '?limit=10&limit=20',
    '?offset=-1',
    '?offset=1.5',
    '?offset=abc',
    '?offset=',
    '?offset=9007199254740992',
    '?offset=0&offset=1',
];

for (const queryString of invalidParameters) {
    test(`Invalid parameters return 400: ${queryString}`, async (t) => {
        const query = t.mock.method(pool, 'query', async () => {
            assert.fail('Database should not be queried.');
        });

        const response = await request(
            `/api/rankings/overall${queryString}`,
        );

        assert.equal(response.status, 400);

        assert.equal(
            response.body.error.code,
            'INVALID_PARAMETERS',
        );

        assert.equal(query.mock.callCount(), 0);
    });
}

test('Ranking endpoint returns 503 for database connection failure', async (t) => {
    t.mock.method(console, 'error', () => {});

    const query = t.mock.method(pool, 'query', async () => {
        const error = new Error('Connection refused.');
        error.code = 'ECONNREFUSED';

        throw error;
    });

    const response = await request(
        '/api/rankings/overall?limit=1',
    );

    assert.equal(response.status, 503);

    assert.deepEqual(response.body, {
        error: {
            code: 'DATABASE_UNAVAILABLE',
            message: 'Database is temporarily unavailable.',
        },
    });

    assert.equal(query.mock.callCount(), 1);
});

test('Ranking endpoint returns 500 without exposing internal details', async (t) => {
    t.mock.method(console, 'error', () => {});

    const query = t.mock.method(pool, 'query', async () => {
        const error = new Error('Internal SQL error.');
        error.code = '42P01';

        throw error;
    });

    const response = await request(
        '/api/rankings/overall?limit=1',
    );

    assert.equal(response.status, 500);

    assert.deepEqual(response.body, {
        error: {
            code: 'INTERNAL_SERVER_ERROR',
            message: 'An unexpected error occurred.',
        },
    });

    assert.equal(query.mock.callCount(), 1);
});
