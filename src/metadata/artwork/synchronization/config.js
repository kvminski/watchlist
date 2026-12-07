
import { resolve } from "node:path";

import { loadMetadataConfig } from "../../config.js";
import {
    TARGETED_REQUEST_DELAY_MS,
    validateRequestLimit,
    validateSynchronizationIds,
} from "../../synchronization/config.js";

import {
    ARTWORK_CONFIG,
    ARTWORK_TYPES,
} from "../config.js";

export const ARTWORK_SYNC_LIMITS = Object.freeze({
    pilotSize: 10,
    maxSeries: 1000,
    maxRequests: 100000,
    maxTotalBytes: 1024 ** 3,
    minFreeDiskBytes: 2 * 1024 ** 3,
});

export function createArtworkSyncConfig(
    {
        provider = "tmdb",
        imdbIds,
        maxRequests,
        limit = imdbIds?.length ?? ARTWORK_SYNC_LIMITS.pilotSize,
        types = Object.values(ARTWORK_TYPES),
        dryRun = true,
        confirmed = false,
        force = false,
    } = {},
    env = process.env
) {
    const metadata = loadMetadataConfig(env);
    validateRequestLimit(maxRequests, imdbIds, ARTWORK_SYNC_LIMITS.maxRequests);

    if (provider !== ARTWORK_CONFIG.provider) {
        throw new Error("Unsupported artwork provider");
    }

    if (
        !Number.isSafeInteger(limit) ||
        limit < 1 ||
        limit > ARTWORK_SYNC_LIMITS.maxSeries
    ) {
        throw new Error("Invalid artwork synchronization limit");
    }

    if (
        !Array.isArray(types) ||
        types.length === 0 ||
        types.some(type =>
            !Object.values(ARTWORK_TYPES).includes(type)
        ) ||
        new Set(types).size !== types.length
    ) {
        throw new Error("Invalid artwork types");
    }

    if (
        typeof dryRun !== "boolean" ||
        typeof confirmed !== "boolean" ||
        typeof force !== "boolean"
    ) {
        throw new TypeError("Invalid artwork execution flags");
    }

    if (!dryRun) {
        if (!metadata.syncEnabled) {
            throw new Error("Metadata synchronization is disabled");
        }

        if (!confirmed) {
            throw new Error("Explicit artwork confirmation required");
        }
    }

    return Object.freeze({
        ...metadata,
        provider,
        limit,
        imdbIds: validateSynchronizationIds(imdbIds, limit),
        types: Object.freeze([...types]),
        dryRun,
        confirmed,
        force,

        storageDir: resolve(metadata.artworkStorageDir),

        requestDelayMs: imdbIds === undefined ? ARTWORK_CONFIG.requestDelayMs : TARGETED_REQUEST_DELAY_MS,
        timeoutMs: ARTWORK_CONFIG.timeoutMs,
        maxImageBytes: ARTWORK_CONFIG.maxImageBytes,

        maxRequests: maxRequests ?? ARTWORK_SYNC_LIMITS.maxRequests,
        ...(maxRequests === undefined ? {} : { maxRetries: 0 }),
        maxTotalBytes: ARTWORK_SYNC_LIMITS.maxTotalBytes,
        minFreeDiskBytes: ARTWORK_SYNC_LIMITS.minFreeDiskBytes,

        maxConcurrentRequests: 1,
    });
}
