import { isDeepStrictEqual } from "node:util";

import { withTransaction } from "./transaction.js";
import * as repositories from "../repositories/index.js";

function validateFetchedAt(value) {
    if (
        !(value instanceof Date) ||
        !Number.isFinite(value.getTime())
    ) {
        throw new TypeError("Invalid metadata fetch timestamp");
    }
}

function validateCollection(value) {
    if (!Array.isArray(value)) {
        throw new TypeError("Invalid metadata collection");
    }
}

function assertUnique(items, property) {
    const values = items.map(item => item[property]);

    if (new Set(values).size !== values.length) {
        throw new Error(`Duplicate metadata ${property}`);
    }
}

function assertFresh(existing, fetchedAt) {
    if (
        existing &&
        new Date(existing.fetched_at).getTime() >
            fetchedAt.getTime()
    ) {
        throw new Error("Stale metadata snapshot");
    }
}

function comparableMetadata(record) {
    const {
        created_at,
        updated_at,
        fetched_at,
        ...metadata
    } = record;

    return metadata;
}

function recordChange(statistics, previous, current) {
    if (!previous) {
        statistics.inserted++;
    } else if (
        !isDeepStrictEqual(
            comparableMetadata(previous),
            comparableMetadata(current)
        )
    ) {
        statistics.updated++;
    } else {
        statistics.unchanged++;
    }
}

function createStatistics() {
    return {
        inserted: 0,
        updated: 0,
        unchanged: 0,
    };
}

async function saveArtwork(
    client,
    mappingId,
    expectedRevision,
    ownerId,
    artworkType,
    providerPath,
    statistics
) {
    // Preserve existing artwork when no path is available.
    if (providerPath === null || providerPath === undefined) {
        statistics.missing++;
        return;
    }

    await repositories.artwork.saveArtworkReference(
        client,
        mappingId,
        expectedRevision,
        ownerId,
        artworkType,
        providerPath
    );

    statistics.registered++;
}

export async function persistSeriesSnapshot(
    mappingId,
    expectedRevision,
    {
        series,
        seasons = [],
        fetchedAt,
        language = "en-US",
    },
    { database } = {}
) {
    validateFetchedAt(fetchedAt);
    validateCollection(seasons);

    assertUnique(
        seasons.map(item => item.season),
        "providerId"
    );

    assertUnique(
        seasons.map(item => item.season),
        "seasonNumber"
    );

    for (const item of seasons) {
        validateFetchedAt(item.fetchedAt);
        validateCollection(item.episodes);

        assertUnique(item.episodes, "providerId");
        assertUnique(item.episodes, "episodeNumber");
    }

    return withTransaction(async client => {
        const statistics = {
            series: createStatistics(),
            seasons: createStatistics(),
            episodes: createStatistics(),
            artwork: {
                registered: 0,
                missing: 0,
            },
        };

        // Serialize writes for the same series mapping.
        const { rows: [mapping] } = await client.query(`
            SELECT *
            FROM series_provider_mappings
            WHERE id = $1
            FOR UPDATE
        `, [mappingId]);

        if (!mapping) {
            throw new Error("Series mapping not found");
        }

        if (
            String(mapping.revision) !==
            String(expectedRevision)
        ) {
            throw new Error("Series mapping revision conflict");
        }

        const previousSeries =
            await repositories.series.getSeriesMetadata(
                client, mappingId
            );

        assertFresh(previousSeries, fetchedAt);

        const savedSeries =
            await repositories.series.saveSeriesMetadata(
                client,
                mappingId,
                expectedRevision,
                series,
                { fetchedAt, language }
            );

        recordChange(
            statistics.series,
            previousSeries,
            savedSeries
        );

        await saveArtwork(
            client,
            mappingId,
            expectedRevision,
            mappingId,
            "series_poster",
            series.posterPath,
            statistics.artwork
        );

        await saveArtwork(
            client,
            mappingId,
            expectedRevision,
            mappingId,
            "series_backdrop",
            series.backdropPath,
            statistics.artwork
        );

        for (const item of seasons) {
            const {
                season,
                episodes,
                fetchedAt: seasonFetchedAt,
            } = item;

            const previousSeason =
                await repositories.seasons.getSeasonMetadata(
                    client,
                    mappingId,
                    season.seasonNumber
                );

            assertFresh(previousSeason, seasonFetchedAt);

            const savedSeason =
                await repositories.seasons.saveSeasonMetadata(
                    client,
                    mappingId,
                    expectedRevision,
                    season,
                    { fetchedAt: seasonFetchedAt }
                );

            recordChange(
                statistics.seasons,
                previousSeason,
                savedSeason
            );

            await saveArtwork(
                client,
                mappingId,
                expectedRevision,
                savedSeason.id,
                "season_poster",
                season.posterPath,
                statistics.artwork
            );

            for (const episode of episodes) {
                const previousEpisode =
                    await repositories.episodes.getEpisodeMetadata(
                        client,
                        savedSeason.id,
                        episode.episodeNumber
                    );

                assertFresh(
                    previousEpisode,
                    seasonFetchedAt
                );

                const savedEpisode =
                    await repositories.episodes.saveEpisodeMetadata(
                        client,
                        mappingId,
                        expectedRevision,
                        savedSeason.id,
                        episode,
                        { fetchedAt: seasonFetchedAt }
                    );

                recordChange(
                    statistics.episodes,
                    previousEpisode,
                    savedEpisode
                );

            }
        }

        return {
            mappingId: mapping.id,
            revision: mapping.revision,
            statistics,
        };
    }, database);
}

export { withTransaction };
export { repositories };

export async function finalizeSyncAttempt(
    {
        runId,
        mappingId,
        operation,
        attemptCount,
        status,
        outcome,
        errorCode = null,
        errorMessage = null,
        apiRequestCount = 0,
        artworkRequestCount = 0,
        downloadedBytes = 0,
    },
    { database } = {}
) {
    const outcomeCounters = {
        updated: "updatedCount",
        unchanged: "unchangedCount",
        skipped: "skippedCount",
        failed: "failedCount",
    };

    if (!Object.hasOwn(outcomeCounters, outcome)) {
        throw new TypeError("Invalid synchronization outcome");
    }

    if (
        (status === "completed" && outcome === "failed") ||
        (status !== "completed" && outcome !== "failed")
    ) {
        throw new Error("Synchronization outcome mismatch");
    }

    return withTransaction(async client => {
        const state =
            await repositories.synchronization.finishSyncAttempt(
                client,
                runId,
                mappingId,
                operation,
                attemptCount,
                status,
                { errorCode, errorMessage }
            );

        const run =
            await repositories.synchronization.recordSyncProgress(
                client,
                runId,
                {
                    [outcomeCounters[outcome]]: 1,
                    apiRequestCount,
                    artworkRequestCount,
                    downloadedBytes,
                }
            );

        return { state, run };
    }, database);
}
