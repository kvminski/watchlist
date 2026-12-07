import { TARGET_CATALOGUE_SIZE } from './manifest.js';

// These are reserve criteria only. Visible rankings retain their configured thresholds.
export const RESERVE_VOTES = 25;
export const RESERVE_RATING = 7;
export const EXCLUDED_TMDB_GENRES = Object.freeze([16, 99, 10763, 10764, 10767]);

export function selectReserve(candidates, rankedIds, asOf) {
    const excludedGenres = new Set(EXCLUDED_TMDB_GENRES);
    const ranked = new Set(rankedIds);
    const eligible = candidates.filter(item =>
        Number.isSafeInteger(item.id) && item.id > 0 && item.id <= 2_147_483_647 &&
        !ranked.has(item.id) && item.adult === false &&
        typeof item.name === 'string' && Boolean(item.name.trim()) &&
        typeof item.first_air_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(item.first_air_date) &&
        item.first_air_date <= asOf &&
        Array.isArray(item.genre_ids) && !item.genre_ids.some(id => excludedGenres.has(id)) &&
        Number.isInteger(item.vote_count) && item.vote_count >= RESERVE_VOTES &&
        Number.isFinite(item.vote_average) && item.vote_average >= RESERVE_RATING && item.vote_average <= 10
    );
    eligible.sort((a, b) => b.vote_count - a.vote_count || b.vote_average - a.vote_average || a.id - b.id);
    return [...new Set(eligible.map(item => item.id))].slice(0, Math.max(0, TARGET_CATALOGUE_SIZE - ranked.size));
}
