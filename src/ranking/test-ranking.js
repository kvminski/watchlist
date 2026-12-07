import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';

import pool from '../db.js';

import {
    verifyTestDatabase,
} from '../importers/imdb/staging/test-helpers/database.js';

import {
    EXCLUDED_GENRES,
    RANKING_PRESETS,
    RANKING_ALGORITHM_VERSION,
} from './config.js';

import { calculateRankingScore } from './score.js';
import { getRanking } from './queries.js';
import { refreshTitleStatistics } from '../statistics/refresh.js';
import { refreshTitleRankings } from './refresh.js';

const MIGRATION_PATHS = [
    new URL(
        '../../sql/004_add_title_statistics.sql',
        import.meta.url
    ),
    new URL(
        '../../sql/005_add_title_rankings.sql',
        import.meta.url
    ),
];

const TABLES = [
    'titles',
    'ratings',
    'genres',
    'title_genres',
    'episodes',
    'episode_ratings',
];

const EPSILON = 1e-10;

function assertAlmostEqual(actual, expected) {
    assert.ok(
        Number.isFinite(actual)
        && Math.abs(actual - expected) <= EPSILON,
        `Expected ${expected}, received ${actual}.`
    );
}

async function createTestSchema(client) {
    const schemaName =
        `test_ranking_${randomUUID().replaceAll('-', '')}`;

    await client.query(`
        CREATE SCHEMA ${schemaName};
        SET LOCAL search_path TO ${schemaName}, pg_catalog;
    `);

    for (const table of TABLES) {
        await client.query(`
            CREATE TABLE ${table}
            (LIKE public.${table} INCLUDING ALL);
        `);
    }

    await client.query(`
        ALTER TABLE ratings
            ADD FOREIGN KEY (title_id)
            REFERENCES titles(id)
            ON DELETE CASCADE;

        ALTER TABLE title_genres
            ADD FOREIGN KEY (title_id)
            REFERENCES titles(id)
            ON DELETE CASCADE;

        ALTER TABLE title_genres
            ADD FOREIGN KEY (genre_id)
            REFERENCES genres(id)
            ON DELETE CASCADE;

        ALTER TABLE episodes
            ADD FOREIGN KEY (title_id)
            REFERENCES titles(id)
            ON DELETE CASCADE;

        ALTER TABLE episode_ratings
            ADD FOREIGN KEY (episode_id)
            REFERENCES episodes(id)
            ON DELETE CASCADE;
    `);

    for (const migrationPath of MIGRATION_PATHS) {
        const migration = await readFile(
            migrationPath,
            'utf8'
        );

        await client.query(migration);
    }

    console.log(`Created test schema: ${schemaName}`);
}

async function refreshViews(client) {
    await refreshTitleStatistics(client);
    await refreshTitleRankings(client);
}

async function insertTitle(client, {
    imdbId,
    title,
    titleType = 'tvSeries',
    rating = null,
    votes = 0,
    seasons = 0,
    episodes = 0,
    genres = ['Drama'],
    isActive = true,
    isAdult = false,
    ratingSource = 'imdb',
}) {
    const { rows } = await client.query(`
        INSERT INTO titles (
            imdb_id,
            primary_title,
            title_type,
            is_active,
            is_adult
        )
        VALUES ($1, $2, $3, $4, $5)
        RETURNING id;
    `, [
        imdbId,
        title,
        titleType,
        isActive,
        isAdult,
    ]);

    const titleId = rows[0].id;

    if (rating !== null) {
        await client.query(`
            INSERT INTO ratings (
                title_id,
                source,
                average_rating,
                num_votes
            )
            VALUES ($1, $2, $3, $4);
        `, [
            titleId,
            ratingSource,
            rating,
            votes,
        ]);
    }

    for (const genre of genres) {
        await client.query(`
            INSERT INTO genres (name)
            VALUES ($1)
            ON CONFLICT (name) DO NOTHING;
        `, [genre]);

        await client.query(`
            INSERT INTO title_genres (
                title_id,
                genre_id
            )
            SELECT $1, id
            FROM genres
            WHERE name = $2;
        `, [titleId, genre]);
    }

    if (episodes > 0) {
        await client.query(`
            INSERT INTO episodes (
                title_id,
                imdb_id,
                season_number,
                episode_number,
                primary_title
            )
            SELECT
                $1::bigint,
                $2::text || '_episode_' || n,
                CASE
                    WHEN $3::integer = 0 THEN NULL
                    ELSE ((n - 1) % $3::integer) + 1
                END,
                n,
                'Episode ' || n
            FROM GENERATE_SERIES(
                1,
                $4::integer
            ) AS n;
        `, [
            titleId,
            imdbId,
            seasons,
            episodes,
        ]);
    }

    return titleId;
}

