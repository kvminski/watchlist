
import { open, lstat } from "node:fs/promises";
import { constants } from "node:fs";
import { resolve, join, dirname } from "node:path";

import {
    buildArtworkStoragePath,
} from "../../repositories/artwork.js";

import {
    validateDownloadedArtwork,
} from "./validation.js";

export async function verifyArtworkReference(reference, config, { includeBuffer = false } = {}) {
    if (!reference.artwork_file_id) {
        return { status: "pending", needsDownload: true };
    }

    const expectedPath = buildArtworkStoragePath(
        config.provider,
        reference.content_hash,
        reference.mime_type
    );

    if (reference.storage_path !== expectedPath) {
        throw new Error("Unsafe artwork storage path");
    }

    const root = resolve(config.storageDir);
    const path = join(root, expectedPath);

    let file;

    try {
        for (const directory of [
            root,
            join(root, config.provider),
            dirname(path),
        ]) {
            const info = await lstat(directory);

            if (!info.isDirectory() || info.isSymbolicLink()) {
                throw new Error("Unsafe artwork directory");
            }
        }

        file = await open(
            path,
            constants.O_RDONLY |
            constants.O_NOFOLLOW |
            constants.O_NONBLOCK
        );

        const info = await file.stat();

        if (!info.isFile()) {
            throw new Error("Unsafe artwork file");
        }

        const expectedSize = Number(reference.size_bytes);

        if (
            !Number.isSafeInteger(expectedSize) ||
            expectedSize <= 0 ||
            info.size !== expectedSize ||
            info.size > config.maxImageBytes
        ) {
            return {
                status: "corrupted",
                needsDownload: true,
            };
        }

        const buffer = Buffer.alloc(expectedSize);
        let offset = 0;

        while (offset < buffer.length) {
            const { bytesRead } = await file.read(
                buffer,
                offset,
                buffer.length - offset,
                offset
            );

            if (bytesRead === 0) {
                return {
                    status: "corrupted",
                    needsDownload: true,
                };
            }

            offset += bytesRead;
        }

        let metadata;

        try {
            metadata = validateDownloadedArtwork({
                buffer,
                contentType: reference.mime_type,
                sizeBytes: buffer.length,
            }, config);
        } catch {
            return {
                status: "corrupted",
                needsDownload: true,
            };
        }

        if (
            metadata.contentHash !== reference.content_hash ||
            metadata.width !== reference.width ||
            metadata.height !== reference.height ||
            (await file.stat()).size !== expectedSize
        ) {
            return {
                status: "corrupted",
                needsDownload: true,
            };
        }

        if (reference.needs_download) {
            return {
                status: "outdated",
                needsDownload: true,
            };
        }

        if (config.force) {
            return {
                status: "forced",
                needsDownload: true,
            };
        }

        return {
            status: "valid",
            needsDownload: false,
            ...(includeBuffer ? { buffer } : {}),
        };
    } catch (error) {
        if (error.code === "ENOENT") {
            return {
                status: "missing",
                needsDownload: true,
            };
        }

        throw error;
    } finally {
        await file?.close();
    }
}
