import { getRanking } from '../../ranking/queries.js';

import {
    CATALOGUE_LIMITS,
    POC_CONFIG
} from './config.js';

async function loadRanking(ranking, limit, client, allowShortRanking) {
    const items = [];

    let queryCount = 0;

    for (
        let offset = 0;
        offset < limit;
        offset += POC_CONFIG.rankingPageSize
    ) {
        const requestedLimit = Math.min(
            POC_CONFIG.rankingPageSize,
            limit - offset
        );

        const result = await getRanking(
            ranking,
            {
                limit: requestedLimit,
                offset
            },
            client
        );

        queryCount++;

        const expectedCount = allowShortRanking
            ? Math.min(requestedLimit, Math.max(0, result.totalCount - offset))
            : requestedLimit;

        if (
            result.ranking !== ranking ||
            result.limit !== requestedLimit ||
            result.offset !== offset ||
            !Array.isArray(result.items) ||
            result.items.length !== expectedCount
        ) {
            throw new Error(
                `Incomplete ranking page: ${ranking}, offset ${offset}.`
            );
        }

        items.push(...result.items);

        if (allowShortRanking && items.length >= result.totalCount) {
            break;
        }
    }

    const uniqueIds = new Set();

    for (const [index, item] of items.entries()) {
        if (
            typeof item.imdb_id !== 'string' ||
            !/^tt\d{7,}$/.test(item.imdb_id)
        ) {
            throw new Error(
                `Invalid IMDb identifier in ranking: ${ranking}.`
            );
        }

        if (item.rank !== index + 1) {
            throw new Error(
                `Invalid ranking position in ${ranking}.`
            );
        }

        if (uniqueIds.has(item.imdb_id)) {
            throw new Error(
                `Duplicate IMDb identifier in ranking: ${ranking}.`
            );
        }

        uniqueIds.add(item.imdb_id);
    }

    return {
        items,
        queryCount
    };
}

export async function buildCatalogue(
    client,
    { overallLimit = CATALOGUE_LIMITS.overall, additionalLimits = {} } = {}
) {
    if (
        !client ||
        typeof client.query !== 'function'
    ) {
        throw new TypeError(
            'A database client is required.'
        );
    }

    const rankings = new Map();
    const catalogue = new Map();

    let queryCount = 0;
    let totalEntries = 0;

    const rankingLimits = { ...CATALOGUE_LIMITS, overall: overallLimit, ...additionalLimits };

    for (
        const [ranking, limit]
        of Object.entries(rankingLimits)
    ) {
        const result = await loadRanking(
            ranking,
            limit,
            client,
            Object.hasOwn(additionalLimits, ranking)
        );

        rankings.set(
            ranking,
            result.items
        );

        queryCount += result.queryCount;
        totalEntries += result.items.length;

        for (const item of result.items) {
            if (!catalogue.has(item.imdb_id)) {
                const {
                    rank,
                    ...title
                } = item;

                catalogue.set(item.imdb_id, {
                    ...title,
                    memberships: []
                });
            }

            catalogue.get(
                item.imdb_id
            ).memberships.push({
                ranking,
                rank: item.rank
            });
        }
    }

    const titles = [...catalogue.values()];

    return {
        rankings,
        titles,
        statistics: {
            rankingCount: rankings.size,
            queryCount,
            totalEntries,
            uniqueTitles: titles.length,
            duplicateEntries:
                totalEntries - titles.length,
            totalSeasons: titles.reduce(
                (sum, title) =>
                    sum + title.season_count,
                0
            ),
            totalEpisodes: titles.reduce(
                (sum, title) =>
                    sum + title.episode_count,
                0
            )
        }
    };
}
