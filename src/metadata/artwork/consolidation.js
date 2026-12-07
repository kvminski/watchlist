import { statfs } from 'node:fs/promises';
import { resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { buildArtworkStoragePath } from '../repositories/artwork.js';
import { storeArtworkFile } from './synchronization/storage.js';
import { verifyArtworkReference } from './synchronization/verification.js';

export function verifyConsolidationInventory(inventory, rows, sourceDir, destinationDir) {
    const actual = new Map();
    for (const { link_id, kind, variant, series_id, season_id, episode_id, owning_series_id, ...file } of rows) {
        const { content_hash, mime_type, size_bytes, width, height, storage_path, storage_root } = file;
        const path = buildArtworkStoragePath('tmdb', content_hash, mime_type);
        if (storage_path !== path) throw new Error('Invalid canonical artwork path.');
        if (!actual.has(content_hash)) actual.set(content_hash, {
            content_hash, mime_type, size_bytes, width, height,
            current_path: resolve(sourceDir, path), proposed_path: resolve(destinationDir, path), references: [],
            path, storage_root,
        });
        actual.get(content_hash).references.push({ link_id, kind, variant, series_id, season_id, episode_id, owning_series_id });
    }
    const records = [...actual.values()];
    const projected = records.map(({ path, storage_root, ...entry }) => entry);
    const roots = new Set(records.map(record => record.storage_root));
    if (roots.size !== 1 || !['catalogue', 'existing'].includes(records[0]?.storage_root) ||
        inventory.overview.source !== sourceDir || inventory.overview.destination !== destinationDir ||
        !isDeepStrictEqual(inventory.files, projected)) {
        throw new Error('Artwork inventory differs from the accepted inventory.');
    }
    return records;
}

function reference(record) {
    return { ...record, storage_path: record.path, artwork_file_id: record.content_hash };
}

export async function inspectConsolidation(records, source, destination) {
    let required = 0;
    for (const record of records) {
        const original = await verifyArtworkReference(reference(record), source);
        if (original.needsDownload) throw new Error(`Invalid source artwork (${original.status}) for ${record.content_hash}.`);
        const target = await verifyArtworkReference(reference(record), destination);
        if (target.status === 'missing') required += record.size_bytes;
        else if (target.needsDownload) throw new Error(`Destination collision for ${record.content_hash}.`);
    }
    const disk = await statfs(destination.storageDir, { bigint: true });
    const conservativeOverhead = BigInt(records.length + 256) * disk.bsize;
    if (disk.bavail * disk.bsize < BigInt(required + destination.minFreeDiskBytes) + conservativeOverhead) {
        throw new Error('Insufficient disk space for artwork consolidation.');
    }
    return { required_bytes: required, available_bytes: (disk.bavail * disk.bsize).toString() };
}

export async function copyConsolidationFiles(records, source, destination) {
    const result = { created: 0, reused: 0, copied_bytes: 0 };
    for (const record of records) {
        const original = await verifyArtworkReference(reference(record), source, { includeBuffer: true });
        if (original.needsDownload) throw new Error(`Source artwork changed for ${record.content_hash}.`);
        const stored = await storeArtworkFile({
            buffer: original.buffer, contentType: record.mime_type, sizeBytes: record.size_bytes,
        }, destination);
        if (stored.created) {
            result.created++;
            result.copied_bytes += record.size_bytes;
        } else {
            result.reused++;
        }
    }
    return result;
}

export async function verifyConsolidationFiles(records, config) {
    for (const record of records) {
        const result = await verifyArtworkReference(reference(record), config);
        if (result.needsDownload) throw new Error(`Invalid artwork (${result.status}) for ${record.content_hash}.`);
    }
}

// Use inside a transaction, after checking every destination. Only the storage discriminator changes.
export async function switchArtworkRoots(client, records, before, after) {
    const { rowCount } = await client.query(`
        UPDATE tmdb_catalogue.artwork_files AS f SET storage_root=$3
        FROM jsonb_to_recordset($1) AS expected(content_hash text, path text, size_bytes int, mime_type text, width int, height int)
        WHERE f.storage_root=$2 AND f.content_hash=expected.content_hash AND f.storage_path=expected.path
          AND f.size_bytes=expected.size_bytes AND f.mime_type=expected.mime_type
          AND f.width=expected.width AND f.height=expected.height
    `, [JSON.stringify(records), before, after]);
    if (rowCount !== records.length) throw new Error('Artwork roots changed before transactional update.');
    return rowCount;
}
