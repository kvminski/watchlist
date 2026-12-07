
import {
    loadMetadataConfig,
    SUPPORTED_METADATA_PROVIDERS,
} from "../config.js";

export const SYNC_OPERATIONS = Object.freeze([
    "matching",
    "metadata",
    "full",
]);

export const SYNC_LIMITS = Object.freeze({
    pilotSize: 10,
    maxSeries: 1000,
});

export const TARGETED_REQUEST_DELAY_MS = 2000;
const TARGETED_MAX_REQUESTS = 100;

export function parseRequestLimit(value) {
    if (value === undefined) {
        return undefined;
    }

    if (!/^[1-9]\d*$/.test(value)) {
        throw new Error("Invalid request limit");
    }

    return Number(value);
}

export function validateRequestLimit(maxRequests, imdbIds, ceiling) {
    if (maxRequests !== undefined && (
        imdbIds === undefined ||
        !Number.isSafeInteger(maxRequests) ||
        maxRequests < 1 ||
        maxRequests > ceiling
    )) {
        throw new Error("An explicit request limit requires exact IMDb IDs and a valid request count");
    }
}

export function validateSynchronizationIds(imdbIds, limit) {
    if (imdbIds === undefined) {
        return undefined;
    }

    if (
        !Array.isArray(imdbIds) ||
        imdbIds.length !== limit ||
        imdbIds.some(id => typeof id !== "string" || !/^tt[0-9]{7,20}$/.test(id)) ||
        new Set(imdbIds).size !== imdbIds.length
    ) {
        throw new Error("Invalid synchronization IMDb IDs");
    }

    return Object.freeze([...imdbIds]);
}

export function createSyncConfig(
    {
        provider = "tmdb",
        operation = "full",
        imdbIds,
        maxRequests,
        limit = imdbIds?.length ?? SYNC_LIMITS.pilotSize,
        dryRun = true,
        confirmed = false,
    } = {},
    env = process.env
) {
    const metadata = loadMetadataConfig(env);
    validateRequestLimit(maxRequests, imdbIds, TARGETED_MAX_REQUESTS);

    if (!SUPPORTED_METADATA_PROVIDERS.includes(provider)) {
        throw new Error("Unsupported synchronization provider");
    }

    if (!SYNC_OPERATIONS.includes(operation)) {
        throw new Error("Unsupported synchronization operation");
    }

    if (
        !Number.isSafeInteger(limit) ||
        limit < 1 ||
        limit > SYNC_LIMITS.maxSeries
    ) {
        throw new Error("Invalid synchronization limit");
    }

    if (
        typeof dryRun !== "boolean" ||
        typeof confirmed !== "boolean"
    ) {
        throw new TypeError("Invalid synchronization execution flags");
    }

    if (!dryRun) {
        if (!metadata.syncEnabled) {
            throw new Error("Metadata synchronization is disabled");
        }

        if (!confirmed) {
            throw new Error("Explicit synchronization confirmation required");
        }
    }

    return Object.freeze({
        ...metadata,
        provider,
        operation,
        limit,
        imdbIds: validateSynchronizationIds(imdbIds, limit),
        ...(imdbIds === undefined ? {} : {
            requestDelayMs: TARGETED_REQUEST_DELAY_MS,
            maxRequests: maxRequests ?? TARGETED_MAX_REQUESTS,
            stopOnRateLimit: true,
        }),
        ...(maxRequests === undefined ? {} : { maxRetries: 0 }),
        dryRun,
        confirmed,
    });
}
