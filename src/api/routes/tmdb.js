import { Router } from 'express';
import { lstat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import pool from '../../db.js';
import { ApiError } from '../errors.js';
import { getTmdbEpisodes, getTmdbSeasons, getTmdbSeries } from '../queries/tmdb.js';
import { searchTmdbCatalogue } from '../queries/tmdb-search.js';
import { getPrivateRanking, loadPrivateRankings } from '../queries/tmdb-rankings.js';

const maxId = 2147483647;
function integer(value, min, max = maxId) {
    if (typeof value !== 'string' || !/^(0|[1-9]\d*)$/.test(value) || Number(value) < min || Number(value) > max) {
        throw new ApiError(400, 'INVALID_TMDB_PARAMETER', 'Invalid numeric parameter.');
    }
    return Number(value);
}

export default function createTmdbRouter({ snapshotPath, client = pool } = {}) {
    const router = Router();
    let snapshot;
    router.use((req, res, next) => {
        if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress) ||
            !['127.0.0.1', 'localhost', '[::1]'].includes(req.hostname)) return next(new ApiError(404, 'NOT_FOUND', 'Not found.'));
        res.setHeader('Cache-Control', 'private, no-store');
        return next();
    });
    router.get('/rankings/:ranking', async (req, res) => {
        if (!snapshotPath) throw new ApiError(404, 'NOT_FOUND', 'Private rankings unavailable.');
        snapshot ??= await loadPrivateRankings(snapshotPath);
        const { ranking } = req.params;
        if (!Object.hasOwn(snapshot.rankings, ranking)) throw new ApiError(404, 'NOT_FOUND', 'Ranking not found.');
        const limit = integer(req.query.limit ?? '50', 1, 200);
        const offset = integer(req.query.offset ?? '0', 0);
        res.json(await getPrivateRanking(snapshot, ranking, limit, offset, client));
    });
    router.get('/search', async (req, res) => {
        const { q = '' } = req.query;
        if (typeof q !== 'string' || Array.from(q).length > 100 || /[\u0000-\u001f\u007f]/u.test(q)) {
            throw new ApiError(400, 'INVALID_SEARCH_QUERY', 'Enter a search term of up to 100 characters.');
        }
        const query = q.trim();
        const page = integer(req.query.page ?? '1', 1, 200);
        const limit = integer(req.query.limit ?? '20', 1, 20);
        if (!query) return res.json({ items: [], total: 0, page, limit });
        if ((query.match(/[\p{L}\p{N}]/gu)?.length ?? 0) < 2) {
            throw new ApiError(400, 'INVALID_SEARCH_QUERY', 'Enter at least two letters or numbers.');
        }
        res.json(await searchTmdbCatalogue(client, query, page, limit));
    });
    router.get('/series/:id', async (req, res) => {
        const id = integer(req.params.id, 1);
        const item = (await getTmdbSeries([id], client)).get(id);
        if (!item) throw new ApiError(404, 'SERIES_NOT_FOUND', 'Series not found.');
        res.json(item);
    });
    router.get('/series/:id/seasons', async (req, res) => {
        const id = integer(req.params.id, 1);
        const { rowCount } = await client.query('SELECT 1 FROM tmdb_catalogue.series WHERE id=$1', [id]);
        if (!rowCount) throw new ApiError(404, 'SERIES_NOT_FOUND', 'Series not found.');
        res.json({ tmdbId: id, seasons: await getTmdbSeasons(id, client) });
    });
    router.get('/series/:id/seasons/:season', async (req, res) => {
        const item = await getTmdbEpisodes(integer(req.params.id, 1), integer(req.params.season, 0), client);
        if (!item) throw new ApiError(404, 'SEASON_NOT_FOUND', 'Season not found.');
        res.json(item);
    });
    router.get('/artwork/:hash', async (req, res) => {
        const { hash } = req.params;
        const missing = () => new ApiError(404, 'ARTWORK_NOT_FOUND', 'Artwork not found.');
        if (!/^[a-f0-9]{64}$/.test(hash)) throw missing();
        const { rows:[file] } = await client.query(
            `SELECT storage_root, storage_path, mime_type, size_bytes FROM tmdb_catalogue.artwork_files f WHERE content_hash=$1
            AND EXISTS (SELECT 1 FROM tmdb_catalogue.artwork_links l
                        WHERE l.content_hash=f.content_hash AND l.episode_id IS NULL)`, [hash],
        );
        if (file?.storage_root !== 'catalogue') throw missing();
        const extensions = { 'image/jpeg':'jpg', 'image/png':'png', 'image/webp':'webp' };
        const path = `tmdb/${hash.slice(0,2)}/${hash}.${extensions[file.mime_type]}`;
        if (file.storage_path !== path) throw missing();
        const root = fileURLToPath(new URL('../../../data/tmdb-catalogue-production/artwork/', import.meta.url));
        const filename = join(root, path);
        try {
            for (const folder of [root, join(root, 'tmdb'), dirname(filename)]) {
                if (!(await lstat(folder)).isDirectory()) throw missing();
            }
            const details = await lstat(filename);
            if (!details.isFile() || details.size !== file.size_bytes) throw missing();
        } catch (error) {
            if (error.code === 'ENOENT') throw missing();
            throw error;
        }
        res.type(file.mime_type).sendFile(filename, { cacheControl: false, dotfiles: 'deny' });
    });
    return router;
}
