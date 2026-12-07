import { excludedCatalogueIds } from '../catalogue-origin-policy.js';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

import pool from '../../db.js';
import { ARTWORK_CONFIG } from '../artwork/config.js';
import { verifyArtworkReference } from '../artwork/synchronization/verification.js';
import { loadMetadataConfig } from '../config.js';

const root = new URL('../../../data/tmdb-catalogue-production/', import.meta.url);
const ledger = new DatabaseSync(new URL(excludedCatalogueIds.size ? 'catalogue-active.sqlite' : 'catalogue.sqlite', root), { readOnly: true });

function fingerprint(rows) {
    const hash = createHash('sha256');
    for (const row of rows) hash.update(JSON.stringify(row)).update('\n');
    return hash.digest('hex');
}

try {
    assert.equal(ledger.prepare('SELECT count(*) AS count FROM batch WHERE elapsed_seconds IS NULL').get().count, 0,
        'Finish the active production batch before verifying.');
    const publications = ledger.prepare("SELECT series_id FROM work WHERE kind = 'publish' AND result IS NOT NULL ORDER BY series_id").all();
    const checkpoints = ledger.prepare('SELECT * FROM work WHERE result IS NOT NULL ORDER BY series_id, key').all();
    const history = ledger.prepare('SELECT * FROM batch ORDER BY id').all();
    const targets = ledger.prepare('SELECT id FROM target ORDER BY id').all().map(row => row.id);
    assert.deepEqual(publications.map(row => row.series_id), targets, 'Every manifest target must be published.');
    assert.equal(ledger.prepare('SELECT count(*) AS count FROM work WHERE result IS NULL OR error IS NOT NULL').get().count,
        0, 'Production verification requires a complete checkpoint.');

    const { rows } = await pool.query('SELECT id FROM tmdb_catalogue.series ORDER BY id');
    assert.deepEqual(rows.map(row => row.id), publications.map(row => row.series_id), 'Published series IDs must match checkpoints.');
    const { rows: [counts] } = await pool.query(`
        SELECT (SELECT count(*)::int FROM tmdb_catalogue.seasons) AS seasons,
               (SELECT count(*)::int FROM tmdb_catalogue.episodes) AS episodes,
               (SELECT count(*)::int FROM tmdb_catalogue.artwork_links WHERE state = 'verified') AS verified_artwork,
               (SELECT count(*)::int FROM tmdb_catalogue.ranking_entries) AS ranking_entries
    `);
    const publishedIds = new Set(publications.map(row => row.series_id));
    let expectedSeasons = 0;
    let expectedEpisodes = 0;
    let expectedArtwork = 0;
    for (const checkpoint of checkpoints) {
        if (!publishedIds.has(checkpoint.series_id)) continue;
        if (checkpoint.kind === 'season') {
            expectedSeasons++;
            expectedEpisodes += JSON.parse(checkpoint.result).episodes.length;
        }
        if (checkpoint.kind !== 'artwork') continue;
        assert.notEqual(JSON.parse(checkpoint.input).type, 'episode_still');
        if (JSON.parse(checkpoint.result).artwork !== 'unavailable') expectedArtwork++;
    }
    const { rows: [{ retired }] } = await pool.query(
        'SELECT count(*)::int AS retired FROM tmdb_catalogue.artwork_links WHERE episode_id IS NOT NULL');
    assert.equal(retired, 0, 'Episode artwork is retired.');
    assert.deepEqual([counts.seasons, counts.episodes, counts.verified_artwork],
        [expectedSeasons, expectedEpisodes, expectedArtwork], 'Published data must match acquisition.');

    const { rows: files } = await pool.query(`
        SELECT f.*, f.content_hash AS artwork_file_id
        FROM tmdb_catalogue.artwork_files f
        WHERE EXISTS (SELECT 1 FROM tmdb_catalogue.artwork_links l WHERE l.content_hash = f.content_hash)
        ORDER BY f.content_hash
    `);
    const config = loadMetadataConfig();
    const { rows: [{ orphan_files }] } = await pool.query('SELECT count(*)::int - $1::int AS orphan_files FROM tmdb_catalogue.artwork_files', [files.length]);
    assert.equal(orphan_files, 0, 'All catalogue artwork records must have an owner.');
    for (let offset = 0; offset < files.length; offset += 12) {
        await Promise.all(files.slice(offset, offset + 12).map(async file => {
            const result = await verifyArtworkReference(file, {
                provider: 'tmdb',
                storageDir: file.storage_root === 'existing' ? config.artworkStorageDir : fileURLToPath(new URL('artwork/', root)),
                maxImageBytes: ARTWORK_CONFIG.maxImageBytes,
            });
            assert.equal(result.needsDownload, false, `Artwork verification failed for ${file.content_hash}`);
        }));
    }

    const relations = [
        ['series', 'id'], ['seasons', 'id'], ['episodes', 'id'], ['artwork_files', 'content_hash'],
        ['artwork_links', 'id'], ['ranking_snapshots', 'id'], ['ranking_entries', 'snapshot_id, ranking, rank'],
    ];
    const databaseFingerprints = [];
    for (const [table, order] of relations) {
        const { rows: [digest] } = await pool.query(`
            SELECT md5(coalesce(string_agg(md5(to_jsonb(row)::text), '' ORDER BY ${order}), '')) AS checksum
            FROM tmdb_catalogue.${table} AS row
        `);
        databaseFingerprints.push(digest.checksum);
    }
    console.log(JSON.stringify({
        published_series: rows.length, ...counts, verified_files: files.length,
        catalogue_rows_sha256: fingerprint(databaseFingerprints),
        completed_work_sha256: fingerprint(checkpoints),
        batch_history_sha256: fingerprint(history),
    }, null, 2));
} catch (error) {
    console.error(`Production verification failed: ${error.code ?? 'VERIFICATION_ERROR'}.`);
    process.exitCode = 1;
} finally {
    ledger.close();
    await pool.end();
}
