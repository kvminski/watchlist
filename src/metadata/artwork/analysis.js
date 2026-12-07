
import {
    ARTWORK_TYPES,
    ARTWORK_VARIANTS,
} from "./config.js";

import {
    validateArtworkUrl,
} from "./client.js";

import {
    buildArtworkUrl,
} from "./plan.js";

export const CATALOGUE_PROJECTION = Object.freeze({
    series_poster: 678,
    series_backdrop: 678,
    season_poster: 2792,
});

const SCENARIOS = Object.freeze({
    postersOnly: Object.freeze([
        ARTWORK_TYPES.SERIES_POSTER,
    ]),

    seriesArtwork: Object.freeze([
        ARTWORK_TYPES.SERIES_POSTER,
        ARTWORK_TYPES.SERIES_BACKDROP,
    ]),

    seasonArtwork: Object.freeze([
        ARTWORK_TYPES.SERIES_POSTER,
        ARTWORK_TYPES.SERIES_BACKDROP,
        ARTWORK_TYPES.SEASON_POSTER,
    ]),

    completeArtwork: Object.freeze([
        ARTWORK_TYPES.SERIES_POSTER,
        ARTWORK_TYPES.SERIES_BACKDROP,
        ARTWORK_TYPES.SEASON_POSTER,
    ]),
});

function validateNumericValues(values) {
    if (
        !Array.isArray(values) ||
        values.some(value =>
            !Number.isFinite(value) || value < 0
        )
    ) {
        throw new TypeError("Invalid statistical values.");
    }
}

function interpolatePercentile(sorted, percentile) {
    if (sorted.length === 0) {
        return null;
    }

    const position =
        (sorted.length - 1) * percentile / 100;

    const lower = Math.floor(position);
    const upper = Math.ceil(position);
    const fraction = position - lower;

    return sorted[lower] +
        (sorted[upper] - sorted[lower]) * fraction;
}

export function calculatePercentile(values, percentile) {
    validateNumericValues(values);

    if (
        !Number.isFinite(percentile) ||
        percentile < 0 ||
        percentile > 100
    ) {
        throw new RangeError("Invalid percentile.");
    }

    const sorted = [...values].sort((a, b) => a - b);

    return interpolatePercentile(sorted, percentile);
}

export function summarizeValues(values) {
    validateNumericValues(values);

    const count = values.length;

    if (count === 0) {
        return {
            count: 0,
            total: 0,
            min: null,
            max: null,
            mean: null,
            median: null,
            p90: null,
            p95: null,
            standardDeviation: null,
        };
    }

    const sorted = [...values].sort((a, b) => a - b);

    const total = sorted.reduce(
        (sum, value) => sum + value,
        0
    );

    const mean = total / count;

    const variance = sorted.reduce(
        (sum, value) =>
            sum + (value - mean) ** 2,
        0
    ) / count;

    return {
        count,
        total,
        min: sorted[0],
        max: sorted[count - 1],
        mean,
        median: interpolatePercentile(sorted, 50),
        p90: interpolatePercentile(sorted, 90),
        p95: interpolatePercentile(sorted, 95),
        standardDeviation: Math.sqrt(variance),
    };
}

function isPositiveInteger(value) {
    return Number.isSafeInteger(value) && value > 0;
}

