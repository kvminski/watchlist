import { getJson } from './client.js';

export const tmdbPreview = import.meta.env.VITE_WATCHLIST_TMDB_PREVIEW === 'true';

export function getTmdbRanking(ranking, { limit, offset = 0, signal }) {
    const params = new URLSearchParams({ limit, offset });
    return getJson(`/tmdb/rankings/${encodeURIComponent(ranking)}?${params}`, { signal });
}

export function getTmdbDetails(id, { signal }) {
    return getJson(`/tmdb/series/${encodeURIComponent(id)}`, { signal });
}

export function getTmdbSeasonCollection(id, { signal }) {
    return getJson(`/tmdb/series/${encodeURIComponent(id)}/seasons`, { signal });
}

export function getTmdbSeason(id, season, { signal }) {
    return getJson(`/tmdb/series/${encodeURIComponent(id)}/seasons/${season}`, { signal });
}

export function getSeriesDestination(item) {
    return item.tmdb_id ? `/series/tmdb/${item.tmdb_id}` : `/series/${encodeURIComponent(item.imdb_id)}`;
}

export function searchTmdb(q, { page = 1, limit = 20, signal } = {}) {
    return getJson(`/tmdb/search?${new URLSearchParams({ q, page, limit })}`, { signal });
}
