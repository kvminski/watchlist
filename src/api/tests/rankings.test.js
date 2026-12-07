process.env.METADATA_DISPLAY_PROVIDER = "tmdb";

import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';

import { createLegacyTestApp } from './legacy-app.js';
import pool from '../../db.js';

import {
    RANKING_ALGORITHM_VERSION,
} from '../../ranking/config.js';

const app = await createLegacyTestApp();

let server;
let baseUrl;

before(async () => {
    server = createServer(app);

    await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', resolve);
    });

    baseUrl = `http://127.0.0.1:${server.address().port}`;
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

function createRankingItem(rank) {
    return {
        id: String(rank),
        rank,
        imdb_id: `tt${String(rank).padStart(7, '0')}`,
        primary_title: `Test Series ${rank}`,
        original_title: `Test Series ${rank}`,
        title_type: 'tvSeries',
        start_year: 2010,
        end_year: 2020,
        average_rating: 9.0,
        num_votes: 100000,
        season_count: 5,
        episode_count: 50,
        bayesian_rating: 8.8,
        popularity_bonus: 0.5,
        length_bonus: 0.2,
        ranking_score: 9.5,
        metadata: null,
        artwork: {
            poster: null,
        },
    };
}

function mockRankingQuery(t, totalCount = 250) {
    return t.mock.method(
        pool,
        'query',
        async (sql, parameters) => {
            if (sql.includes("FROM series_provider_mappings m")) {
                return { rows: [] };
            }

            const [, , , limit, offset, cap] = parameters;
            const cappedCount = Math.min(totalCount, cap ?? totalCount);

            const count = Math.max(
                0,
                Math.min(limit, cappedCount - offset),
            );

            const items = Array.from(
                { length: count },
                (_, index) => createRankingItem(
                    offset + index + 1,
                ),
            );

            return {
                rows: [
                    {
                        population_count: '1000',
                        reference_rating: '6.85',
                        algorithm_version:
                            RANKING_ALGORITHM_VERSION,
                        total_count: String(cappedCount),
                        items,
                    },
                ],
            };
        },
    );
}

async function requestRanking(path) {
    const response = await fetch(
        `${baseUrl}/api/rankings/${path}`,
    );

    assert.equal(response.status, 200);

    assert.match(
        response.headers.get('content-type') ?? '',
        /^application\/json\b/,
    );

    return response.json();
}

test('Ranking response contains expected metadata', async (t) => {
    mockRankingQuery(t);

    const data = await requestRanking(
        'overall?limit=1',
    );

    assert.equal(data.ranking, 'overall');

    assert.equal(
        data.algorithmVersion,
        RANKING_ALGORITHM_VERSION,
    );

    assert.equal(data.referenceRating, 6.85);
    assert.equal(data.populationCount, 1000);
    assert.equal(data.totalCount, 250);
    assert.equal(data.limit, 1);
    assert.equal(data.offset, 0);
    assert.equal(data.items.length, 1);

    assert.deepEqual(
        data.items[0],
        createRankingItem(1),
    );
});

test('Ranking uses default pagination', async (t) => {
    const query = mockRankingQuery(t);

    const data = await requestRanking('overall');

    assert.equal(data.limit, 50);
    assert.equal(data.offset, 0);
    assert.equal(data.items.length, 50);
    assert.equal(data.items[0].rank, 1);
    assert.equal(data.items.at(-1).rank, 50);

    assert.equal(query.mock.callCount(), 2);

    assert.deepEqual(
        query.mock.calls[0].arguments[1],
        [1000, 0, null, 50, 0],
    );
});

test('Ranking accepts maximum limit of 200', async (t) => {
    mockRankingQuery(t);

    const data = await requestRanking(
        'overall?limit=200',
    );

    assert.equal(data.limit, 200);
    assert.equal(data.items.length, 200);
    assert.equal(data.items[0].rank, 1);
    assert.equal(data.items.at(-1).rank, 200);
});

test('Ranking forwards pagination parameters', async (t) => {
    const query = mockRankingQuery(t);

    const data = await requestRanking(
        'overall?limit=2&offset=5',
    );

    assert.equal(data.limit, 2);
    assert.equal(data.offset, 5);
    assert.equal(data.items.length, 2);

    assert.deepEqual(
        data.items.map(item => item.rank),
        [6, 7],
    );

    assert.deepEqual(
        query.mock.calls[0].arguments[1],
        [1000, 0, null, 2, 5],
    );
});