function validateMeasurement(measurement) {
    if (
        !measurement ||
        typeof measurement !== "object" ||
        Array.isArray(measurement)
    ) {
        throw new TypeError("Invalid artwork measurement.");
    }

    validateArtworkUrl(measurement.url);

    if (
        !isPositiveInteger(measurement.sizeBytes) ||
        !isPositiveInteger(measurement.width) ||
        !isPositiveInteger(measurement.height) ||
        !Number.isSafeInteger(
            measurement.width * measurement.height
        ) ||
        !Number.isFinite(measurement.durationMs) ||
        measurement.durationMs < 0 ||
        !["jpeg", "png", "webp"].includes(
            measurement.format
        ) ||
        !Array.isArray(measurement.references) ||
        measurement.references.length === 0
    ) {
        throw new TypeError("Invalid artwork measurements.");
    }

    if (
        measurement.contentType !==
        `image/${measurement.format}`
    ) {
        throw new Error("Image content type mismatch.");
    }

    const referenceKeys = new Set();

    for (const reference of measurement.references) {
        if (
            !reference ||
            typeof reference !== "object" ||
            reference.provider !== "tmdb" ||
            typeof reference.imdbId !== "string" ||
            !/^tt\d{7,}$/.test(reference.imdbId) ||
            !isPositiveInteger(reference.seriesProviderId) ||
            !isPositiveInteger(reference.entityProviderId)
        ) {
            throw new TypeError("Invalid artwork reference.");
        }

        const expectedUrl = buildArtworkUrl(
            reference.type,
            reference.variant,
            reference.path
        );

        if (expectedUrl !== measurement.url) {
            throw new Error("Artwork reference URL mismatch.");
        }

        const key = JSON.stringify([
            reference.provider,
            reference.imdbId,
            reference.seriesProviderId,
            reference.entityProviderId,
            reference.type,
            reference.seasonNumber,
            reference.episodeNumber,
            reference.variant,
        ]);

        if (referenceKeys.has(key)) {
            throw new Error("Duplicate artwork reference.");
        }

        referenceKeys.add(key);
    }
}

function createGroups() {
    return Object.fromEntries(
        Object.entries(ARTWORK_VARIANTS).map(
            ([type, variants]) => [
                type,
                Object.fromEntries(
                    variants.map(variant => [variant, []])
                ),
            ]
        )
    );
}

function summarizeMeasurements(measurements) {
    const formatCounts = {
        jpeg: 0,
        png: 0,
        webp: 0,
    };

    for (const measurement of measurements) {
        formatCounts[measurement.format] += 1;
    }

    return {
        count: measurements.length,

        sizeBytes: summarizeValues(
            measurements.map(item => item.sizeBytes)
        ),

        durationMs: summarizeValues(
            measurements.map(item => item.durationMs)
        ),

        width: summarizeValues(
            measurements.map(item => item.width)
        ),

        height: summarizeValues(
            measurements.map(item => item.height)
        ),

        pixelCount: summarizeValues(
            measurements.map(
                item => item.width * item.height
            )
        ),

        bytesPerPixel: summarizeValues(
            measurements.map(
                item => item.sizeBytes /
                    (item.width * item.height)
            )
        ),

        formatCounts,
    };
}

export function analyzeArtworkMeasurements(measurements) {
    if (!Array.isArray(measurements)) {
        throw new TypeError(
            "Artwork measurements must be an array."
        );
    }

    const groups = createGroups();
    const seenUrls = new Set();

    let logicalReferences = 0;
    let logicalBytes = 0;

    for (const measurement of measurements) {
        validateMeasurement(measurement);

        if (seenUrls.has(measurement.url)) {
            throw new Error("Duplicate artwork measurement.");
        }

        seenUrls.add(measurement.url);

        for (const reference of measurement.references) {
            groups[reference.type][reference.variant].push(
                measurement
            );

            logicalReferences += 1;
            logicalBytes += measurement.sizeBytes;
        }
    }

    const physical =
        summarizeMeasurements(measurements);

    const physicalBytes = physical.sizeBytes.total;

    const byTypeAndVariant = Object.fromEntries(
        Object.entries(groups).map(
            ([type, variants]) => [
                type,
                Object.fromEntries(
                    Object.entries(variants).map(
                        ([variant, items]) => [
                            variant,
                            summarizeMeasurements(items),
                        ]
                    )
                ),
            ]
        )
    );

    return {
        physical,
        byTypeAndVariant,

        deduplication: {
            physicalDownloads: measurements.length,
            logicalReferences,
            duplicateDownloadsAvoided:
                logicalReferences - measurements.length,
            physicalBytes,
            logicalBytes,
            bytesSaved: logicalBytes - physicalBytes,

            requestSavingsRate:
                logicalReferences === 0
                    ? 0
                    : 1 - measurements.length /
                        logicalReferences,

            byteSavingsRate:
                logicalBytes === 0
                    ? 0
                    : 1 - physicalBytes / logicalBytes,
        },
    };
}

