
import { buildCatalogue } from "../poc/catalogue.js";
import { selectSample } from "../poc/sample.js";
import { prepareSources } from "../poc/sources.js";
import { RANKING_PRESETS } from "../../ranking/config.js";

import { SYNC_LIMITS } from "./config.js";

const TARGETED_OVERALL_LIMIT = 1000;
const TARGETED_RANKING_LIMITS = Object.fromEntries(
    Object.entries(RANKING_PRESETS)
        .filter(([, preset]) => preset.cap !== undefined)
        .map(([ranking, preset]) => [ranking, preset.cap])
);

export function selectCatalogueTitles(catalogue, limit, imdbIds) {
    if (
        !Number.isSafeInteger(limit) ||
        limit < 1 ||
        limit > SYNC_LIMITS.maxSeries
    ) {
        throw new TypeError("Invalid catalogue selection limit");
    }

    if (
        !catalogue ||
        !Array.isArray(catalogue.titles) ||
        !(catalogue.rankings instanceof Map)
    ) {
        throw new TypeError("Invalid metadata catalogue");
    }

    if (imdbIds !== undefined) {
        const titlesById = new Map(
            catalogue.titles.map(title => [title.imdb_id, title])
        );

        return imdbIds.map(imdbId => {
            const title = titlesById.get(imdbId);

            if (!title) {
                throw new Error(`IMDb ID outside the synchronization catalogue: ${imdbId}`);
            }

            return title;
        });
    }

    if (limit >= catalogue.titles.length) {
        return [...catalogue.titles];
    }

    const sample = selectSample(catalogue.rankings);
    const groups = new Map();

    for (const item of sample) {
        const ranking = item.selectionRanking;

        if (!groups.has(ranking)) {
            groups.set(ranking, []);
        }

        groups.get(ranking).push(item);
    }

    const orderedSample = [];

    for (let index = 0; index < sample.length; index++) {
        for (const items of groups.values()) {
            if (items[index]) {
                orderedSample.push(items[index]);
            }
        }
    }

    const titlesById = new Map(
        catalogue.titles.map(title => [
            title.imdb_id,
            title,
        ])
    );

    const selected = new Map();

    for (const item of orderedSample) {
        const title = titlesById.get(item.imdb_id);

        if (!title) {
            throw new Error("Sample title missing from catalogue");
        }

        selected.set(title.imdb_id, title);

        if (selected.size === limit) {
            return [...selected.values()];
        }
    }

    for (const title of catalogue.titles) {
        selected.set(title.imdb_id, title);

        if (selected.size === limit) {
            break;
        }
    }

    return [...selected.values()];
}

export async function prepareSyncCatalogue(client, config) {
    const catalogue = await buildCatalogue(client, {
        overallLimit: config.imdbIds === undefined ? undefined : TARGETED_OVERALL_LIMIT,
        additionalLimits: config.imdbIds === undefined ? undefined : TARGETED_RANKING_LIMITS,
    });

    const selected = selectCatalogueTitles(
        catalogue,
        config.limit,
        config.imdbIds
    );

    const sources = await prepareSources(
        client,
        selected.map(title => title.imdb_id)
    );

    const targets = selected.map((title, index) => ({
        title,
        source: sources[index],
    }));

    return {
        targets,

        statistics: {
            ...catalogue.statistics,

            requestedLimit: config.limit,
            selectedTitles: targets.length,

            selectedSeasons: selected.reduce(
                (sum, title) => sum + title.season_count,
                0
            ),

            selectedEpisodes: selected.reduce(
                (sum, title) => sum + title.episode_count,
                0
            ),
        },
    };
}
