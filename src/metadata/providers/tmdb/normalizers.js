import { TmdbError } from './errors.js';

export function normalizeText(value) {
    if (typeof value !== 'string') {
        return null;
    }

    const normalized = value.trim();

    return normalized.length > 0
        ? normalized
        : null;
}

export function normalizeDate(value) {
    if (
        typeof value !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
        value.startsWith('0000-')
    ) {
        return null;
    }

    const date = new Date(
        `${value}T00:00:00.000Z`
    );

    if (!Number.isFinite(date.getTime())) {
        return null;
    }

    if (
        date.toISOString().slice(0, 10) !== value
    ) {
        return null;
    }

    return value;
}

export function normalizeNonNegativeInteger(value) {
    if (
        !Number.isSafeInteger(value) ||
        value < 0
    ) {
        return null;
    }

    return value;
}

export function normalizePositiveInteger(value) {
    if (
        !Number.isSafeInteger(value) ||
        value <= 0
    ) {
        return null;
    }

    return value;
}

export function normalizeBoolean(value) {
    return typeof value === 'boolean'
        ? value
        : null;
}

export function normalizeStringArray(value) {
    if (!Array.isArray(value)) {
        return [];
    }

    const normalized = value
        .map(normalizeText)
        .filter((item) => item !== null);

    return [...new Set(normalized)];
}

function normalizeObjectPropertyArray(
    value,
    property
) {
    if (!Array.isArray(value)) {
        return [];
    }

    return normalizeStringArray(
        value.map((item) => item?.[property])
    );
}

export function normalizeRating(value) {
    if (
        typeof value !== "number" ||
        !Number.isFinite(value) ||
        value < 0 ||
        value > 10
    ) {
        return null;
    }

    return value;
}

export function normalizeVoteCount(value) {
    if (
        !Number.isSafeInteger(value) ||
        value < 0 ||
        value > 2147483647
    ) {
        return null;
    }

    return value;
}

export function normalizeSeries(data) {
    if (
        data === null ||
        typeof data !== 'object' ||
        Array.isArray(data)
    ) {
        throw new TmdbError(
            'Invalid TMDB series metadata.',
            {
                code: 'INVALID_RESPONSE'
            }
        );
    }

    const providerId = normalizePositiveInteger(
        data.id
    );

    const name = normalizeText(data.name);

    if (providerId === null || name === null) {
        throw new TmdbError(
            'TMDB series identifier and name are required.',
            {
                code: 'INVALID_RESPONSE'
            }
        );
    }

    return {
        provider: 'tmdb',
        providerId,
        name,
        adult: normalizeBoolean(data.adult),
        originalName: normalizeText(data.original_name),
        overview: normalizeText(data.overview),
        originalLanguage: normalizeText(data.original_language),

        originCountries: normalizeStringArray(
            data.origin_country
        ),

        productionCountries: normalizeObjectPropertyArray(
            data.production_countries,
            'iso_3166_1'
        ),

        spokenLanguages: normalizeObjectPropertyArray(
            data.spoken_languages,
            'iso_639_1'
        ),

        firstAirDate: normalizeDate(data.first_air_date),
        lastAirDate: normalizeDate(data.last_air_date),
        status: normalizeText(data.status),
        type: normalizeText(data.type),
        inProduction: normalizeBoolean(data.in_production),

        seasonCount: normalizeNonNegativeInteger(
            data.number_of_seasons
        ),

        episodeCount: normalizeNonNegativeInteger(
            data.number_of_episodes
        ),

        genres: normalizeObjectPropertyArray(
            data.genres,
            'name'
        ),

        networks: normalizeObjectPropertyArray(
            data.networks,
            'name'
        ),

        creators: normalizeObjectPropertyArray(
            data.created_by,
            'name'
        ),

        averageRating:
            normalizeVoteCount(data.vote_count) > 0
                ? normalizeRating(data.vote_average)
                : null,

        numVotes: normalizeVoteCount(data.vote_count),

        posterPath: normalizeText(data.poster_path),
        backdropPath: normalizeText(data.backdrop_path)
    };
}

function normalizeOptionalVotes(data) {
    const numVotes = normalizeNonNegativeInteger(data.vote_count);
    return {
        numVotes,
        averageRating: numVotes === 0 ? null : normalizeRating(data.vote_average),
    };
}

export function normalizeSeason(
    data,
    seriesProviderId
) {
    if (
        normalizePositiveInteger(seriesProviderId) === null
    ) {
        throw new TmdbError(
            'Invalid parent series identifier.',
            {
                code: 'INVALID_TMDB_ID'
            }
        );
    }

    if (
        data === null ||
        typeof data !== 'object' ||
        Array.isArray(data)
    ) {
        throw new TmdbError(
            'Invalid TMDB season metadata.',
            {
                code: 'INVALID_RESPONSE'
            }
        );
    }

    const providerId = normalizePositiveInteger(
        data.id
    );

    const seasonNumber = normalizeNonNegativeInteger(
        data.season_number
    );

    if (
        providerId === null ||
        seasonNumber === null
    ) {
        throw new TmdbError(
            'TMDB season identifier and number are required.',
            {
                code: 'INVALID_RESPONSE'
            }
        );
    }

    const episodeCount =
        normalizeNonNegativeInteger(data.episode_count) ??
        (
            Array.isArray(data.episodes)
                ? data.episodes.length
                : null
        );

    return {
        provider: 'tmdb',
        providerId,
        seriesProviderId,
        seasonNumber,
        name: normalizeText(data.name),
        overview: normalizeText(data.overview),
        airDate: normalizeDate(data.air_date),
        posterPath: normalizeText(data.poster_path),
        ...normalizeOptionalVotes(data),
        episodeCount
    };
}

export function normalizeEpisode(
    data,
    seriesProviderId,
    seasonProviderId
) {
    if (
        normalizePositiveInteger(seriesProviderId) === null ||
        normalizePositiveInteger(seasonProviderId) === null
    ) {
        throw new TmdbError(
            'Invalid parent series or season identifier.',
            {
                code: 'INVALID_TMDB_ID'
            }
        );
    }

    if (
        data === null ||
        typeof data !== 'object' ||
        Array.isArray(data)
    ) {
        throw new TmdbError(
            'Invalid TMDB episode metadata.',
            {
                code: 'INVALID_RESPONSE'
            }
        );
    }

    const providerId = normalizePositiveInteger(
        data.id
    );

    const seasonNumber = normalizeNonNegativeInteger(
        data.season_number
    );

    const episodeNumber = normalizeNonNegativeInteger(
        data.episode_number
    );

    if (
        providerId === null ||
        seasonNumber === null ||
        episodeNumber === null
    ) {
        throw new TmdbError(
            'TMDB episode identifier, season number and episode number are required.',
            {
                code: 'INVALID_RESPONSE'
            }
        );
    }

    return {
        provider: 'tmdb',
        providerId,
        seriesProviderId,
        seasonProviderId,
        seasonNumber,
        episodeNumber,
        name: normalizeText(data.name),
        overview: normalizeText(data.overview),
        airDate: normalizeDate(data.air_date),
        runtimeMinutes: normalizePositiveInteger(
            data.runtime
        ),
        ...normalizeOptionalVotes(data)
    };
}
