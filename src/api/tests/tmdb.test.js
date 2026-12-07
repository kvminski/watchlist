import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { get } from 'node:http';
import test from 'node:test';
import express from 'express';

import { RANKING_PRESETS } from '../../ranking/config.js';
import { RANKING_CATEGORIES, hasRankingStructure } from '../../../shared/ranking-categories.js';
import { getPrivateRanking, loadPrivateRankings } from '../queries/tmdb-rankings.js';
import { getTmdbEpisodes } from '../queries/tmdb.js';
import createTmdbRouter from '../routes/tmdb.js';

test('private ranking preserves exact decimal text and unavailable positions', async t => {
    const directory = await mkdtemp(join(tmpdir(), 'watchlist-private-ranks-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const rankings = Object.fromEntries(RANKING_CATEGORIES.map(({ id: name }) =>
        [name, [{ rank: 1, tmdb_id: null, imdb_id: 'tt0903747', score: '9.1234567890123456789' }]],
    ));
    const data = { format: 1, algorithm: 'legacy', rankings };
    const digest = createHash('sha256').update(JSON.stringify(data)).digest('hex');
    const path = join(directory, 'snapshot.json');
    await writeFile(path, JSON.stringify({ ...data, digest }));
    const snapshot = await loadPrivateRankings(path);
    const client = { query: async () => ({ rows: [] }) };
    const page = await getPrivateRanking(snapshot, 'allTimeBest', 1, 0, client);
    assert.deepEqual(page.items, [{
        rank: 1, tmdb_id: null, ranking_score: '9.1234567890123456789', unavailable: true,
    }]);
    await writeFile(path, JSON.stringify({ ...data, digest: 'tampered' }));
    await assert.rejects(loadPrivateRankings(path), /digest/);
});

test('provider-neutral categories retain the frozen category contract', () => {
    assert.deepEqual(RANKING_CATEGORIES.map(({ id }) => id), [
        'allTimeBest', 'newReleases', 'returningSeries', 'bestOfPoland', 'koreanDramas', 'bestMiniseries', 'longRunningSeries',
    ]);
    for (const { id, cap } of RANKING_CATEGORIES) assert.equal(cap, RANKING_PRESETS[id].cap);
    const valid = Object.fromEntries(RANKING_CATEGORIES.map(({ id }) => [id, [{ rank: 1, score: '9.00400' }]]));
    assert(hasRankingStructure(valid));
    assert(!hasRankingStructure({ ...valid, extra: [] }));
    assert(!hasRankingStructure({ ...valid, allTimeBest: [{ rank: 2, score: '9.00400' }] }));
    assert(!hasRankingStructure({ ...valid, allTimeBest: [{ rank: 1, score: 9.004 }] }));
});

test('TMDB episodes preserve canonical IDs and represent zero-vote ratings as absent', async () => {
    const results = [
        [{ id: 21 }],
        [{ id: 22, episode_number: 1, vote_average: '0.000', vote_count: 0, metadata: {} },
            { id: 23, episode_number: 2, vote_average: '0.000', vote_count: 1, metadata: {} }],
    ];
    const client = { query: async () => ({ rows: results.shift() }) };
    const season = await getTmdbEpisodes(20, 0, client);
    assert.equal(season.id, 21);
    assert.equal(season.tmdbId, 20);
    assert.equal(season.episodes[0].tmdbRating, null);
    assert.deepEqual(season.episodes[1].tmdbRating, { averageRating: 0, numVotes: 1 });
    assert.equal(Object.hasOwn(season.episodes[1], 'artwork'), false);
    assert.equal(results.length, 0);
});

test('starting the private reader and browsing persisted TMDB details uses no provider requests', async t => {
    let external = 0;
    t.mock.method(globalThis, 'fetch', () => { external++; throw new Error('Reader attempted an outbound fetch.'); });
    const app = express();
    const client = {
        async query(sql) {
            if (sql.includes('catalogue.series s')) return { rows: [{
                id: 63351, name: 'Narcos', metadata: { originCountries: ['US'] }, vote_count: 21, vote_average: 8,
            }] };
            if (sql.includes('artwork_links')) return { rows: [] };
            throw new Error('Unexpected reader query');
        },
    };
    app.use('/api/tmdb', createTmdbRouter({ client }));
    const server = await new Promise(resolve => {
        const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
    });
    t.after(() => new Promise(resolve => server.close(resolve)));
    assert.equal(external, 0);
    const item = await new Promise((resolve, reject) => {
        get(`http://127.0.0.1:${server.address().port}/api/tmdb/series/63351`, response => {
            response.setEncoding('utf8');
            let body = '';
            response.on('data', chunk => { body += chunk; });
            response.on('end', () => resolve({ status: response.statusCode, data: JSON.parse(body) }));
        }).on('error', reject);
    });
    assert.equal(item.status, 200);
    assert.deepEqual(item.data.ratings.tmdb, { averageRating: 8, numVotes: 21 });
    assert.equal(external, 0);
});
