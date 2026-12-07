import { tmdbGet } from './client.js';
import { TmdbError } from './errors.js';

import {
    normalizeText,
    normalizeDate,
    normalizeStringArray,
    normalizeSeries,
    normalizeSeason,
    normalizeEpisode
} from './normalizers.js';

function validateImdbId(imdbId) {
    if (
        typeof imdbId !== 'string' ||
        !/^tt\d{7,}$/.test(imdbId)
    ) {
        throw new TmdbError(
            'Invalid IMDb title identifier.',
            {
                code: 'INVALID_IMDB_ID'
            }
        );
    }
}

function validateTmdbId(tmdbId) {
    if (
        !Number.isSafeInteger(tmdbId) ||
        tmdbId <= 0
    ) {
        throw new TmdbError(
            'Invalid TMDB identifier.',
            {
                code: 'INVALID_TMDB_ID'
            }
        );
    }
}

function validateSeasonNumber(seasonNumber) {
    if (
        !Number.isSafeInteger(seasonNumber) ||
        seasonNumber < 0
    ) {
        throw new TmdbError(
            'Invalid season number.',
            {
                code: 'INVALID_SEASON_NUMBER'
            }
        );
    }
}

function validateUniqueProperty(
    items,
    property
) {
    const values = items.map(
        (item) => item[property]
    );

    if (
        new Set(values).size !== values.length
    ) {
        throw new TmdbError(
            `Duplicate metadata property: ${property}.`,
            {
                code: 'INVALID_RESPONSE'
            }
        );
    }
}

export async function findByImdbId(imdbId, options) {
    validateImdbId(imdbId);

    const data = await tmdbGet(
        `find/${imdbId}`,
        {
            external_source: 'imdb_id'
        },
        options
    );

    if (
        !Array.isArray(data.tv_results) ||
        !data.tv_results.every(
            (series) =>
                series !== null &&
                typeof series === 'object' &&
                Number.isSafeInteger(series.id) &&
                series.id > 0
        )
    ) {
        throw new TmdbError(
            'TMDB returned invalid TV lookup results.',
            {
                code: 'INVALID_RESPONSE'
            }
        );
    }

    const candidates = data.tv_results.map(
        (series) => ({
            provider: 'tmdb',
            providerId: series.id,
            name: normalizeText(series.name),
            originalName: normalizeText(
                series.original_name
            ),
            originalLanguage: normalizeText(
                series.original_language
            ),
            originCountries: normalizeStringArray(
                series.origin_country
            ),
            firstAirDate: normalizeDate(
                series.first_air_date
            )
        })
    );

    validateUniqueProperty(
        candidates,
        'providerId'
    );

    return candidates;
}

export async function getSeriesDetails(tmdbId, options) {
    validateTmdbId(tmdbId);

    const data = await tmdbGet(
        `tv/${tmdbId}`, {}, options
    );

    if (
        data.id !== tmdbId ||
        !Array.isArray(data.seasons)
    ) {
        throw new TmdbError(
            'TMDB returned invalid TV series details.',
            {
                code: 'INVALID_RESPONSE'
            }
        );
    }

    const series = normalizeSeries(data);

    const seasons = data.seasons.map(
        (season) =>
            normalizeSeason(season, tmdbId)
    );

    validateUniqueProperty(
        seasons,
        'providerId'
    );

    validateUniqueProperty(
        seasons,
        'seasonNumber'
    );

    return {
        series,
        seasons
    };
}

export async function getSeasonDetails(
    tmdbId,
    seasonNumber,
    options
) {
    validateTmdbId(tmdbId);
    validateSeasonNumber(seasonNumber);

    const data = await tmdbGet(
        `tv/${tmdbId}/season/${seasonNumber}`, {}, options
    );

    if (
        data.season_number !== seasonNumber ||
        !Array.isArray(data.episodes)
    ) {
        throw new TmdbError(
            'TMDB returned invalid season details.',
            {
                code: 'INVALID_RESPONSE'
            }
        );
    }

    const season = normalizeSeason(
        data,
        tmdbId
    );

    const episodes = data.episodes.map(
        (episode) =>
            normalizeEpisode(
                episode,
                tmdbId,
                season.providerId
            )
    );

    for (const episode of episodes) {
        if (
            episode.seasonNumber !==
            season.seasonNumber
        ) {
            throw new TmdbError(
                'Episode season number does not match its parent season.',
                {
                    code: 'INVALID_RESPONSE'
                }
            );
        }
    }

    validateUniqueProperty(
        episodes,
        'providerId'
    );

    validateUniqueProperty(
        episodes,
        'episodeNumber'
    );

    return {
        season,
        episodes
    };
}

export const tmdbProvider = Object.freeze({
    name: 'tmdb',
    findByImdbId,
    getSeriesDetails,
    getSeasonDetails
});
