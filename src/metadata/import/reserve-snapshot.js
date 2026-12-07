import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';

import { tmdbGet } from '../providers/tmdb/client.js';
import { EXCLUDED_TMDB_GENRES, RESERVE_RATING, RESERVE_VOTES, selectReserve } from './reserve.js';

const asOf = process.argv[2];
if (process.argv.length !== 3 || !/^\d{4}-\d{2}-\d{2}$/.test(asOf) ||
    !Number.isFinite(Date.parse(asOf)) || new Date(asOf).toISOString().slice(0, 10) !== asOf) {
    throw new Error('Provide a valid UTC cutoff date in YYYY-MM-DD format.');
}

const directory = new URL(`../../../data/tmdb-catalogue-candidates/${asOf}/`, import.meta.url);
await mkdir(directory, { recursive: true, mode: 0o700 });
const query = {
    include_adult: false,
    'first_air_date.lte': asOf,
    'vote_count.gte': RESERVE_VOTES,
    'vote_average.gte': RESERVE_RATING,
    without_genres: EXCLUDED_TMDB_GENRES.join(','),
    sort_by: 'vote_count.desc',
};
const hardPageLimit = 250;

async function cache(name, data) {
    const target = new URL(name, directory);
    const temporary = new URL(`${name}.${process.pid}.part`, directory);
    await writeFile(temporary, JSON.stringify(data), { mode: 0o600 });
    await rename(temporary, target);
}

async function getPage(page) {
    const name = `reserve-page-${page}.json`;
    try {
        return JSON.parse(await readFile(new URL(name, directory), 'utf8'));
    } catch (error) {
        if (error.code !== 'ENOENT') throw error;
    }
    const response = await tmdbGet('discover/tv', { ...query, page }, { rate: 5, maxAttempts: 3 });
    if (response.page !== page || !Array.isArray(response.results) ||
        !Number.isSafeInteger(response.total_pages) || response.total_pages < 1 ||
        response.total_pages > hardPageLimit) {
        throw new Error('Unexpected Discover page or query exceeds the bounded reserve scan.');
    }
    const snapshot = {
        page, total_pages: response.total_pages,
        results: response.results.map(({ id, adult, name, first_air_date, genre_ids, vote_count, vote_average }) =>
            ({ id, adult, name, first_air_date, genre_ids, vote_count, vote_average })),
    };
    await cache(name, snapshot);
    return snapshot;
}

try {
    const first = await getPage(1);
    const rows = [...first.results];
    for (let page = 2; page <= first.total_pages; page++) {
        const result = await getPage(page);
        rows.push(...result.results);
    }
    const uniqueEligible = selectReserve(rows, [], asOf);
    await cache('reserve-preview.json', {
        asOf,
        policy: query,
        completePages: first.total_pages,
        deduplicatedCandidateCount: new Set(rows.map(item => item.id)).size,
        candidates: uniqueEligible,
    });
    console.log(JSON.stringify({ completePages: first.total_pages, rows: rows.length, eligibleReservePreview: uniqueEligible.length }));
} catch (error) {
    console.error(`Reserve preview halted (${error.code ?? 'INVALID_DISCOVER_RESULT'}).`);
    process.exitCode = 1;
}
