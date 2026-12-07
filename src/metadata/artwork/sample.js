
import { setTimeout as delay } from "node:timers/promises";

import {
    ARTWORK_TYPES,
    ARTWORK_SAMPLE,
    ARTWORK_CONFIG,
} from "./config.js";

function validateSample(sample) {
    if (!Array.isArray(sample)) {
        throw new TypeError("Artwork sample must be an array.");
    }

    if (sample.length > ARTWORK_CONFIG.maxProductions) {
        throw new RangeError("Artwork sample exceeds production limit.");
    }

    const imdbIds = new Set();
    const providerIds = new Set();

    for (const item of sample) {
        if (
            !item ||
            typeof item.imdbId !== "string" ||
            !/^tt\d{7,}$/.test(item.imdbId) ||
            !Number.isSafeInteger(item.providerId) ||
            item.providerId <= 0 ||
            typeof item.title !== "string" ||
            !item.title.trim()
        ) {
            throw new TypeError("Invalid artwork sample production.");
        }

        if (
            imdbIds.has(item.imdbId) ||
            providerIds.has(item.providerId)
        ) {
            throw new Error("Duplicate artwork sample production.");
        }

        imdbIds.add(item.imdbId);
        providerIds.add(item.providerId);
    }
}

function validateProvider(provider) {
    if (
        !provider ||
        provider.name !== ARTWORK_CONFIG.provider ||
        typeof provider.getSeriesDetails !== "function" ||
        typeof provider.getSeasonDetails !== "function"
    ) {
        throw new TypeError("Invalid artwork metadata provider.");
    }
}

function validateOptions(requestDelayMs, maxRequests) {
    if (
        !Number.isSafeInteger(requestDelayMs) ||
        requestDelayMs < 0 ||
        requestDelayMs > 60000
    ) {
        throw new RangeError("Invalid artwork request delay.");
    }

    if (
        !Number.isSafeInteger(maxRequests) ||
        maxRequests < 0 ||
        maxRequests > ARTWORK_CONFIG.maxMetadataRequests
    ) {
        throw new RangeError("Invalid metadata request budget.");
    }
}

export function selectFirstRegularSeason(seasons) {
    if (!Array.isArray(seasons)) {
        throw new TypeError("Seasons must be an array.");
    }

    const seasonNumbers = new Set();

    for (const season of seasons) {
        if (
            !season ||
            !Number.isSafeInteger(season.seasonNumber) ||
            season.seasonNumber < 0
        ) {
            throw new TypeError("Invalid season number.");
        }

        if (seasonNumbers.has(season.seasonNumber)) {
            throw new Error("Duplicate season number.");
        }

        seasonNumbers.add(season.seasonNumber);
    }

    return seasons
        .filter(season => season.seasonNumber > 0)
        .sort((a, b) => a.seasonNumber - b.seasonNumber)[0] ?? null;
}

function validateSeriesDetails(details, source, providerName) {
    if (
        !details ||
        !details.series ||
        details.series.provider !== providerName ||
        details.series.providerId !== source.providerId ||
        !Array.isArray(details.seasons)
    ) {
        throw new Error("Invalid series metadata response.");
    }

    for (const season of details.seasons) {
        if (
            !season ||
            season.provider !== providerName ||
            season.seriesProviderId !== source.providerId ||
            !Number.isSafeInteger(season.providerId) ||
            season.providerId <= 0
        ) {
            throw new Error("Invalid season summary identity.");
        }
    }
}

function validateSeasonDetails(
    details,
    source,
    summary,
    providerName
) {
    if (
        !details ||
        !details.season ||
        details.season.provider !== providerName ||
        details.season.providerId !== summary.providerId ||
        details.season.seriesProviderId !== source.providerId ||
        details.season.seasonNumber !== summary.seasonNumber ||
        !Array.isArray(details.episodes)
    ) {
        throw new Error("Invalid season metadata response.");
    }

    const episodeIds = new Set();

    for (const episode of details.episodes) {
        if (
            !episode ||
            episode.provider !== providerName ||
            episode.seriesProviderId !== source.providerId ||
            episode.seasonProviderId !== summary.providerId ||
            episode.seasonNumber !== summary.seasonNumber ||
            !Number.isSafeInteger(episode.providerId) ||
            episode.providerId <= 0
        ) {
            throw new Error("Invalid episode metadata identity.");
        }

        if (episodeIds.has(episode.providerId)) {
            throw new Error("Duplicate episode provider identifier.");
        }

        episodeIds.add(episode.providerId);
    }
}

