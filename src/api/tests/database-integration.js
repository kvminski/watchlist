import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createHash } from "node:crypto";

import { createLegacyTestApp } from './legacy-app.js';
import pool from "../../db.js";

const app = await createLegacyTestApp();

export async function verifyMetadataApi({
    client,
    imdbId,
    directory,
    buffer,
}) {
    const { rows: [database] } = await client.query(
        "SELECT current_database() AS name"
    );

    assert.equal(database.name, "watchlist_sync_test");

    const originalQuery = pool.query;

    const originalEnv = {
        METADATA_DISPLAY_PROVIDER:
            process.env.METADATA_DISPLAY_PROVIDER,
        ARTWORK_STORAGE_DIR:
            process.env.ARTWORK_STORAGE_DIR,
    };

    const server = createServer(app);

    let passed = 0;

    function pass(message) {
        passed++;
        console.log(`PASS: API integration: ${message}`);
    }

    try {
        process.env.METADATA_DISPLAY_PROVIDER = "tmdb";
        process.env.ARTWORK_STORAGE_DIR = directory;

        pool.query = (...args) => client.query(...args);

        await new Promise((resolve, reject) => {
            server.once("error", reject);
            server.listen(0, "127.0.0.1", resolve);
        });

        const base = `http://127.0.0.1:${server.address().port}`;

        async function json(path, status = 200) {
            const response = await fetch(base + path);

            assert.equal(response.status, status);
            assert.match(
                response.headers.get("content-type"),
                /^application\/json/
            );

            return response.json();
        }

        const path = `/api/series/${imdbId}`;

        const series = await json(path);

        assert.equal(series.imdbId, imdbId);
        assert.equal(series.metadata.provider, "tmdb");
        assert.equal(series.metadata.externalId, "900001");
        assert.equal(series.metadata.overview, "Initial test overview");

        pass("Series metadata returned from PostgreSQL");

        assert.ok(series.ratings.imdb);
        assert.deepEqual(series.ratings.tmdb, {
            averageRating: 8.5,
            numVotes: 1000,
        });

        pass("IMDb and TMDB ratings remain independent");

        const seasons = await json(`${path}/seasons`);

        assert.equal(seasons.provider, "tmdb");
        assert.equal(seasons.seasons.length, 1);
        assert.equal(seasons.seasons[0].seasonNumber, 1);

        pass("Season collection returned");

        const season = await json(`${path}/seasons/1`);

        assert.equal(season.seasonNumber, 1);
        assert.equal(season.episodes.length, 1);
        assert.equal(season.episodes[0].episodeNumber, 1);
        assert.equal(season.episodes[0].name, "Episode 1");
        assert.equal(season.episodes[0].runtimeMinutes, 45);

        pass("Episode details returned");

        const expectedHash = createHash("sha256")
            .update(buffer)
            .digest("hex");

        const expectedUrl =
            `/artwork/tmdb/${expectedHash.slice(0, 2)}/${expectedHash}.png`;

        const images = [
            series.artwork.poster,
            series.artwork.backdrop,
            season.artwork.poster,
            season.episodes[0].artwork.still,
        ];

        for (const image of images) {
            assert.ok(image);
            assert.equal(image.url, expectedUrl);
            assert.equal(image.mimeType, "image/png");
            assert.equal(image.width, 1);
            assert.equal(image.height, 1);

            const response = await fetch(base + image.url);

            assert.equal(response.status, 200);
            assert.equal(
                response.headers.get("content-type"),
                "image/png"
            );

            assert.match(
                response.headers.get("cache-control"),
                /immutable/
            );

            assert.deepEqual(
                Buffer.from(await response.arrayBuffer()),
                buffer
            );
        }

        pass("All four artwork references serve correct image content");

        assert.equal(
            new Set(images.map(image => image.url)).size,
            1
        );

        pass("Deduplicated artwork shares one URL");

        const missing = await json(`${path}/seasons/999`, 404);

        assert.equal(missing.error.code, "SEASON_NOT_FOUND");

        pass("Unknown season returns 404");

        process.env.METADATA_DISPLAY_PROVIDER = "none";

        const fallback = await json(path);

        assert.equal(fallback.metadata, null);
        assert.equal(fallback.ratings.tmdb, null);
        assert.deepEqual(fallback.ratings.imdb, series.ratings.imdb);
        assert.equal(fallback.artwork.poster, null);
        assert.equal(fallback.artwork.backdrop, null);

        pass("Disabled provider preserves IMDb data");

        const empty = await json(`${path}/seasons`);

        assert.equal(empty.provider, null);
        assert.deepEqual(empty.seasons, []);

        pass("Disabled provider returns empty seasons");

        const unavailable = await fetch(base + expectedUrl);

        assert.equal(unavailable.status, 404);
        await unavailable.arrayBuffer();

        pass("Disabled provider prevents artwork serving");

        return passed;
    } finally {
        try {
            if (server.listening) {
                await new Promise((resolve, reject) => {
                    server.close(error => {
                        if (error) reject(error);
                        else resolve();
                    });
                });
            }
        } finally {
            pool.query = originalQuery;

            for (const [key, value] of Object.entries(originalEnv)) {
                if (value === undefined) {
                    delete process.env[key];
                } else {
                    process.env[key] = value;
                }
            }
        }
    }
}