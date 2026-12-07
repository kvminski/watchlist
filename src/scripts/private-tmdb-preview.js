import express from 'express';
import { resolve } from 'node:path';
import pool from '../db.js';
import { createApp } from '../api/app.js';

const [reader, buildPath, snapshot] = process.argv.slice(2);
if (reader !== 'tmdb' || !buildPath || !snapshot) {
    throw new Error('Provide tmdb, a frontend build path, and the private ranking snapshot.');
}

const api = createApp({ snapshotPath: resolve(snapshot) });
const preview = express();
const directory = resolve(buildPath);

preview.use((req, res, next) => {
    if (req.path.startsWith('/api/')) return api(req, res, next);
    res.setHeader('Cache-Control', 'no-store');
    return next();
});
preview.use(express.static(directory, { cacheControl: false }));
preview.get('/{*path}', (_req, res) => res.sendFile(resolve(directory, 'index.html'), { cacheControl: false }));
const server = preview.listen(43163, '127.0.0.1', () => {
    console.log(`Private ${reader} preview on http://127.0.0.1:43163`);
});
for (const signal of ['SIGINT','SIGTERM']) {
    process.once(signal, () => server.close(() => pool.end()));
}
