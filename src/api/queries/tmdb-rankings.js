import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { hasRankingStructure } from '../../../shared/ranking-categories.js';
import { getTmdbSeries } from './tmdb.js';

export async function loadPrivateRankings(path) {
    const data = JSON.parse(await readFile(path, 'utf8'));
    const snapshot = { format: data.format, algorithm: data.algorithm, rankings: data.rankings };
    if (snapshot.format !== 1 || createHash('sha256').update(JSON.stringify(snapshot)).digest('hex') !== data.digest) {
        throw new Error('Invalid private ranking snapshot digest.');
    }
    if (!hasRankingStructure(data.rankings) || Object.values(data.rankings).some(slots =>
        slots.some(({ tmdb_id: id }) => id !== null && (!Number.isInteger(id) || id <= 0 || id > 2147483647)),
    )) throw new Error('Invalid private ranking snapshot membership.');
    return { digest: data.digest, rankings: data.rankings };
}

export async function getPrivateRanking(snapshot, ranking, limit, offset, client) {
    const slots = snapshot.rankings[ranking];
    const page = slots.slice(offset, offset + limit);
    const ids = [...new Set(page.map(row => row.tmdb_id).filter(id => id !== null))];
    const series = await getTmdbSeries(ids, client);
    return {
        ranking, totalCount: slots.length, limit, offset, snapshot: snapshot.digest,
        items: page.map(slot => {
            const item = series.get(slot.tmdb_id);
            const base = { rank: slot.rank, ranking_score: slot.score, tmdb_id: item?.tmdbId ?? null, unavailable: !item };
            if (!item) return base;
            return {
                ...base, primary_title: item.primaryTitle, original_title: item.originalTitle,
                start_year: item.startYear, end_year: item.endYear, season_count: item.seasonCount,
                episode_count: item.episodeCount, num_votes: item.ratings.tmdb?.numVotes ?? null,
                metadata: { provider: 'tmdb', originCountries: item.metadata.originCountries, rating: item.ratings.tmdb },
                artwork: item.artwork,
            };
        }),
    };
}
