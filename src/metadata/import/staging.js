import { assertCatalogueOrigin } from '../catalogue-origin-policy.js';
import { createHash } from 'node:crypto';

import { downloadArtwork } from '../artwork/client.js';
import { ARTWORK_TYPES, DEFAULT_ARTWORK_VARIANTS } from '../artwork/config.js';
import { buildArtworkUrl } from '../artwork/plan.js';
import { storeArtworkFile } from '../artwork/synchronization/storage.js';
import { verifyArtworkReference } from '../artwork/synchronization/verification.js';
import { tmdbProvider } from '../providers/tmdb/provider.js';

export function createStagingExecutor({
    storage, findArtwork, metadata = tmdbProvider, download = downloadArtwork,
    storeFile = storeArtworkFile, verify = verifyArtworkReference, selectArtworkPath, includeArtwork = true, refresh = false,
}) {
    const pendingArtwork = new Map();

    function image(type, path, ownerId) {
        if (!includeArtwork) return [];
        if (selectArtworkPath) path = selectArtworkPath(type, ownerId, path);
        if (!path) return [];
        if (!Number.isSafeInteger(ownerId) || ownerId < 1) throw new Error('Invalid artwork owner.');
        const variant = DEFAULT_ARTWORK_VARIANTS[type];
        const url = buildArtworkUrl(type, variant, path);
        return [{
            key: `artwork:${type}:${ownerId}:${createHash('sha256').update(url).digest('hex')}`,
            kind: 'artwork',
            input: { url, path, variant, type, ownerId },
        }];
    }

    async function acquireArtwork(input, options) {
        const local = await findArtwork(input);
        if (local && !(await verify(local.reference, local.storage)).needsDownload) {
            return {
                artwork: 'reused', staging: local.reference.staging === true,
                storage_path: local.reference.storage_path, size_bytes: Number(local.reference.size_bytes),
                content_hash: local.reference.content_hash, mime_type: local.reference.mime_type,
                width: local.reference.width, height: local.reference.height,
            };
        }
        let result;
        try {
            result = await download(input.url, options);
        } catch (error) {
            if (error.statusCode === 404) return { artwork: 'unavailable' };
            throw error;
        }
        const file = await storeFile(result, storage);
        return { artwork: 'downloaded', staging: true, storage_path: file.storagePath, size_bytes: file.sizeBytes,
            content_hash: file.contentHash, mime_type: file.mimeType, width: file.width, height: file.height };
    }

    return async function execute(task, admissionSignal) {
        const options = { admissionSignal, maxAttempts: 5 };
        assertCatalogueOrigin(task.series_id, null, { refresh });
        if (task.kind === 'series') {
            const result = await metadata.getSeriesDetails(task.series_id, options);
            assertCatalogueOrigin(task.series_id, result.series.originCountries, { refresh });
            const { seasons } = result;
            return {
                result,
                children: [
                    ...seasons.map(season => ({
                        key: `season:${season.seasonNumber}`, kind: 'season',
                        input: { number: season.seasonNumber, id: season.providerId },
                    })),
                    ...image(ARTWORK_TYPES.SERIES_POSTER, result.series.posterPath, task.series_id),
                    ...image(ARTWORK_TYPES.SERIES_BACKDROP, result.series.backdropPath, task.series_id),
                ],
            };
        }
        if (task.kind === 'season') {
            const result = await metadata.getSeasonDetails(task.series_id, task.input.number, options);
            if (task.input.id !== undefined && result.season.providerId !== task.input.id) {
                throw Object.assign(new Error('TMDB season identity differs from series details.'), { code: 'INVALID_RESPONSE' });
            }
            return {
                result,
                children: image(ARTWORK_TYPES.SEASON_POSTER, result.season.posterPath, result.season.providerId),
            };
        }
        if (task.kind !== 'artwork') throw new Error('Invalid staging task.');
        if (!Object.hasOwn(DEFAULT_ARTWORK_VARIANTS, task.input.type)) throw new Error('Unsupported artwork task.');
        const { url } = task.input;
        if (pendingArtwork.has(url)) {
            const result = await pendingArtwork.get(url);
            return { result: result.artwork === 'downloaded' ? { ...result, artwork: 'reused' } : result };
        }
        const pending = acquireArtwork({ ...task.input, key: task.key }, options).finally(() => pendingArtwork.delete(url));
        pendingArtwork.set(url, pending);
        return { result: await pending };
    };
}