test('Ranking returns a partial final page', async (t) => {
    mockRankingQuery(t);

    const data = await requestRanking(
        'overall?limit=50&offset=245',
    );

    assert.equal(data.totalCount, 250);
    assert.equal(data.items.length, 5);
    assert.equal(data.items[0].rank, 246);
    assert.equal(data.items.at(-1).rank, 250);
});

test('Ranking returns an empty page at the end', async (t) => {
    mockRankingQuery(t);

    const data = await requestRanking(
        'overall?offset=250',
    );

    assert.equal(data.totalCount, 250);
    assert.equal(data.offset, 250);
    assert.deepEqual(data.items, []);
});

test('Ranking returns an empty page beyond the end', async (t) => {
    mockRankingQuery(t);

    const data = await requestRanking(
        'overall?offset=999999',
    );

    assert.equal(data.totalCount, 250);
    assert.equal(data.offset, 999999);
    assert.deepEqual(data.items, []);
});

const presets = [
    {
        id: 'overall',
        parameters: [1000, 0, null, 1, 0],
    },
    {
        id: 'series',
        parameters: [1000, 2, 'tvSeries', 1, 0],
    },
    {
        id: 'longRunning',
        parameters: [1000, 5, 'tvSeries', 1, 0],
    },
    {
        id: 'miniseries',
        parameters: [500, 0, 'tvMiniSeries', 1, 0],
    },
    {
        id: 'popular',
        parameters: [1000, 0, null, 1, 0],
    },
];

for (const preset of presets) {
    test(`Ranking preset forwards correct parameters: ${preset.id}`, async (t) => {
        const query = mockRankingQuery(t);

        const data = await requestRanking(
            `${preset.id}?limit=1`,
        );

        assert.equal(data.ranking, preset.id);
        assert.equal(data.items.length, 1);

        assert.equal(query.mock.callCount(), 2);

        assert.deepEqual(
            query.mock.calls[0].arguments[1],
            preset.parameters,
        );
    });
}

test('Long-running Series exposes only the remaining visible ranks at the cap', async (t) => {
    const query = mockRankingQuery(t, 600);

    const data = await requestRanking('longRunningSeries?limit=50&offset=299');

    assert.equal(data.totalCount, 300);
    assert.deepEqual(data.items.map(item => item.rank), [300]);
    assert.deepEqual(query.mock.calls[0].arguments[1], [2000, 5, 'tvSeries', 50, 299, 300]);

    const pastCap = await requestRanking('longRunningSeries?limit=50&offset=300');

    assert.equal(pastCap.totalCount, 300);
    assert.deepEqual(pastCap.items, []);
});

test('Ranking preserves large identifiers as strings', async (t) => {
    const item = {
        ...createRankingItem(1),
        id: '9007199254740993',
    };

    t.mock.method(pool, 'query', async (sql) => ({
        ...(sql.includes("FROM series_provider_mappings m")
            ? { rows: [] }
            : {
        rows: [
            {
                population_count: '1',
                reference_rating: '9.0',
                algorithm_version:
                    RANKING_ALGORITHM_VERSION,
                total_count: '1',
                items: [item],
            },
        ],
            }),
    }));

    const data = await requestRanking(
        'overall?limit=1',
    );

    assert.equal(
        typeof data.items[0].id,
        'string',
    );

    assert.equal(
        data.items[0].id,
        '9007199254740993',
    );
});

test('Ranking handles an empty population', async (t) => {
    t.mock.method(pool, 'query', async (sql) => ({
        ...(sql.includes("FROM series_provider_mappings m")
            ? { rows: [] }
            : {
        rows: [
            {
                population_count: '0',
                reference_rating: null,
                algorithm_version: null,
                total_count: '0',
                items: [],
            },
        ],
            }),
    }));

    const data = await requestRanking('overall');

    assert.equal(data.populationCount, 0);
    assert.equal(data.totalCount, 0);
    assert.equal(data.referenceRating, null);

    assert.equal(
        data.algorithmVersion,
        RANKING_ALGORITHM_VERSION,
    );

    assert.deepEqual(data.items, []);
});