async function seedTestData(client) {
    const titles = [
        {
            imdbId: 'tt_test_001',
            title: 'Long Series',
            rating: 9,
            votes: 100_000,
            seasons: 5,
            episodes: 100,
        },
        {
            imdbId: 'tt_test_002',
            title: 'Popular Series',
            rating: 8,
            votes: 500_000,
            seasons: 3,
            episodes: 30,
        },
        {
            imdbId: 'tt_test_003',
            title: 'Short Series',
            rating: 8.5,
            votes: 20_000,
            seasons: 1,
            episodes: 10,
        },
        {
            imdbId: 'tt_test_004',
            title: 'Miniseries',
            titleType: 'tvMiniSeries',
            rating: 9.5,
            votes: 50_000,
            seasons: 1,
            episodes: 5,
        },
        {
            imdbId: 'tt_test_005',
            title: 'Small Miniseries',
            titleType: 'tvMiniSeries',
            rating: 8.5,
            votes: 500,
            seasons: 1,
            episodes: 3,
        },
        {
            imdbId: 'tt_test_006',
            title: 'Low Votes Series',
            rating: 10,
            votes: 100,
            seasons: 1,
            episodes: 5,
        },
        {
            imdbId: 'tt_test_007',
            title: 'No Episodes',
            rating: 8,
            votes: 5000,
        },
        {
            imdbId: 'tt_test_009',
            title: 'Tie B',
            rating: 8,
            votes: 2000,
            seasons: 1,
            episodes: 2,
        },
        {
            imdbId: 'tt_test_008',
            title: 'Tie A',
            rating: 8,
            votes: 2000,
            seasons: 1,
            episodes: 2,
        },
    ];

    for (const title of titles) {
        await insertTitle(client, title);
    }

    for (const [index, genre] of EXCLUDED_GENRES.entries()) {
        await insertTitle(client, {
            imdbId: `tt_excluded_${index}`,
            title: `Excluded ${genre}`,
            rating: 10,
            votes: 1_000_000,
            seasons: 10,
            episodes: 100,
            genres: ['Drama', genre],
        });
    }

    await insertTitle(client, {
        imdbId: 'tt_inactive',
        title: 'Inactive Series',
        rating: 10,
        votes: 1_000_000,
        isActive: false,
    });

    await insertTitle(client, {
        imdbId: 'tt_adult',
        title: 'Adult Series',
        rating: 10,
        votes: 1_000_000,
        isAdult: true,
    });

    await insertTitle(client, {
        imdbId: 'tt_unrated',
        title: 'Unrated Series',
    });

    await insertTitle(client, {
        imdbId: 'tt_other_source',
        title: 'Other Source Series',
        rating: 10,
        votes: 1_000_000,
        ratingSource: 'other_source',
    });

    await insertTitle(client, {
        imdbId: 'tt_zero_votes',
        title: 'Zero Votes Series',
        rating: 10,
        votes: 0,
    });

    await refreshViews(client);

    console.log('Test data created.');
}