export function projectArtworkStorage(
    analysis,
    {
        variants,
        counts = CATALOGUE_PROJECTION,
        reserveRate = 0.2,
    } = {}
) {
    if (
        !analysis?.byTypeAndVariant ||
        !variants ||
        typeof variants !== "object" ||
        !counts ||
        typeof counts !== "object"
    ) {
        throw new TypeError("Invalid projection inputs.");
    }

    if (
        !Number.isFinite(reserveRate) ||
        reserveRate < 0 ||
        reserveRate > 1
    ) {
        throw new RangeError("Invalid storage reserve.");
    }

    const categories = {};

    for (const type of Object.values(ARTWORK_TYPES)) {
        const variant = variants[type];
        const targetCount = counts[type];

        if (!ARTWORK_VARIANTS[type].includes(variant)) {
            throw new RangeError(
                `Invalid projection variant: ${type}.`
            );
        }

        if (
            !Number.isSafeInteger(targetCount) ||
            targetCount < 0
        ) {
            throw new RangeError(
                `Invalid projection count: ${type}.`
            );
        }

        const statistics =
            analysis.byTypeAndVariant[type]?.[variant]
                ?.sizeBytes;

        if (
            !statistics ||
            !Number.isSafeInteger(statistics.count) ||
            statistics.count < 0
        ) {
            throw new Error(
                `Missing projection statistics: ${type}.`
            );
        }

        const available = statistics.count > 0;

        if (
            available &&
            (
                !Number.isFinite(statistics.mean) ||
                statistics.mean <= 0 ||
                !Number.isFinite(statistics.p95) ||
                statistics.p95 <= 0
            )
        ) {
            throw new Error("Invalid projection statistics.");
        }

        const meanBytes = targetCount === 0
            ? 0
            : available
                ? Math.ceil(targetCount * statistics.mean)
                : null;

        const p95Bytes = targetCount === 0
            ? 0
            : available
                ? Math.ceil(targetCount * statistics.p95)
                : null;

        categories[type] = {
            variant,
            targetCount,
            sampleCount: statistics.count,
            meanBytesPerImage:
                available ? statistics.mean : null,
            p95BytesPerImage:
                available ? statistics.p95 : null,
            estimatedBytes: meanBytes,
            p95ScenarioBytes: p95Bytes,

            estimatedBytesWithReserve:
                meanBytes === null
                    ? null
                    : Math.ceil(meanBytes * (1 + reserveRate)),
        };
    }

    const scenarios = {};

    for (const [name, types] of Object.entries(SCENARIOS)) {
        const items = types.map(type => categories[type]);

        const complete = items.every(
            item => item.estimatedBytes !== null
        );

        const targetCount = items.reduce(
            (sum, item) => sum + item.targetCount,
            0
        );

        const estimatedBytes = complete
            ? items.reduce(
                (sum, item) => sum + item.estimatedBytes,
                0
            )
            : null;

        const p95ScenarioBytes = complete
            ? items.reduce(
                (sum, item) => sum + item.p95ScenarioBytes,
                0
            )
            : null;

        scenarios[name] = {
            complete,
            targetCount,
            estimatedBytes,
            p95ScenarioBytes,

            estimatedBytesWithReserve:
                estimatedBytes === null
                    ? null
                    : Math.ceil(
                        estimatedBytes * (1 + reserveRate)
                    ),

            missingCategories: types.filter(
                type => categories[type].estimatedBytes === null
            ),
        };
    }

    return {
        reserveRate,
        categories,
        scenarios,
    };
}
