
import { setTimeout as sleep } from "node:timers/promises";
import { TmdbError } from "../providers/tmdb/errors.js";

export function parseRetryAfter(
    value,
    now = Date.now()
) {
    if (typeof value !== "string") {
        return null;
    }

    const normalized = value.trim();

    if (/^\d+$/.test(normalized)) {
        const milliseconds = Number(normalized) * 1000;

        return Number.isSafeInteger(milliseconds)
            ? milliseconds
            : null;
    }

    const timestamp = Date.parse(normalized);

    if (!Number.isFinite(timestamp)) {
        return null;
    }

    return Math.max(0, timestamp - now);
}

export function createRequestExecutor(
    config,
    {
        wait = sleep,
        now = Date.now,
    } = {}
) {
    let queue = Promise.resolve();
    let nextRequestAt = 0;
    let rateLimitError;

    const statistics = {
        requests: 0,
        retries: 0,
        successfulRequests: 0,
        failedRequests: 0,
        rateLimitResponses: 0,
    };

    async function execute(operation) {
        if (rateLimitError) {
            throw rateLimitError;
        }

        for (
            let attempt = 0;
            attempt <= config.maxRetries;
            attempt++
        ) {
            if (config.maxRequests !== undefined && statistics.requests >= config.maxRequests) {
                throw new Error("Metadata request budget exceeded");
            }

            const remainingDelay = Math.max(
                0,
                nextRequestAt - now()
            );

            if (remainingDelay > 0) {
                await wait(remainingDelay);
            }

            statistics.requests++;

            if (attempt > 0) {
                statistics.retries++;
            }

            try {
                const result = await operation();

                statistics.successfulRequests++;

                nextRequestAt =
                    now() + config.requestDelayMs;

                return result;
            } catch (error) {
                statistics.failedRequests++;

                nextRequestAt =
                    now() + config.requestDelayMs;

                if (error.statusCode === 429) {
                    statistics.rateLimitResponses++;

                    if (config.stopOnRateLimit) {
                        rateLimitError = error;
                        throw error;
                    }
                }

                if (
                    !(error instanceof TmdbError) ||
                    !error.retryable
                ) {
                    throw error;
                }

                const retryAfter = parseRetryAfter(
                    error.retryAfter,
                    now()
                );

                const backoff = Math.min(
                    config.maxRetryDelayMs,
                    config.retryBaseDelayMs *
                        config.retryBackoffFactor ** attempt
                );

                const delay = Math.max(
                    config.requestDelayMs,
                    backoff,
                    retryAfter ?? 0
                );

                nextRequestAt = now() + delay;

                if (
                    attempt === config.maxRetries ||
                    delay > config.maxRetryDelayMs
                ) {
                    throw error;
                }
            }
        }
    }

    function request(operation) {
        if (typeof operation !== "function") {
            throw new TypeError("Invalid request operation");
        }

        const result = queue.then(
            () => execute(operation)
        );

        queue = result.catch(() => {});

        return result;
    }

    return Object.freeze({
        request,

        getStatistics() {
            return Object.freeze({ ...statistics });
        },
    });
}