async function testRankingPresets(client) {
    const expectedTitles = {
        overall: [
            'Long Series',
            'Popular Series',
            'Short Series',
            'Miniseries',
            'No Episodes',
            'Tie A',
            'Tie B',
        ],

        series: [
            'Long Series',
            'Popular Series',
        ],

        longRunning: [
            'Long Series',
        ],

        miniseries: [
            'Miniseries',
            'Small Miniseries',
        ],

        popular: [
            'Long Series',
            'Popular Series',
            'Short Series',
            'Miniseries',
            'No Episodes',
            'Tie A',
            'Tie B',
        ],
        allTimeBest: ['Long Series', 'Popular Series', 'Short Series', 'Miniseries', 'No Episodes'],
        bestMiniseries: ['Miniseries'],
        longRunningSeries: ['Long Series'],
        newReleases: [],
        returningSeries: [],
        bestOfPoland: [],
        koreanDramas: [],
    };

    const results = {};

    for (const ranking of Object.keys(RANKING_PRESETS)) {
        const result = await getRanking(
            ranking,
            { limit: 200, historicalMemberships },
            client
        );

        assert.equal(
            result.algorithmVersion,
            RANKING_ALGORITHM_VERSION
        );

        assert.equal(result.ranking, ranking);

        assert.equal(
            result.totalCount,
            expectedTitles[ranking].length
        );

        assert.deepEqual(
            result.items
                .map(item => item.primary_title)
                .sort(),
            [...expectedTitles[ranking]].sort()
        );

        assert.deepEqual(
            result.items.map(item => item.rank),
            result.items.map((_, index) => index + 1)
        );

        results[ranking] = result;

        console.log(`PASS: Ranking preset ${ranking}`);
    }

    return results;
}

async function testCalendarRankings(client) {
    const year = new Date().getUTCFullYear();

    await client.query('SAVEPOINT calendar_rankings');
    try {
        for (const [index, title, startYear, votes, firstEpisode, episodeYear, active] of [
            [1, 'Current Premiere', year, 500, true, year, true],
            [2, 'Low-vote Premiere', year, 499, true, year, true],
            [3, 'Previous Premiere', year - 1, 500, true, year - 1, true],
            [4, 'Current Return', year - 1, 1_000, true, year, true],
            [5, 'Continuing Season', year - 1, 1_000, false, year, true],
            [6, 'Previous Return', year - 1, 1_000, true, year - 1, true],
            [7, 'Inactive First Episode', year - 1, 1_000, true, year, false],
            [8, 'Unknown Start Year', null, 1_000, true, year, true],
            [9, 'Low-vote Return', year - 1, 999, true, year, true],
            [10, 'Same-year Second Season', year, 1_000, true, year, true],
            [11, 'Undated First Episode', year - 1, 1_000, true, null, true],
        ]) {
            const id = await insertTitle(client, {
                imdbId: `tt_calendar_${index}`, title, votes, rating: 8,
                seasons: 3, episodes: 3,
            });
            await client.query('UPDATE titles SET start_year = $1 WHERE id = $2', [startYear, id]);
            await client.query(
                `UPDATE episodes SET episode_number = $1, start_year = $2, is_active = $3
                 WHERE title_id = $4 AND season_number >= 2`,
                [firstEpisode ? 1 : 2, episodeYear, active, id],
            );
        }
        await refreshViews(client);
        const premieres = await getRanking('newReleases', {}, client);
        const returns = await getRanking('returningSeries', {}, client);

        assert.equal(premieres.year, year);
        assert.equal(returns.year, year);
        assert.equal(premieres.totalCount, 2);
        assert.equal(returns.totalCount, 1);
        assert.deepEqual(premieres.items.map(item => item.primary_title).sort(), [
            'Current Premiere', 'Same-year Second Season',
        ]);
        assert.deepEqual(returns.items.map(item => item.primary_title), ['Current Return']);
        console.log('PASS: Calendar ranking years, vote boundaries, and later-season premiere deduplication');
    } finally {
        await client.query('ROLLBACK TO SAVEPOINT calendar_rankings');
        await client.query('RELEASE SAVEPOINT calendar_rankings');
    }
}

const historicalMemberships = {
    bestOfPoland: ['tt99000011', 'tt99000012'],
    koreanDramas: ['tt99000013', 'tt99000014'],
};

