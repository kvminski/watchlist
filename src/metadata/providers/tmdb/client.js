import { getSharedCoordinator } from '../../requests/coordinator.js';

import {
    TMDB_CONFIG,
    getTmdbAccessToken
} from './config.js';

import {
    TmdbError,
    createTmdbHttpError
} from './errors.js';

export function createTmdbClient({
    coordinator = getSharedCoordinator,
    getAccessToken = getTmdbAccessToken,
    fetchImpl = globalThis.fetch,
} = {}) {
    const pending = new Map();

    return async function tmdbGet(
        endpoint,
        params = {},
        options = {}
    ) {
        if (
            typeof endpoint !== 'string' ||
            !/^[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*$/.test(endpoint)
        ) {
            throw new TmdbError(
                'Invalid TMDB endpoint.',
                {
                    code: 'INVALID_ENDPOINT'
                }
            );
        }

        const url = new URL(
            endpoint,
            TMDB_CONFIG.baseUrl
        );

        url.searchParams.set(
            'language',
            TMDB_CONFIG.language
        );

        for (const [key, value] of Object.entries(params)) {
            if (value !== undefined && value !== null) {
                url.searchParams.set(key, String(value));
            }
        }

        url.searchParams.sort();
        const key = JSON.stringify([url.href, options.rate, options.maxAttempts]);
        if (options.signal || options.admissionSignal) return schedule();
        if (pending.has(key)) return pending.get(key);

        const result = schedule().finally(() => pending.delete(key));
        pending.set(key, result);
        return result;

        async function schedule() {
            const token = getAccessToken();
            return coordinator().request('api', signal => fetchJson(url, token, signal, fetchImpl), options);
        }
    };
}

export const tmdbGet = createTmdbClient();

async function fetchJson(url, token, cancellation, fetchImpl) {
    const timeout = AbortSignal.timeout(TMDB_CONFIG.timeoutMs);
    const signal = cancellation ? AbortSignal.any([timeout, cancellation]) : timeout;

    try {
        const response = await fetchImpl(url, {
            method: 'GET',
            headers: {
                Accept: 'application/json',
                Authorization: `Bearer ${token}`
            },
            signal,
            redirect: 'error'
        });

        if (!response.ok) {
            const error = createTmdbHttpError(
                response.status,
                response.headers.get('retry-after')
            );

            await response.body?.cancel().catch(() => {});

            throw error;
        }

        const contentType =
            response.headers.get('content-type') ?? '';

        if (
            !contentType.toLowerCase().includes('application/json')
        ) {
            await response.body?.cancel().catch(() => {});

            throw new TmdbError(
                'TMDB returned an unexpected content type.',
                {
                    code: 'INVALID_RESPONSE',
                    statusCode: response.status
                }
            );
        }

        let data;

        try {
            data = await response.json();
        } catch (error) {
            if (!(error instanceof SyntaxError)) {
                throw error;
            }

            throw new TmdbError(
                'TMDB returned invalid JSON.',
                {
                    code: 'INVALID_RESPONSE',
                    statusCode: response.status
                }
            );
        }

        if (
            data === null ||
            typeof data !== 'object' ||
            Array.isArray(data)
        ) {
            throw new TmdbError(
                'TMDB returned an unexpected response structure.',
                {
                    code: 'INVALID_RESPONSE',
                    statusCode: response.status
                }
            );
        }

        return data;
    } catch (error) {
        cancellation?.throwIfAborted();

        if (error instanceof TmdbError) {
            throw error;
        }

        if (
            signal.aborted ||
            error.name === 'TimeoutError'
        ) {
            throw new TmdbError(
                'TMDB request timed out.',
                {
                    code: 'TIMEOUT',
                    retryable: true
                }
            );
        }

        throw new TmdbError(
            'TMDB network request failed.',
            {
                code: 'NETWORK_ERROR',
                retryable: true
            }
        );
    }
}
