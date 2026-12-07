import pool from '../../db.js';

const artworkFields = `
    l.kind, f.content_hash, f.width, f.height
`;

function artworkByOwner(rows, key) {
    const owners = new Map();
    for (const row of rows) {
        if (!owners.has(row[key])) owners.set(row[key], {});
        const artwork = owners.get(row[key]);
        artwork[row.kind] ??= { url: `/api/tmdb/artwork/${row.content_hash}`, width: row.width, height: row.height };
    }
    return owners;
}

function rating(row) {
    const score = row.vote_average === null ? null : Number(row.vote_average);
    return Number.isFinite(score) && score >= 0 && score <= 10 && row.vote_count > 0
        ? { averageRating: score, numVotes: row.vote_count } : null;
}

export async function getTmdbSeries(ids, client = pool) {
    if (!ids.length) return new Map();
    const { rows } = await client.query(`
        SELECT s.*, s.first_air_date::text AS first_date,
        counts.regular_seasons, counts.regular_episodes, counts.median_episode_runtime
        FROM tmdb_catalogue.series s
        CROSS JOIN LATERAL (
            SELECT count(DISTINCT season.id)::int AS regular_seasons, count(e.id)::int AS regular_episodes,
                percentile_disc(0.5) WITHIN GROUP (ORDER BY (e.metadata->>'runtimeMinutes')::int)
                FILTER (WHERE (e.metadata->>'runtimeMinutes')::int > 0) AS median_episode_runtime
            FROM tmdb_catalogue.seasons season LEFT JOIN tmdb_catalogue.episodes e ON e.season_id=season.id
            WHERE season.series_id=s.id AND season.season_number>0
        ) counts WHERE s.id=ANY($1::int[])
    `, [ids]);
    const art = await client.query(`
        SELECT l.series_id, ${artworkFields}
        FROM tmdb_catalogue.artwork_links l JOIN tmdb_catalogue.artwork_files f USING(content_hash)
        WHERE l.series_id = ANY($1::int[])
        ORDER BY l.variant = 'w342' OR l.variant = 'w780' DESC, l.id
    `, [ids]);
    const artwork = artworkByOwner(art.rows, 'series_id');
    return new Map(rows.map(row => {
        const { metadata } = row;
        return [row.id, {
            tmdbId: row.id, primaryTitle: row.name, originalTitle: metadata.originalName,
            titleType: metadata.type === 'Miniseries' ? 'tvMiniSeries' : metadata.type,
            firstAirDate: row.first_date, lastAirDate: metadata.lastAirDate,
            startYear: row.first_date ? Number(row.first_date.slice(0, 4)) : null,
            endYear: ['Ended', 'Canceled'].includes(metadata.status) && metadata.lastAirDate
                ? Number(metadata.lastAirDate.slice(0, 4)) : null,
            runtimeMinutes: metadata.runtimeMinutes ?? null,
            typicalEpisodeRuntimeMinutes: row.median_episode_runtime,
            seasonCount: row.regular_seasons, episodeCount: row.regular_episodes,
            reportedSeasonCount: metadata.seasonCount, reportedEpisodeCount: metadata.episodeCount,
            metadata, ratings: { tmdb: rating(row) }, artwork: artwork.get(row.id) ?? {},
        }];
    }));
}

export async function getTmdbSeasons(id, client = pool) {
    const { rows } = await client.query(`
        SELECT s.id, s.series_id, s.season_number, s.air_date::text AS air_date, s.metadata,
            (SELECT count(*)::int FROM tmdb_catalogue.episodes e WHERE e.season_id=s.id) AS available_episodes
        FROM tmdb_catalogue.seasons s WHERE s.series_id=$1 ORDER BY s.season_number
    `, [id]);
    const art = await client.query(`
        SELECT l.season_id, ${artworkFields} FROM tmdb_catalogue.artwork_links l
        JOIN tmdb_catalogue.artwork_files f USING(content_hash)
        WHERE l.season_id = ANY($1::int[]) ORDER BY l.variant='w185' DESC,l.id
    `, [rows.map(row => row.id)]);
    const artwork = artworkByOwner(art.rows, 'season_id');
    return rows.map(row => ({
        id: row.id, seasonNumber: row.season_number, name: row.metadata.name,
        overview: row.metadata.overview, airDate: row.air_date, episodeCount: row.available_episodes,
        reportedEpisodeCount: row.metadata.episodeCount, artwork: artwork.get(row.id) ?? {},
    }));
}

export async function getTmdbEpisodes(seriesId, seasonNumber, client = pool) {
    const { rows:[season] } = await client.query(
        'SELECT id FROM tmdb_catalogue.seasons WHERE series_id=$1 AND season_number=$2', [seriesId, seasonNumber],
    );
    if (!season) return null;
    const { rows } = await client.query(`
        SELECT e.*, e.air_date::text AS air_date FROM tmdb_catalogue.episodes e
        WHERE season_id=$1 ORDER BY episode_number
    `, [season.id]);
    return {
        tmdbId: seriesId, id: season.id, seasonNumber, episodes: rows.map(row => ({
            id: row.id, episodeNumber: row.episode_number, name: row.metadata.name,
            overview: row.metadata.overview, airDate: row.air_date, runtimeMinutes: row.metadata.runtimeMinutes,
            tmdbRating: rating(row),
        })),
    };
}