async function testPolandRanking(client) {
    await client.query('SAVEPOINT poland_ranking');
    try {
        for (const [imdbId, title, votes] of [
            ['tt99000011', 'Previously reviewed series', 250],
            ['tt99000012', 'Newly included series with few votes', 25],
            ['tt5180504', 'Outside the curated list', 100_000],
        ]) {
            await insertTitle(client, { imdbId, title, votes, rating: 9 });
        }
        await refreshViews(client);
        const result = await getRanking('bestOfPoland', { historicalMemberships }, client);
        assert.equal(result.totalCount, 2);
        assert.deepEqual(result.items.map(item => item.imdb_id).sort(), ['tt99000011', 'tt99000012']);
        console.log('PASS: Best of Poland includes curated series below the previous vote floor');
    } finally {
        await client.query('ROLLBACK TO SAVEPOINT poland_ranking');
        await client.query('RELEASE SAVEPOINT poland_ranking');
    }
}

async function testKoreanRanking(client) {
    await client.query('SAVEPOINT korean_ranking');
    try {
        for (const [imdbId, title, votes] of [
            ['tt99000013', 'Higher-vote series', 2_000],
            ['tt99000014', 'Lower-vote series', 100],
            ['tt5180504', 'Outside the curated list', 100_000],
        ]) {
            await insertTitle(client, { imdbId, title, votes, rating: 9 });
        }
        await refreshViews(client);

        const first = await getRanking('koreanDramas', { historicalMemberships, limit: 1 }, client);
        const second = await getRanking('koreanDramas', { historicalMemberships, limit: 1, offset: 1 }, client);
        assert.equal(first.totalCount, 2);
        assert.equal(second.totalCount, 2);
        assert.deepEqual(first.items.map(item => [item.imdb_id, item.rank]), [['tt99000013', 1]]);
        assert.deepEqual(second.items.map(item => [item.imdb_id, item.rank]), [['tt99000014', 2]]);
        console.log('PASS: Korean Dramas verifies curated membership, vote order, and pagination');
    } finally {
        await client.query('ROLLBACK TO SAVEPOINT korean_ranking');
        await client.query('RELEASE SAVEPOINT korean_ranking');
    }
}

function testReferencePopulation(results) {
    const expectedReferenceRating = (
        9 + 8 + 8.5 + 9.5 + 8.5 + 10 + 8 + 8 + 8
    ) / 9;

    for (const result of Object.values(results)) {
        assert.equal(result.populationCount, 9);

        assertAlmostEqual(
            result.referenceRating,
            expectedReferenceRating
        );
    }

    console.log('PASS: Shared reference population');
}

function testScoreConsistency(results) {
    for (const result of Object.values(results)) {
        for (const item of result.items) {
            const expected = calculateRankingScore({
                averageRating: item.average_rating,
                numVotes: item.num_votes,
                episodeCount: item.episode_count,
                referenceRating: result.referenceRating,
            });

            assertAlmostEqual(
                item.bayesian_rating,
                expected.bayesianRating
            );

            assertAlmostEqual(
                item.popularity_bonus,
                expected.popularityBonus
            );

            assertAlmostEqual(
                item.length_bonus,
                expected.lengthBonus
            );

            assertAlmostEqual(
                item.ranking_score,
                expected.rankingScore
            );
        }
    }

    console.log('PASS: PostgreSQL and JavaScript score consistency');
}

function testSorting(results) {
    for (const [ranking, result] of Object.entries(results)) {
        for (let i = 1; i < result.items.length; i++) {
            const previous = result.items[i - 1];
            const current = result.items[i];

            if (RANKING_PRESETS[ranking].sortBy === 'numVotes') {
                assert.ok(
                    previous.num_votes >= current.num_votes
                );
            } else {
                assert.ok(
                    previous.ranking_score >= current.ranking_score
                );
            }
        }
    }

    assert.equal(
        results.popular.items[0].primary_title,
        'Popular Series'
    );

    console.log('PASS: Ranking sorting');
}

function testTieBreaking(results) {
    for (const ranking of ['overall', 'popular']) {
        const items = results[ranking].items;

        const tieA = items.find(
            item => item.primary_title === 'Tie A'
        );

        const tieB = items.find(
            item => item.primary_title === 'Tie B'
        );

        assert.equal(
            tieA.ranking_score,
            tieB.ranking_score
        );

        assert.equal(tieA.num_votes, tieB.num_votes);

        assert.equal(tieA.rank + 1, tieB.rank);
    }

    console.log('PASS: Deterministic tie-breaking');
}

