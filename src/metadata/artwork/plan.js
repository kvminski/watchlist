
import {
    ARTWORK_TYPES,
    ARTWORK_VARIANTS,
    ARTWORK_CONFIG,
} from "./config.js";

const MAX_ARTWORK_RECORDS =
    ARTWORK_CONFIG.maxProductions *
    (3 + ARTWORK_CONFIG.maxEpisodesPerSeries);

export function validateArtworkPath(path) {
    if (
        typeof path !== "string" ||
        path.length > 255 ||
        !/^\/[a-zA-Z0-9_-]+\.(?:jpg|jpeg|png|webp)$/.test(path)
    ) {
        throw new TypeError("Invalid artwork path.");
    }

    return path;
}

export function buildArtworkUrl(type, variant, path) {
    if (!Object.hasOwn(ARTWORK_VARIANTS, type)) {
        throw new TypeError("Unsupported artwork type.");
    }

    if (!ARTWORK_VARIANTS[type].includes(variant)) {
        throw new RangeError("Unsupported artwork variant.");
    }

    validateArtworkPath(path);

    const url = new URL(
        `${variant}${path}`,
        ARTWORK_CONFIG.imageBaseUrl
    );

    if (
        url.protocol !== "https:" ||
        url.hostname !== "image.tmdb.org" ||
        url.port !== "" ||
        url.username !== "" ||
        url.password !== "" ||
        url.search !== "" ||
        url.hash !== "" ||
        !url.pathname.startsWith("/t/p/")
    ) {
        throw new Error("Unsafe artwork URL.");
    }

    return url.href;
}

function isPositiveInteger(value) {
    return Number.isSafeInteger(value) && value > 0;
}

function validateArtworkRecord(record) {
    if (
        !record ||
        typeof record !== "object" ||
        Array.isArray(record) ||
        record.provider !== ARTWORK_CONFIG.provider ||
        typeof record.imdbId !== "string" ||
        !/^tt\d{7,}$/.test(record.imdbId) ||
        !isPositiveInteger(record.seriesProviderId) ||
        !isPositiveInteger(record.entityProviderId) ||
        typeof record.title !== "string" ||
        !record.title.trim() ||
        !Object.hasOwn(ARTWORK_VARIANTS, record.type)
    ) {
        throw new TypeError("Invalid artwork record.");
    }

    validateArtworkPath(record.path);

    switch (record.type) {
        case ARTWORK_TYPES.SERIES_POSTER:
        case ARTWORK_TYPES.SERIES_BACKDROP:
            if (
                record.entityProviderId !== record.seriesProviderId ||
                record.seasonNumber !== null ||
                record.episodeNumber !== null
            ) {
                throw new Error("Invalid series artwork identity.");
            }
            break;

        case ARTWORK_TYPES.SEASON_POSTER:
            if (
                !isPositiveInteger(record.seasonNumber) ||
                record.episodeNumber !== null
            ) {
                throw new Error("Invalid season artwork identity.");
            }
            break;

    }
}

function createReferenceKey(record) {
    return JSON.stringify([
        record.provider,
        record.imdbId,
        record.seriesProviderId,
        record.entityProviderId,
        record.type,
        record.seasonNumber,
        record.episodeNumber,
    ]);
}

function validateRequestBudget(maxRequests) {
    if (
        !Number.isSafeInteger(maxRequests) ||
        maxRequests < 0 ||
        maxRequests > ARTWORK_CONFIG.maxArtworkRequests
    ) {
        throw new RangeError("Invalid artwork request budget.");
    }
}

export function buildArtworkDownloadPlan(
    records,
    { maxRequests } = {}
) {
    if (!Array.isArray(records)) {
        throw new TypeError("Artwork records must be an array.");
    }

    if (records.length > MAX_ARTWORK_RECORDS) {
        throw new RangeError("Artwork record limit exceeded.");
    }

    validateRequestBudget(maxRequests);

    const tasksByUrl = new Map();
    const referenceKeys = new Set();
    const uniquePaths = new Set();

    const typeCounts = Object.fromEntries(
        Object.values(ARTWORK_TYPES).map(type => [type, 0])
    );

    const variantCounts = Object.fromEntries(
        Object.entries(ARTWORK_VARIANTS).map(
            ([type, variants]) => [
                type,
                Object.fromEntries(
                    variants.map(variant => [variant, 0])
                ),
            ]
        )
    );

    let logicalRequests = 0;

    for (const record of records) {
        validateArtworkRecord(record);

        const referenceKey = createReferenceKey(record);

        if (referenceKeys.has(referenceKey)) {
            throw new Error("Duplicate artwork record identity.");
        }

        referenceKeys.add(referenceKey);
        uniquePaths.add(record.path);
        typeCounts[record.type] += 1;

        for (const variant of ARTWORK_VARIANTS[record.type]) {
            const url = buildArtworkUrl(
                record.type,
                variant,
                record.path
            );

            logicalRequests += 1;
            variantCounts[record.type][variant] += 1;

            let task = tasksByUrl.get(url);

            if (!task) {
                task = {
                    url,
                    provider: record.provider,
                    path: record.path,
                    variant,
                    references: [],
                };

                tasksByUrl.set(url, task);
            }

            task.references.push({
                ...record,
                variant,
            });
        }
    }

    const tasks = [...tasksByUrl.values()];

    if (tasks.length > maxRequests) {
        throw new RangeError(
            "Artwork download plan exceeds request budget."
        );
    }

    return {
        tasks,
        statistics: {
            inputRecords: records.length,
            uniquePaths: uniquePaths.size,
            logicalRequests,
            plannedRequests: tasks.length,
            duplicateRequestsAvoided:
                logicalRequests - tasks.length,
            deduplicationRate:
                logicalRequests === 0
                    ? 0
                    : (logicalRequests - tasks.length) /
                        logicalRequests,
            typeCounts,
            variantCounts,
            maxRequests,
        },
    };
}