export async function collectArtworkSample(
    provider,
    {
        sample = ARTWORK_SAMPLE,
        requestDelayMs = ARTWORK_CONFIG.requestDelayMs,
        maxRequests,
    } = {}
) {
    validateSample(sample);
    validateProvider(provider);
    validateOptions(requestDelayMs, maxRequests);

    const maximumRequiredRequests = sample.length * 2;

    if (maximumRequiredRequests > maxRequests) {
        throw new RangeError(
            "Artwork sample exceeds metadata request budget."
        );
    }

    const records = [];

    const statistics = {
        requestedProductions: sample.length,
        collectedProductions: 0,
        collectedSeasons: 0,
        selectedEpisodes: 0,
        skippedProductionsWithoutRegularSeason: 0,
        metadataRequests: 0,
        missingPaths: 0,
        artworkCounts: Object.fromEntries(
            Object.values(ARTWORK_TYPES).map(type => [type, 0])
        ),
        missingPathCounts: Object.fromEntries(
            Object.values(ARTWORK_TYPES).map(type => [type, 0])
        ),
    };

    async function request(operation) {
        if (statistics.metadataRequests >= maxRequests) {
            throw new RangeError("Metadata request budget exhausted.");
        }

        if (statistics.metadataRequests > 0) {
            await delay(requestDelayMs);
        }

        statistics.metadataRequests += 1;

        return operation();
    }

    function addArtwork(
        source,
        type,
        path,
        entityProviderId,
        seasonNumber = null,
        episodeNumber = null
    ) {
        if (
            path === null ||
            path === undefined ||
            (typeof path === "string" && !path.trim())
        ) {
            statistics.missingPaths += 1;
            statistics.missingPathCounts[type] += 1;
            return;
        }

        if (typeof path !== "string") {
            throw new TypeError("Invalid artwork path.");
        }

        records.push({
            provider: provider.name,
            imdbId: source.imdbId,
            seriesProviderId: source.providerId,
            entityProviderId,
            title: source.title,
            type,
            path,
            seasonNumber,
            episodeNumber,
        });

        statistics.artworkCounts[type] += 1;
    }

    for (const source of sample) {
        const seriesDetails = await request(
            () => provider.getSeriesDetails(source.providerId)
        );

        validateSeriesDetails(
            seriesDetails,
            source,
            provider.name
        );

        const { series, seasons } = seriesDetails;

        addArtwork(
            source,
            ARTWORK_TYPES.SERIES_POSTER,
            series.posterPath,
            series.providerId
        );

        addArtwork(
            source,
            ARTWORK_TYPES.SERIES_BACKDROP,
            series.backdropPath,
            series.providerId
        );

        statistics.collectedProductions += 1;

        const summary = selectFirstRegularSeason(seasons);

        if (!summary) {
            statistics.skippedProductionsWithoutRegularSeason += 1;
            continue;
        }

        const seasonDetails = await request(
            () => provider.getSeasonDetails(
                source.providerId,
                summary.seasonNumber
            )
        );

        validateSeasonDetails(
            seasonDetails,
            source,
            summary,
            provider.name
        );

        const { season } = seasonDetails;

        statistics.collectedSeasons += 1;

        addArtwork(
            source,
            ARTWORK_TYPES.SEASON_POSTER,
            season.posterPath,
            season.providerId,
            season.seasonNumber
        );


    }

    return {
        records,
        statistics: {
            ...statistics,
            totalArtworkRecords: records.length,
        },
    };
}