function testMissingEpisodes(results) {
    const item = results.overall.items.find(
        item => item.primary_title === 'No Episodes'
    );

    assert.equal(item.season_count, 0);
    assert.equal(item.episode_count, 0);
    assert.equal(item.length_bonus, 0);

    assert.ok(Number.isFinite(item.ranking_score));

    console.log('PASS: Titles without episodes');
}

async function testPagination(client, fullRanking) {
    const firstPage = await getRanking(
        'overall',
        { limit: 3, offset: 0 },
        client
    );

    const secondPage = await getRanking(
        'overall',
        { limit: 3, offset: 3 },
        client
    );

    const lastPage = await getRanking(
        'overall',
        { limit: 3, offset: 6 },
        client
    );

    const emptyPage = await getRanking(
        'overall',
        { limit: 3, offset: 7 },
        client
    );

    assert.equal(firstPage.items.length, 3);
    assert.equal(secondPage.items.length, 3);
    assert.equal(lastPage.items.length, 1);

    assert.deepEqual(
        [
            ...firstPage.items,
            ...secondPage.items,
            ...lastPage.items,
        ],
        fullRanking.items
    );

    assert.deepEqual(emptyPage.items, []);

    for (const page of [
        firstPage,
        secondPage,
        lastPage,
        emptyPage,
    ]) {
        assert.equal(
            page.totalCount,
            fullRanking.totalCount
        );

        assert.equal(
            page.referenceRating,
            fullRanking.referenceRating
        );

        assert.equal(
            page.populationCount,
            fullRanking.populationCount
        );
    }

    console.log('PASS: Pagination and metadata');
}

async function testInvalidParameters(client) {
    for (const ranking of [
        'unknown',
        '__proto__',
        'constructor',
        'overall; DROP TABLE titles;',
    ]) {
        await assert.rejects(
            () => getRanking(ranking, {}, client),
            RangeError
        );
    }

    for (const limit of [
        0,
        -1,
        201,
        1.5,
        '10',
        NaN,
        Infinity,
    ]) {
        await assert.rejects(
            () => getRanking(
                'overall',
                { limit },
                client
            ),
            RangeError
        );
    }

    for (const offset of [
        -1,
        1.5,
        '10',
        NaN,
        Infinity,
        Number.MAX_SAFE_INTEGER + 1,
    ]) {
        await assert.rejects(
            () => getRanking(
                'overall',
                { offset },
                client
            ),
            RangeError
        );
    }

    console.log('PASS: Invalid ranking and pagination parameters');
}

async function testMaximumLimit(client) {
    await client.query('SAVEPOINT maximum_limit_test');

    try {
        await client.query(`
            INSERT INTO titles (
                imdb_id,
                primary_title,
                title_type
            )
            SELECT
                'tt_bulk_' || n,
                'Bulk Series ' || n,
                'tvSeries'
            FROM GENERATE_SERIES(1, 250) AS n;
        `);

        await client.query(`
            INSERT INTO ratings (
                title_id,
                source,
                average_rating,
                num_votes
            )
            SELECT
                id,
                'imdb',
                8.0,
                1000
            FROM titles
            WHERE imdb_id LIKE 'tt_bulk_%';
        `);

        await refreshViews(client);

        const firstPage = await getRanking(
            'overall',
            { limit: 200 },
            client
        );

        const secondPage = await getRanking(
            'overall',
            { limit: 200, offset: 200 },
            client
        );

        assert.equal(firstPage.totalCount, 257);
        assert.equal(firstPage.items.length, 200);
        assert.equal(secondPage.items.length, 57);

        assert.equal(firstPage.items[0].rank, 1);
        assert.equal(firstPage.items.at(-1).rank, 200);
        assert.equal(secondPage.items[0].rank, 201);
        assert.equal(secondPage.items.at(-1).rank, 257);

        const ids = [
            ...firstPage.items,
            ...secondPage.items,
        ].map(item => item.id);

        assert.equal(new Set(ids).size, 257);

        console.log('PASS: Maximum limit of 200 titles');
    } finally {
        await client.query(
            'ROLLBACK TO SAVEPOINT maximum_limit_test'
        );

        await client.query(
            'RELEASE SAVEPOINT maximum_limit_test'
        );
    }
}

