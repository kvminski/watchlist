import './runtime-guard.js';
import { createServer } from 'node:http';
import { boundedInteger } from '../security-settings.js';
import { logServiceError } from './logging.js';
import pool from '../db.js';
import { createApp } from './app.js';
import { readLocalReader } from './local-reader.js';
import { loadPrivateRankings } from './queries/tmdb-rankings.js';

const snapshotPath = readLocalReader() ?? process.env.WATCHLIST_TMDB_SNAPSHOT_FILE;
if (!snapshotPath) {
    throw new Error('Configure a private ranking snapshot through data/local-reader.json or WATCHLIST_TMDB_SNAPSHOT_FILE.');
}
await loadPrivateRankings(snapshotPath);
try {
    await pool.query('SELECT id FROM tmdb_catalogue.series LIMIT 0');
} catch (error) {
    await pool.end();
    throw new Error(`Cannot read the local TMDB catalogue (${error.code ?? 'DATABASE_ERROR'}). Check PostgreSQL configuration and migrations.`);
}
const app = createApp({ snapshotPath });

const HOST = '127.0.0.1';
const PORT = 3000;

pool.on('error', (error) => {
    logServiceError('Unexpected database pool error:', error);
});

const server = createServer({
    maxHeaderSize: 8192,
    connectionsCheckingInterval: 1000,
    headersTimeout: 5000,
    requestTimeout: 10000,
    keepAliveTimeout: 5000,
}, app);
server.setTimeout(boundedInteger('WATCHLIST_HTTP_IDLE_TIMEOUT_MS', 20000, 5000, 120000), socket => socket.destroy());
server.listen(PORT, HOST);

server.on('listening', () => {
    console.log('TV Series API started.');
    console.log(`Listening on http://${HOST}:${PORT}`);
});

server.on('error', (error) => {
    logServiceError('HTTP server error:', error);
    process.exitCode = 1;
});
