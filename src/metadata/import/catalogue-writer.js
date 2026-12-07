import { assertCatalogueOrigin } from '../catalogue-origin-policy.js';
import { ARTWORK_TYPES } from '../artwork/config.js';

const owners = Object.freeze({
    [ARTWORK_TYPES.SERIES_POSTER]: ['series_id', 'poster'],
    [ARTWORK_TYPES.SERIES_BACKDROP]: ['series_id', 'backdrop'],
    [ARTWORK_TYPES.SEASON_POSTER]: ['season_id', 'poster'],
});

function unpackRating(metadata) {
    return { vote_average: metadata.averageRating ?? null, vote_count: metadata.numVotes ?? null };
}

// Call within a transaction. The caller marks the staging checkpoint only after commit.
export async function publishSeries(client, { series, seasons, artwork, memberships, snapshot, fetchedAt }, { refresh = false } = {}) {
    const id = series.providerId;
    assertCatalogueOrigin(id, series.originCountries, { refresh });
    if (refresh) {
        const existing = await client.query('SELECT id FROM tmdb_catalogue.series WHERE id=$1 FOR UPDATE', [id]);
        if (existing.rowCount !== 1 || memberships.length) throw new Error('Refresh requires an existing series without ranking writes.');
    }
    const savedSeries = await client.query(`
        INSERT INTO tmdb_catalogue.series AS current
          (id, name, first_air_date, vote_average, vote_count, metadata, fetched_at)
        VALUES ($1, $2, $3, $4, $5, $6, $7)
        ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, first_air_date = EXCLUDED.first_air_date,
          vote_average = EXCLUDED.vote_average, vote_count = EXCLUDED.vote_count,
          metadata = EXCLUDED.metadata, fetched_at = EXCLUDED.fetched_at
        WHERE current.fetched_at <= EXCLUDED.fetched_at
    `, [id, series.name, series.firstAirDate, series.averageRating, series.numVotes, series, fetchedAt]);
    if (savedSeries.rowCount !== 1) throw new Error('Stale series data.');

    const seasonRows = seasons.map(({ season }) => ({
        id: season.providerId, series_id: season.seriesProviderId, season_number: season.seasonNumber,
        air_date: season.airDate, ...unpackRating(season), metadata: season,
    }));
    if (seasonRows.some(season => season.series_id !== id)) throw new Error('Season belongs to a different TMDB series.');
    const savedSeasons = await client.query(`
        INSERT INTO tmdb_catalogue.seasons AS current
          (id, series_id, season_number, air_date, vote_average, vote_count, metadata, fetched_at)
        SELECT incoming.*, $2
        FROM jsonb_to_recordset($1) AS incoming(id int, series_id int, season_number int,
          air_date date, vote_average numeric, vote_count int, metadata jsonb)
        ON CONFLICT (id) DO UPDATE SET air_date = EXCLUDED.air_date,
          vote_average = EXCLUDED.vote_average, vote_count = EXCLUDED.vote_count,
          metadata = EXCLUDED.metadata, fetched_at = EXCLUDED.fetched_at
        WHERE current.series_id = EXCLUDED.series_id AND current.season_number = EXCLUDED.season_number
          AND current.fetched_at <= EXCLUDED.fetched_at
    `, [JSON.stringify(seasonRows), fetchedAt]);
    if (savedSeasons.rowCount !== seasonRows.length) throw new Error('Stale season data or TMDB season identity conflict.');

    const episodeRows = seasons.flatMap(({ season, episodes }) => episodes.map(({ stillPath: _stillPath, ...episode }) => {
        if (episode.seriesProviderId !== id || episode.seasonProviderId !== season.providerId ||
            episode.seasonNumber !== season.seasonNumber) throw new Error('Episode belongs to a different TMDB season.');
        return {
            id: episode.providerId, season_id: episode.seasonProviderId, episode_number: episode.episodeNumber,
            air_date: episode.airDate, ...unpackRating(episode), metadata: episode,
        };
    }));
    const savedEpisodes = await client.query(`
        INSERT INTO tmdb_catalogue.episodes AS current
          (id, season_id, episode_number, air_date, vote_average, vote_count, metadata, fetched_at)
        SELECT incoming.*, $2
        FROM jsonb_to_recordset($1) AS incoming(id int, season_id int, episode_number int,
          air_date date, vote_average numeric, vote_count int, metadata jsonb)
        ON CONFLICT (id) DO UPDATE SET air_date = EXCLUDED.air_date,
          vote_average = EXCLUDED.vote_average, vote_count = EXCLUDED.vote_count,
          metadata = EXCLUDED.metadata, fetched_at = EXCLUDED.fetched_at
        WHERE current.season_id = EXCLUDED.season_id AND current.episode_number = EXCLUDED.episode_number
          AND current.fetched_at <= EXCLUDED.fetched_at
    `, [JSON.stringify(episodeRows), fetchedAt]);
    if (savedEpisodes.rowCount !== episodeRows.length) throw new Error('Stale episode data or TMDB episode identity conflict.');

    const ownerIds = {
        series_id: new Set([id]),
        season_id: new Set(seasonRows.map(row => row.id)),
    };
    for (const { input, result } of artwork) {
        if (input.type === 'episode_still') continue;
        const owner = Object.hasOwn(owners, input.type) ? owners[input.type] : null;
        if (!owner || !ownerIds[owner[0]].has(input.ownerId)) throw new Error('Artwork belongs to a different TMDB record.');
        const [column, kind] = owner;
        const hash = result.artwork === 'unavailable' ? null : result.content_hash;
        if (result.artwork !== 'unavailable') {
            await client.query(`
                INSERT INTO tmdb_catalogue.artwork_files
                  (content_hash, storage_root, storage_path, mime_type, size_bytes, width, height, verified_at)
                VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
                ON CONFLICT (content_hash) ${refresh && result.staging
                    ? 'DO UPDATE SET storage_root=EXCLUDED.storage_root, verified_at=EXCLUDED.verified_at WHERE artwork_files.storage_root<>EXCLUDED.storage_root'
                    : 'DO NOTHING'}
            `, [hash, result.staging ? 'catalogue' : 'existing', result.storage_path, result.mime_type,
                result.size_bytes, result.width, result.height, fetchedAt]);
        }
        await client.query(`
            INSERT INTO tmdb_catalogue.artwork_links (${column}, kind, variant, source_path, content_hash, state)
            VALUES ($1, $2, $3, $4, $5, $6)
            ON CONFLICT (${column}, kind, variant) WHERE ${column} IS NOT NULL DO UPDATE
            SET source_path = EXCLUDED.source_path, content_hash = EXCLUDED.content_hash, state = EXCLUDED.state
            ${refresh ? "WHERE EXCLUDED.state = 'verified' OR artwork_links.state <> 'verified'" : ''}
        `, [input.ownerId, kind, input.variant, input.path, hash, hash ? 'verified' : 'unavailable']);
    }

    if (memberships.length) {
        await client.query(`
            INSERT INTO tmdb_catalogue.ranking_snapshots (id, policy_version)
            VALUES ($1, $2) ON CONFLICT (id) DO NOTHING
        `, [snapshot.id, snapshot.policyVersion]);
        const savedRanks = await client.query(`
            INSERT INTO tmdb_catalogue.ranking_entries (snapshot_id, ranking, rank, series_id)
            SELECT $2, membership.ranking, membership.rank, $3
            FROM jsonb_to_recordset($1) AS membership(ranking text, rank int)
            ON CONFLICT (snapshot_id, ranking, rank) DO UPDATE SET series_id = EXCLUDED.series_id
            WHERE tmdb_catalogue.ranking_entries.series_id = EXCLUDED.series_id
        `, [JSON.stringify(memberships), snapshot.id, id]);
        if (savedRanks.rowCount !== memberships.length) throw new Error('Published ranking snapshot has a conflicting rank.');
    }
}