async function testStringIdentifiers(client) {
    await client.query('SAVEPOINT identifier_test');

    try {
        const largeId = '9007199254740993';

        await client.query(`
            INSERT INTO titles (
                id,
                imdb_id,
                primary_title,
                title_type
            )
            OVERRIDING SYSTEM VALUE
            VALUES (
                $1::bigint,
                'tt_large_id',
                'Large Identifier Series',
                'tvSeries'
            );
        `, [largeId]);

        await client.query(`
            INSERT INTO ratings (
                title_id,
                source,
                average_rating,
                num_votes
            )
            VALUES (
                $1::bigint,
                'imdb',
                9.0,
                10000
            );
        `, [largeId]);

        await refreshViews(client);

        const result = await getRanking(
            'overall',
            { limit: 200 },
            client
        );

        for (const item of result.items) {
            assert.equal(typeof item.id, 'string');
        }

        const item = result.items.find(
            item => item.imdb_id === 'tt_large_id'
        );

        assert.ok(item);
        assert.equal(item.id, largeId);

        console.log('PASS: BIGINT identifiers preserved as strings');
    } finally {
        await client.query(
            'ROLLBACK TO SAVEPOINT identifier_test'
        );

        await client.query(
            'RELEASE SAVEPOINT identifier_test'
        );
    }
}

async function testAlgorithmVersionMismatch(client) {
    await client.query('SAVEPOINT version_test');

    try {
        await client.query(`
            ALTER MATERIALIZED VIEW title_rankings
            RENAME TO title_rankings_original;

            CREATE VIEW title_rankings AS
            SELECT
                population_count,
                reference_rating,
                'invalid-version'::text AS algorithm_version,
                title_id,
                imdb_id,
                primary_title,
                original_title,
                title_type,
                start_year,
                end_year,
                average_rating,
                num_votes,
                season_count,
                episode_count,
                bayesian_rating,
                popularity_bonus,
                length_bonus,
                ranking_score
            FROM title_rankings_original;
        `);

        await assert.rejects(
            () => getRanking('overall', {}, client),
            /Ranking algorithm version mismatch/
        );

        console.log('PASS: Algorithm version mismatch detected');
    } finally {
        await client.query(
            'ROLLBACK TO SAVEPOINT version_test'
        );

        await client.query(
            'RELEASE SAVEPOINT version_test'
        );
    }
}

