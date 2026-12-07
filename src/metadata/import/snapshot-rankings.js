import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';

import pool from '../../db.js';
import { RANKING_PRESETS, RANKING_ALGORITHM_VERSION } from '../../ranking/config.js';
import { getRanking } from '../../ranking/queries.js';
import { openIdentityLedger } from './identity.js';

const client = await pool.connect();
const ledger = openIdentityLedger();
try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const { rows } = await client.query(`
        SELECT t.imdb_id, m.external_id, m.match_status, m.review_required
        FROM series_provider_mappings m JOIN titles t ON t.id = m.title_id
        JOIN metadata_providers p ON p.id = m.provider_id WHERE p.code = 'tmdb'
    `);
    const legacy = new Map(rows.map(row => [row.imdb_id, row]));
    const identity = new Map(ledger.prepare('SELECT imdb_id, tmdb_id, status, evidence FROM identity').all()
        .map(row => [row.imdb_id, row]));
    const { rows: published } = await client.query('SELECT id FROM tmdb_catalogue.series');
    const publishedIds = new Set(published.map(row => row.id));
    const rankings = {};
    const coverage = {};
    for (const [ranking, { cap }] of Object.entries(RANKING_PRESETS)) {
        if (!cap) continue;
        const entries = [];
        for (let offset=0; offset<cap; offset+=200) {
            const result = await getRanking(ranking, { offset, limit:Math.min(200,cap-offset) }, client);
            entries.push(...result.items);
            if (entries.length >= result.totalCount) break;
        }
        const { rows: original } = await client.query(
            'SELECT imdb_id, ranking_score::text AS score FROM title_rankings WHERE imdb_id = ANY($1)', [entries.map(row => row.imdb_id)],
        );
        const scores = new Map(original.map(row => [row.imdb_id,row.score]));
        const counts = { entries: entries.length, published:0, verified_not_published:0, review:0, unresolved:0, unmatched:0 };
        rankings[ranking] = entries.map(({ imdb_id, rank }, index) => {
            assert.equal(rank, index+1);
            assert.ok(scores.has(imdb_id));
            const existing = legacy.get(imdb_id);
            const checked = identity.get(imdb_id);
            const status = existing?.review_required ? 'review'
                : existing?.match_status === 'matched' ? 'verified' : checked?.status ?? 'unmatched';
            const tmdbId = status === 'verified' ? Number(existing?.match_status === 'matched' ? existing.external_id : checked.tmdb_id) : null;
            if (tmdbId !== null) assert.ok(Number.isSafeInteger(tmdbId) && tmdbId > 0);
            const state = tmdbId === null ? status : publishedIds.has(tmdbId) ? 'published' : 'verified_not_published';
            counts[state]++;
            return { rank, imdb_id, score: scores.get(imdb_id), tmdb_id: tmdbId, mapping: state };
        });
        coverage[ranking] = counts;
    }
    const snapshot = { format: 1, algorithm: RANKING_ALGORITHM_VERSION, rankings };
    const digest = createHash('sha256').update(JSON.stringify(snapshot)).digest('hex');
    const filename = new URL(`../../../data/tmdb-catalogue-production/private-rankings-v1-${digest}.json`, import.meta.url);
    try {
        await writeFile(filename, JSON.stringify({ ...snapshot, capturedAt:new Date().toISOString(), digest }, null, 2), { flag:'wx', mode:0o600 });
    } catch (error) {
        if (error.code !== 'EEXIST') throw error;
    }
    console.log(JSON.stringify({ digest, filename:filename.pathname, coverage }, null, 2));
} finally {
    await client.query('ROLLBACK');
    client.release();
    ledger.close();
    await pool.end();
}
