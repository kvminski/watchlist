import express from 'express';

import pool from '../db.js';
import { requestSecurity } from './middleware/request-security.js';
import { logServiceError } from './logging.js';
import createTmdbRouter from './routes/tmdb.js';

import {
    notFoundHandler,
    errorHandler,
} from './middleware/error-handler.js';

export function createApp({ snapshotPath, security } = {}) {
    const app = express();

    app.disable('x-powered-by');

    app.set('trust proxy', false);
    app.use(requestSecurity(security));

    app.use("/api", (req, res, next) => {
        const isHealth =
            req.path === "/health" ||
            req.path.startsWith("/health/");

        res.setHeader(
            "Cache-Control",
            isHealth ? "no-store" : "no-cache"
        );

        next();
    });


    app.get('/api/health', (req, res) => {
        res.status(200).json({
            status: 'ok',
            service: 'watchlist-api',
        });
    });

    app.get('/api/health/db', async (req, res) => {
        try {
            await pool.query('SELECT 1;');

            res.status(200).json({
                status: 'ok',
                database: 'connected',
            });

        } catch (error) {
            logServiceError('Database health check failed:', error);

            res.status(503).json({
                status: 'error',
                database: 'unavailable',
            });
        }
    });

    app.use('/api/tmdb', createTmdbRouter({ snapshotPath }));

    app.use(notFoundHandler);
    app.use(errorHandler);
    app.use((error, _req, res, _next) => {
        logServiceError('API response interrupted:', error);
        res.destroy();
    });

    return app;
}
