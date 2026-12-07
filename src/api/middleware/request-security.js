import { ApiError } from '../errors.js';
import { boundedInteger, securityHeaders } from '../../security-settings.js';

export function requestSecurity({
    apiLimit = boundedInteger('WATCHLIST_API_REQUESTS_PER_MINUTE', 240, 1, 10000),
    artworkLimit = boundedInteger('WATCHLIST_ARTWORK_REQUESTS_PER_MINUTE', 1200, 1, 20000),
    urlLimit = boundedInteger('WATCHLIST_MAX_URL_BYTES', 2048, 128, 8192),
    now = Date.now,
} = {}) {
    const clients = new Map();
    const interval = 60000;
    let windowEnds = 0;
    return (req, res, next) => {
        res.set(securityHeaders);
        if (Buffer.byteLength(req.originalUrl) > urlLimit) {
            return next(new ApiError(414, 'URL_TOO_LONG', 'Request URL is too long.'));
        }
        const origin = req.get('Origin');
        if (origin && origin !== `${req.protocol}://${req.get('host')}`) {
            return next(new ApiError(403, 'ORIGIN_NOT_ALLOWED', 'Request origin is not allowed.'));
        }
        if (req.method !== 'GET' && req.method !== 'HEAD') {
            res.set('Allow', 'GET, HEAD');
            return next(new ApiError(405, 'METHOD_NOT_ALLOWED', 'Request method is not allowed.'));
        }
        if (req.headers['transfer-encoding'] || Number(req.headers['content-length'] ?? 0) !== 0) {
            res.set('Connection', 'close');
            return next(new ApiError(413, 'REQUEST_BODY_NOT_ALLOWED', 'This endpoint does not accept a request body.'));
        }

        const time = now();
        if (time >= windowEnds) {
            clients.clear();
            windowEnds = time + interval;
        }
        const lane = req.path.startsWith('/api/tmdb/artwork/') ? 'artwork' : 'api';
        const peer = req.socket.remoteAddress;
        const key = `${peer}:${lane}`;
        const count = clients.get(key) ?? 0;
        if (count >= (lane === 'artwork' ? artworkLimit : apiLimit) || (!count && clients.size >= 1024)) {
            res.set('Retry-After', String(Math.ceil((windowEnds - time) / 1000)));
            return next(new ApiError(429, 'RATE_LIMITED', 'Too many requests. Try again shortly.'));
        }
        clients.set(key, count + 1);
        next();
    };
}
