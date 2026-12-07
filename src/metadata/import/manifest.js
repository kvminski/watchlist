import { RANKING_CATEGORIES } from '../../../shared/ranking-categories.js';

// Keep acquisition order stable for the existing checkpoint format.
const order = ['allTimeBest', 'bestMiniseries', 'longRunningSeries', 'newReleases',
    'returningSeries', 'bestOfPoland', 'koreanDramas'];
const caps = new Map(RANKING_CATEGORIES.map(({ id, cap }) => [id, cap]));

export const rankingSlotCeiling = RANKING_CATEGORIES.reduce((sum, { cap }) => sum + cap, 0);

export const TARGET_CATALOGUE_SIZE = 4000;

function validId(id) {
    return Number.isSafeInteger(id) && id > 0 && id <= 2_147_483_647;
}

export function compileManifest(rankings, reserve = []) {
    if (!rankings || Object.keys(rankings).length !== RANKING_CATEGORIES.length) {
        throw new Error('Provide exactly the seven ranked TMDB ID lists.');
    }
    const unique = new Map();
    for (const ranking of order) {
        const cap = caps.get(ranking);
        const ids = rankings[ranking];
        if (!Array.isArray(ids) || !ids.length || ids.length > cap ||
            ids.some(id => !validId(id)) ||
            new Set(ids).size !== ids.length) {
            throw new Error(`Invalid ranked TMDB IDs for ${ranking}.`);
        }
        for (const [index, id] of ids.entries()) {
            if (!unique.has(id)) unique.set(id, { id, memberships: [] });
            unique.get(id).memberships.push({ ranking, rank: index + 1 });
        }
    }
    if (!Array.isArray(reserve) || reserve.some(id => !validId(id)) || new Set(reserve).size !== reserve.length) {
        throw new Error('Invalid reserve TMDB IDs.');
    }
    for (const id of reserve) {
        if (unique.size >= TARGET_CATALOGUE_SIZE) break;
        if (!unique.has(id)) unique.set(id, { id, memberships: [] });
    }
    return [...unique.values()];
}
