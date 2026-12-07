import { logServiceError } from '../logging.js';
import { ApiError } from '../errors.js';

const DATABASE_UNAVAILABLE_CODES = new Set([
    'ECONNREFUSED',
    'ECONNRESET',
    'ETIMEDOUT',
    'EHOSTUNREACH',
    'ENETUNREACH',
    '57P01',
    '57P02',
    '57P03',
    '08000',
    '08001',
    '08003',
    '08006',
    '53300',
    '57014',
]);

export function notFoundHandler(req, res, next) {
    next(
        new ApiError(
            404,
            'NOT_FOUND',
            'Endpoint not found.',
        ),
    );
}

export function errorHandler(error, req, res, next) {
    if (res.headersSent) {
        return next(error);
    }

    res.setHeader('Cache-Control', 'no-store');
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.removeHeader("ETag");
    res.removeHeader("Last-Modified");


    if (error instanceof ApiError) {
        return res.status(error.statusCode).json({
            error: {
                code: error.code,
                message: error.message,
            },
        });
    }

    if (
        error instanceof URIError &&
        error.status === 400
    ) {
        return res.status(400).json({
            error: {
                code: 'INVALID_URL',
                message: 'Invalid URL encoding.',
            },
        });
    }

    if (
        error.status === 416 &&
        (req.originalUrl.startsWith('/artwork/') || req.originalUrl.startsWith('/api/tmdb/artwork/'))
    ) {
        return res.status(416).json({
            error: {
                code: 'INVALID_RANGE',
                message: 'Requested byte range is not satisfiable.',
            },
        });
    }

    if (DATABASE_UNAVAILABLE_CODES.has(error.code)) {
        logServiceError('Database unavailable:', error);

        return res.status(503).json({
            error: {
                code: 'DATABASE_UNAVAILABLE',
                message: 'Database is temporarily unavailable.',
            },
        });
    }

    logServiceError('Unhandled API error:', error);

    return res.status(500).json({
        error: {
            code: 'INTERNAL_SERVER_ERROR',
            message: 'An unexpected error occurred.',
        },
    });
}