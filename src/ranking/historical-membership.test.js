import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getHistoricalMembership } from './historical-membership.js';
import { getRanking } from './queries.js';

test('curated historical queries validate and bind explicitly supplied IDs', async () => {
    const historicalMemberships = { bestOfPoland: ['tt99000011'] };
    const seen = [];
    await getRanking('bestOfPoland', { historicalMemberships }, {
        async query(sql, params) {
            assert.match(sql, /imdb_id = ANY/);
            seen.push(params.at(-1));
            return { rows: [{ algorithm_version: null, reference_rating: null, population_count: 0, total_count: 0, items: [] }] };
        },
    });
    assert.deepEqual(seen, [historicalMemberships.bestOfPoland]);
    await assert.rejects(getRanking('bestOfPoland', { historicalMemberships: {} }, {
        query() { assert.fail('Invalid input must not reach PostgreSQL'); },
    }), /Invalid private historical/);
});

test('historical membership file is explicit and validates duplicates', async () => {
    const previous = process.env.WATCHLIST_HISTORICAL_MEMBERSHIP_FILE;
    try {
        delete process.env.WATCHLIST_HISTORICAL_MEMBERSHIP_FILE;
        await assert.rejects(getHistoricalMembership('koreanDramas'), /Set WATCHLIST_HISTORICAL_MEMBERSHIP_FILE/);
        const dir = await mkdtemp(join(tmpdir(), 'watchlist-public-membership-'));
        const path = join(dir, 'membership.json');
        await writeFile(path, JSON.stringify({ koreanDramas: ['tt99000013'] }));
        process.env.WATCHLIST_HISTORICAL_MEMBERSHIP_FILE = path;
        assert.deepEqual(await getHistoricalMembership('koreanDramas'), ['tt99000013']);
        await assert.rejects(getHistoricalMembership('koreanDramas', {
            koreanDramas: ['tt99000013', 'tt99000013'],
        }), /Invalid private historical/);
    } finally {
        if (previous === undefined) delete process.env.WATCHLIST_HISTORICAL_MEMBERSHIP_FILE;
        else process.env.WATCHLIST_HISTORICAL_MEMBERSHIP_FILE = previous;
    }
});
