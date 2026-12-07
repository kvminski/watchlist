import { readFile } from 'node:fs/promises';
import { RANKING_CATEGORIES } from '../../shared/ranking-categories.js';

export const HISTORICAL_CATEGORIES = Object.freeze(['bestOfPoland', 'koreanDramas']);

export async function getHistoricalMembership(category, input) {
    if (!HISTORICAL_CATEGORIES.includes(category)) throw new Error('Unsupported historical ranking category.');
    const { cap } = RANKING_CATEGORIES.find(({ id }) => id === category);
    if (input === undefined) {
        const path = process.env.WATCHLIST_HISTORICAL_MEMBERSHIP_FILE;
        if (!path) throw new Error('Set WATCHLIST_HISTORICAL_MEMBERSHIP_FILE for historical curated rankings.');
        input = JSON.parse(await readFile(path, 'utf8'));
    }

    const ids = input?.[category];
    if (!Array.isArray(ids) || !ids.length || ids.length > cap ||
        ids.some(id => typeof id !== 'string' || !/^tt[0-9]{7,20}$/.test(id)) ||
        new Set(ids).size !== ids.length) {
        throw new Error('Invalid private historical ranking membership.');
    }

    return ids;
}
