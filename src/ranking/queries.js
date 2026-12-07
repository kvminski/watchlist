import { getHistoricalMembership, HISTORICAL_CATEGORIES } from './historical-membership.js';
import pool from '../db.js';

import {
    RANKING_ALGORITHM_VERSION,
    RANKING_PRESETS,
} from './config.js';

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;

const SORT_ORDERS = Object.freeze({
    rankingScore: `
        ranking_score DESC,
        num_votes DESC,
        imdb_id ASC
    `,

    numVotes: `
        num_votes DESC,
        ranking_score DESC,
        imdb_id ASC
    `,
});

const CALENDAR_FILTERS = Object.freeze({
    seriesPremiere: 'AND start_year = $7::integer',
    seasonPremiere: `
        AND start_year < $7::integer
        AND EXISTS (
            SELECT 1
            FROM episodes e
            WHERE e.title_id = title_rankings.title_id
              AND e.is_active
              AND e.season_number >= 2
              AND e.episode_number = 1
              AND e.start_year = $7::integer
        )
    `,
});

function validatePagination(limit, offset) {
    if (
        !Number.isSafeInteger(limit)
        || limit < 1
        || limit > MAX_LIMIT
    ) {
        throw new RangeError(
            `limit must be an integer between 1 and ${MAX_LIMIT}.`
        );
    }

    if (
        !Number.isSafeInteger(offset)
        || offset < 0
    ) {
        throw new RangeError(
            'offset must be a non-negative safe integer.'
        );
    }
}

function getRankingPreset(ranking) {
    if (!Object.hasOwn(RANKING_PRESETS, ranking)) {
        throw new RangeError(
            `Unknown ranking: ${ranking}.`
        );
    }

    return RANKING_PRESETS[ranking];
}

export async function getRanking(
    ranking = 'overall',
    {
        limit = DEFAULT_LIMIT,
        offset = 0,
        historicalMemberships,
    } = {},
    client = pool
) {
    const preset = getRankingPreset(ranking);

    validatePagination(limit, offset);

    const imdbIds = HISTORICAL_CATEGORIES.includes(ranking)
        ? await getHistoricalMembership(ranking, historicalMemberships) : null;
    const sortOrder = SORT_ORDERS[preset.sortBy];

    const bounded = preset.cap !== undefined;
    const year = preset.calendarRule ? new Date().getUTCFullYear() : null;
    const totalSql = bounded ? 'LEAST(COUNT(*), $6::integer)' : 'COUNT(*)';
    const limitSql = bounded
        ? 'LEAST($4::integer, GREATEST($6::bigint - $5::bigint, 0))'
        : '$4::integer';
    const filterSql = `
        num_votes >= $1::integer
        AND season_count >= $2::integer
        AND (
            $3::text IS NULL
            OR title_type = $3::text
        )
        ${CALENDAR_FILTERS[preset.calendarRule] ?? ''}
        ${imdbIds ? 'AND imdb_id = ANY($7::text[])' : ''}
    `;

    const sql = `
        WITH reference AS (
            SELECT
                population_count,
                reference_rating,
                algorithm_version
            FROM title_rankings
            LIMIT 1
        ),
        total AS (
            SELECT ${totalSql} AS total_count
            FROM title_rankings
            WHERE ${filterSql}
        ),
        paginated_titles AS (
            SELECT
                title_id::text AS id,
                imdb_id,
                primary_title,
                original_title,
                title_type,
                start_year,
                end_year,
                average_rating,
                num_votes,
                season_count,
                episode_count,
                bayesian_rating,
                popularity_bonus,
                length_bonus,
                ranking_score
            FROM title_rankings
            WHERE ${filterSql}
            ORDER BY ${sortOrder}
            LIMIT ${limitSql}
            OFFSET $5::bigint
        ),
        ranked_titles AS (
            SELECT
                *,
                $5::bigint + ROW_NUMBER() OVER (
                    ORDER BY ${sortOrder}
                ) AS rank
            FROM paginated_titles
        )
        SELECT
            COALESCE(
                ref.population_count,
                0
            ) AS population_count,

            ref.reference_rating,

            ref.algorithm_version,

            total.total_count,

            COALESCE(
                (
                    SELECT JSONB_AGG(
                        TO_JSONB(r)
                        ORDER BY r.rank
                    )
                    FROM ranked_titles r
                ),
                '[]'::jsonb
            ) AS items

        FROM total
        LEFT JOIN reference ref ON TRUE;
    `;

    const parameters = [
        preset.minVotes,
        preset.minSeasons,
        preset.titleType,
        limit,
        offset,
    ];

    if (bounded) {
        parameters.push(preset.cap);
    }

    if (year !== null) {
        parameters.push(year);
    } else if (imdbIds) {
        parameters.push(imdbIds);
    }

    const { rows } = await client.query(
        sql,
        parameters
    );

    const result = rows[0];

    if (
        result.algorithm_version !== null
        && result.algorithm_version !== RANKING_ALGORITHM_VERSION
    ) {
        throw new Error(
            'Ranking algorithm version mismatch. '
            + `Expected ${RANKING_ALGORITHM_VERSION}, `
            + `received ${result.algorithm_version}.`
        );
    }

    return {
        ranking,

        algorithmVersion: RANKING_ALGORITHM_VERSION,

        referenceRating:
            result.reference_rating === null
                ? null
                : Number(result.reference_rating),

        populationCount: Number(
            result.population_count
        ),

        totalCount: Number(result.total_count),
        ...(year === null ? {} : { year }),

        limit,
        offset,

        items: result.items,
    };
}