async function testMaterializedRefresh(client) {
    const before = await getRanking(
        'overall',
        {},
        client
    );

    await client.query('SAVEPOINT refresh_test');

    try {
        await client.query(`
            UPDATE ratings r
            SET
                average_rating = 10.0,
                num_votes = 2000000
            FROM titles t
            WHERE r.title_id = t.id
                AND r.source = 'imdb'
                AND t.imdb_id = 'tt_test_001';
        `);

        await client.query(`
            INSERT INTO episodes (
                title_id,
                imdb_id,
                season_number,
                episode_number,
                primary_title
            )
            SELECT
                id,
                'tt_test_001_new_episode',
                6,
                101,
                'New Episode'
            FROM titles
            WHERE imdb_id = 'tt_test_001';
        `);

        const beforeRefresh = await getRanking(
            'overall',
            {},
            client
        );

        assert.deepEqual(beforeRefresh, before);

        console.log('PASS: Rankings unchanged before refresh');

        await refreshTitleStatistics(client);

        const afterStatistics = await getRanking(
            'overall',
            {},
            client
        );

        assert.deepEqual(afterStatistics, before);

        await refreshTitleRankings(client);

        const afterRefresh = await getRanking(
            'overall',
            {},
            client
        );

        const updated = afterRefresh.items.find(
            item => item.imdb_id === 'tt_test_001'
        );

        assert.equal(updated.average_rating, 10);
        assert.equal(updated.num_votes, 2_000_000);
        assert.equal(updated.season_count, 6);
        assert.equal(updated.episode_count, 101);
        assert.equal(updated.rank, 1);

        assert.equal(
            afterRefresh.populationCount,
            before.populationCount
        );

        assertAlmostEqual(
            afterRefresh.referenceRating,
            before.referenceRating + 1 / 9
        );

        const expected = calculateRankingScore({
            averageRating: updated.average_rating,
            numVotes: updated.num_votes,
            episodeCount: updated.episode_count,
            referenceRating: afterRefresh.referenceRating,
        });

        assertAlmostEqual(
            updated.ranking_score,
            expected.rankingScore
        );

        console.log('PASS: Rankings updated after refresh');
    } finally {
        await client.query(
            'ROLLBACK TO SAVEPOINT refresh_test'
        );

        await client.query(
            'RELEASE SAVEPOINT refresh_test'
        );
    }

    const afterRollback = await getRanking(
        'overall',
        {},
        client
    );

    assert.deepEqual(afterRollback, before);

    const { rows } = await client.query(`
        SELECT
            r.average_rating,
            r.num_votes,
            s.season_count,
            s.episode_count
        FROM titles t
        JOIN ratings r
            ON r.title_id = t.id
            AND r.source = 'imdb'
        JOIN title_statistics s
            ON s.title_id = t.id
        WHERE t.imdb_id = 'tt_test_001';
    `);

    assert.equal(Number(rows[0].average_rating), 9);
    assert.equal(rows[0].num_votes, 100_000);
    assert.equal(Number(rows[0].season_count), 5);
    assert.equal(Number(rows[0].episode_count), 100);

    console.log('PASS: Rollback restores rankings and source data');
}

async function testEmptyRanking(client) {
    await client.query(`
        UPDATE titles
        SET is_active = FALSE
        WHERE title_type = 'tvMiniSeries';
    `);

    await refreshViews(client);

    const result = await getRanking(
        'miniseries',
        {},
        client
    );

    assert.equal(result.totalCount, 0);
    assert.equal(result.populationCount, 7);
    assert.deepEqual(result.items, []);
    assert.ok(Number.isFinite(result.referenceRating));

    console.log('PASS: Empty ranking with reference population');
}

async function testEmptyPopulation(client) {
    await client.query(`
        UPDATE titles
        SET is_active = FALSE;
    `);

    await refreshViews(client);

    const result = await getRanking(
        'overall',
        {},
        client
    );

    assert.equal(result.populationCount, 0);
    assert.equal(result.totalCount, 0);
    assert.equal(result.referenceRating, null);
    assert.deepEqual(result.items, []);

    console.log('PASS: Empty reference population');
}

async function testRanking() {
    const client = await pool.connect();

    try {
        await verifyTestDatabase(client);

        await client.query('BEGIN');

        try {
            await createTestSchema(client);
            await seedTestData(client);

            const results = await testRankingPresets(client);

            testReferencePopulation(results);
            testScoreConsistency(results);
            testSorting(results);
            testTieBreaking(results);
            testMissingEpisodes(results);

            await testPagination(client, results.overall);
            await testInvalidParameters(client);
            await testCalendarRankings(client);
            await testPolandRanking(client);
            await testKoreanRanking(client);

            await testMaximumLimit(client);
            await testStringIdentifiers(client);
            await testAlgorithmVersionMismatch(client);
            await testMaterializedRefresh(client);

            await testEmptyRanking(client);
            await testEmptyPopulation(client);
        } finally {
            await client.query('ROLLBACK');

            console.log('Rolled back isolated test schema.');
        }
    } finally {
        client.release(true);
    }
}

console.time('Ranking integration tests');

try {
    await testRanking();

    console.log('\nAll ranking integration tests passed.');
} catch (error) {
    console.error('\nRanking integration tests failed:');
    console.error(error);

    process.exitCode = 1;
} finally {
    console.timeEnd('Ranking integration tests');

    await pool.end();
}
