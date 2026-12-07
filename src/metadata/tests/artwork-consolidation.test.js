import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { indexCanonicalArtwork, loadCanonicalArtwork } from '../artwork/canonical.js';
import {
    copyConsolidationFiles, inspectConsolidation, switchArtworkRoots, verifyConsolidationFiles,
    verifyConsolidationInventory,
} from '../artwork/consolidation.js';
import { storeArtworkFile } from '../artwork/synchronization/storage.js';

const buffer = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
    'base64',
);

async function fixture(t) {
    const dir = await mkdtemp(join(tmpdir(), 'watchlist-consolidation-'));
    t.after(() => rm(dir, { force: true, recursive: true }));
    const config = { provider: 'tmdb', maxImageBytes: 1024, minFreeDiskBytes: 0,
        dryRun: false, confirmed: true, syncEnabled: true };
    const source = { ...config, storageDir: join(dir, 'old') };
    const destination = { ...config, storageDir: join(dir, 'canonical') };
    await mkdir(destination.storageDir);
    const file = await storeArtworkFile({ buffer, contentType: 'image/png', sizeBytes: buffer.length }, source);
    const link = { link_id: '1', kind: 'poster', variant: 'w342', series_id: 2, season_id: null, episode_id: null, owning_series_id: 2 };
    const row = { content_hash: file.contentHash, storage_root: 'existing', storage_path: file.storagePath,
        mime_type: file.mimeType, size_bytes: file.sizeBytes, width: file.width, height: file.height, ...link };
    const inventory = { overview: { source: source.storageDir, destination: destination.storageDir }, files: [{
        content_hash: row.content_hash, mime_type: row.mime_type, size_bytes: row.size_bytes, width: row.width, height: row.height,
        current_path: join(source.storageDir, row.storage_path), proposed_path: join(destination.storageDir, row.storage_path),
        references: [link],
    }] };
    return { row, inventory, source, destination,
        records: verifyConsolidationInventory(inventory, [row], source.storageDir, destination.storageDir) };
}

test('copy keeps source bytes and resumes safely after an interruption before association update', async t => {
    const { records, source, destination } = await fixture(t);
    assert.equal((await inspectConsolidation(records, source, destination)).required_bytes, buffer.length);
    assert.deepEqual(await copyConsolidationFiles(records, source, destination),
        { created: 1, reused: 0, copied_bytes: buffer.length });
    await verifyConsolidationFiles(records, destination);
    assert.deepEqual(await readFile(records[0].current_path), buffer);
    assert.deepEqual(await readFile(records[0].proposed_path), buffer);
    // A restart finds a verified destination while the original association still exists.
    assert.equal((await inspectConsolidation(records, source, destination)).required_bytes, 0);
    assert.deepEqual(await copyConsolidationFiles(records, source, destination), { created: 0, reused: 1, copied_bytes: 0 });
});

test('missing files and source hash mismatches block consolidation', async t => {
    const { records, source, destination } = await fixture(t);
    await writeFile(records[0].current_path, Buffer.alloc(buffer.length));
    await assert.rejects(inspectConsolidation(records, source, destination), /Invalid source artwork \(corrupted\)/);
    await rm(records[0].current_path);
    await assert.rejects(inspectConsolidation(records, source, destination), /Invalid source artwork \(missing\)/);
});

test('rejects invalid destination paths and never overwrites a different destination', async t => {
    const { records, inventory, row, source, destination } = await fixture(t);
    assert.throws(() => verifyConsolidationInventory(inventory, [{ ...row, storage_path: '../wrong.png' }],
        source.storageDir, destination.storageDir), /Invalid canonical artwork path/);
    const collision = Buffer.alloc(buffer.length);
    await mkdir(dirname(records[0].proposed_path), { recursive: true });
    await writeFile(records[0].proposed_path, collision);
    await assert.rejects(inspectConsolidation(records, source, destination), /Destination collision/);
    await assert.rejects(copyConsolidationFiles(records, source, destination), /hash mismatch/);
    assert.deepEqual(await readFile(records[0].proposed_path), collision);
});

test('storage root update rejects a partial write and canonical lookup uses only managed associations', async t => {
    const { records } = await fixture(t);
    await assert.rejects(switchArtworkRoots({ query: async () => ({ rowCount: 0 }) },
        records, 'existing', 'catalogue'), /transactional update/);
    const row = { source_path: '/source.png', variant: 'w342', content_hash: records[0].content_hash };
    const rows = await loadCanonicalArtwork({ query: async sql => {
        assert.match(sql, /FROM tmdb_catalogue\.artwork_links/);
        assert.match(sql, /f\.storage_root='catalogue'/);
        return { rows: [row] };
    } });
    assert.equal(indexCanonicalArtwork(rows)('/source.png', 'w342'), row);
    assert.equal(indexCanonicalArtwork(rows)('/source.png', 'w300'), undefined);
});
