import assert from "node:assert/strict";
import test from "node:test";

import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { TmdbError } from "../providers/tmdb/errors.js";
import { createArtworkSyncConfig } from "../artwork/synchronization/config.js";
import { prepareSyncCatalogue, selectCatalogueTitles } from "../synchronization/catalogue.js";
import { createSyncConfig, parseRequestLimit } from "../synchronization/config.js";
import { createRequestExecutor } from "../synchronization/retry.js";
import { ArtworkError } from "../artwork/client.js";
import { createArtworkDownloadExecutor } from "../artwork/synchronization/download.js";

const ids = ["tt0903747", "tt0944947"];
const titles = ids.map(imdb_id => ({ imdb_id }));
const catalogue = { titles, rankings: new Map() };

test("Targeted sync preserves explicitly supplied order and skips other titles", () => {
    const selection = [ids[1]];
    const config = createSyncConfig({ imdbIds: selection }, {});

    assert.deepEqual(selectCatalogueTitles(catalogue, config.limit, config.imdbIds), [titles[1]]);
    assert.equal(config.limit, 1);
    assert.equal(config.dryRun, true);
    assert.equal(config.stopOnRateLimit, true);
    assert.equal(config.requestDelayMs, 2000);
    selection[0] = ids[0];
    assert.deepEqual(config.imdbIds, [ids[1]]);
});

test("Existing sample selection and timing remain available", () => {
    const config = createSyncConfig({}, {});
    assert.equal(config.limit, 10);
    assert.equal(config.requestDelayMs, 250);
    assert.deepEqual(selectCatalogueTitles(catalogue, config.limit), titles);
    assert.equal(createArtworkSyncConfig({}, {}).requestDelayMs, 250);
});

test("Both sync modes reject invalid, duplicate, or contradictory IMDb selections", () => {
    for (const createConfig of [createSyncConfig, createArtworkSyncConfig]) {
        for (const options of [
            { imdbIds: [] },
            { imdbIds: "tt0903747" },
            { imdbIds: [null] },
            { imdbIds: ["tt123"] },
            { imdbIds: [ids[0], ids[0]] },
            { imdbIds: ids, limit: 1 },
        ]) {
            assert.throws(() => createConfig(options, {}));
        }
    }
});

test("An IMDb ID outside of the ranking catalogue fails without substituting a title", () => {
    assert.throws(
        () => selectCatalogueTitles(catalogue, 1, ["tt9999999"]),
        /outside the synchronization catalogue/,
    );
});

test("Targeted artwork can select only series posters at a slower request pace", () => {
    const config = createArtworkSyncConfig({ imdbIds: ids, types: ["series_poster"] }, {});

    assert.deepEqual(config.imdbIds, ids);
    assert.deepEqual(config.types, ["series_poster"]);
    assert.equal(config.maxConcurrentRequests, 1);
    assert.equal(config.requestDelayMs, 2000);
    assert.equal(config.force, false);
});

test("Targeted metadata spaces requests by two seconds and returns a 429 without retrying", async () => {
    const config = createSyncConfig({ imdbIds: ids }, {});
    let time = 0;
    const delays = [];
    const executor = createRequestExecutor(config, {
        now: () => time,
        wait: async delay => {
            delays.push(delay);
            time += delay;
        },
    });
    const rateLimit = new TmdbError("Rate limited", { statusCode: 429, retryable: true });

    await executor.request(async () => {});
    await assert.rejects(executor.request(async () => { throw rateLimit; }), rateLimit);
    await assert.rejects(executor.request(async () => {
        assert.fail("Provider should not be called after rate limiting");
    }), rateLimit);

    assert.deepEqual(delays, [2000]);
    assert.equal(executor.getStatistics().requests, 2);
    assert.equal(executor.getStatistics().rateLimitResponses, 1);
    assert.equal(executor.getStatistics().retries, 0);
});


test("The targeted metadata request budget stops further provider calls", async () => {
    const config = createSyncConfig({ imdbIds: ids, maxRequests: 1 }, {});
    assert.equal(config.maxRetries, 0);

    const executor = createRequestExecutor(config);
    const transientError = new TmdbError("Unavailable", { statusCode: 503, retryable: true });
    await assert.rejects(executor.request(async () => { throw transientError; }), transientError);
    await assert.rejects(executor.request(async () => {
        assert.fail("Provider should not be called after the budget is used");
    }), /request budget exceeded/);
    assert.equal(executor.getStatistics().requests, 1);
});

test("Explicit request limits require exact IDs and positive integer counts", () => {
    assert.equal(parseRequestLimit("20"), 20);
    for (const value of ["0", "1.5", "2e1", "-1"]) {
        assert.throws(() => parseRequestLimit(value), /request limit/);
    }

    for (const createConfig of [createSyncConfig, createArtworkSyncConfig]) {
        assert.throws(() => createConfig({ maxRequests: 5 }, {}), /exact IMDb IDs/);
        assert.throws(() => createConfig({ imdbIds: ids, maxRequests: 0 }, {}), /valid request count/);
    }
});

test("Poster pilot enforces no retries, pacing and a hard request cap", async () => {
    const config = createArtworkSyncConfig({
        imdbIds: ids, maxRequests: 2, types: ["series_poster"], dryRun: false, confirmed: true,
    }, { METADATA_SYNC_ENABLED: "true" });
    const url = "https://image.tmdb.org/t/p/w342/test.jpg";
    const unavailable = new ArtworkError("Unavailable", { code: "HTTP_ERROR", statusCode: 503 });
    const delays = [];
    let downloads = 0;
    let time = 0;
    const executor = createArtworkDownloadExecutor(config, {
        now: () => time,
        wait: async delay => {
            delays.push(delay);
            time += delay;
        },
        download: async () => {
            downloads++;
            throw unavailable;
        },
    });

    await assert.rejects(executor.request(url), unavailable);
    await assert.rejects(executor.request(url), unavailable);
    await assert.rejects(executor.request(url), { code: "REQUEST_BUDGET_EXCEEDED" });
    assert.deepEqual(delays, [2000]);
    assert.equal(downloads, 2);
    assert.equal(executor.getStatistics().retries, 0);

    const rateLimit = new ArtworkError("Rate limited", { code: "HTTP_ERROR", statusCode: 429 });
    const limitedExecutor = createArtworkDownloadExecutor(config, {
        download: async () => { throw rateLimit; },
    });
    await assert.rejects(limitedExecutor.request(url), rateLimit);
    await assert.rejects(limitedExecutor.request(url), { code: "EXECUTOR_STOPPED" });
    assert.equal(limitedExecutor.getStatistics().requests, 1);
});


test("Targeted preparation includes calendar, curated and legacy results in requested order", async t => {
    const imdbIdForRank = rank => `tt${String(rank).padStart(7, "0")}`;
    const polishId = "tt99000021";
    const dir = await mkdtemp(join(tmpdir(), "watchlist-targeted-membership-"));
    const path = join(dir, "membership.json");
    await writeFile(path, JSON.stringify({ bestOfPoland: [polishId], koreanDramas: ["tt99000022"] }));
    const previous = process.env.WATCHLIST_HISTORICAL_MEMBERSHIP_FILE;
    process.env.WATCHLIST_HISTORICAL_MEMBERSHIP_FILE = path;
    t.after(() => {
        if (previous === undefined) delete process.env.WATCHLIST_HISTORICAL_MEMBERSHIP_FILE;
        else process.env.WATCHLIST_HISTORICAL_MEMBERSHIP_FILE = previous;
    });
    const newReleaseId = "tt9876543";
    const targetedIds = [imdbIdForRank(1000), polishId, newReleaseId, imdbIdForRank(501)];
    const pageOffsets = [];
    const client = {
        async query(sql, params) {
            if (sql.includes("WITH ORDINALITY")) {
                assert.deepEqual(params[0], targetedIds);
                return {
                    rows: targetedIds.map(imdbId => ({
                        imdbId,
                        primaryTitle: `Series ${imdbId}`,
                        originalTitle: null,
                        startYear: 2000,
                        alternativeTitles: [],
                    })),
                };
            }

            const [, , , limit, offset, cap, filter] = params;
            if (cap !== undefined) {
                const match = Array.isArray(filter) && filter.includes(polishId)
                    ? polishId
                    : typeof filter === "number" ? newReleaseId : null;
                const items = match ? [{ rank: 1, imdb_id: match, season_count: 2, episode_count: 10 }] : [];
                return { rows: [{ algorithm_version: null, total_count: items.length, items }] };
            }

            pageOffsets.push(offset);
            return {
                rows: [{
                    algorithm_version: null,
                    items: Array.from({ length: limit }, (_, index) => {
                        const rank = offset + index + 1;
                        return {
                            rank,
                            imdb_id: imdbIdForRank(rank),
                            season_count: 2,
                            episode_count: 10,
                        };
                    }),
                }],
            };
        },
    };

    const result = await prepareSyncCatalogue(client, createSyncConfig({ imdbIds: targetedIds }, {}));

    assert.deepEqual(result.targets.map(target => target.source.imdbId), targetedIds);
    assert.deepEqual(result.targets.map(target => target.title.memberships), [
        [{ ranking: "overall", rank: 1000 }],
        [{ ranking: "bestOfPoland", rank: 1 }],
        [{ ranking: "newReleases", rank: 1 }, { ranking: "returningSeries", rank: 1 }],
        [{ ranking: "overall", rank: 501 }],
    ]);
    assert.ok(pageOffsets.includes(800));
    assert.equal(result.statistics.selectedTitles, 4);
    assert.equal(result.statistics.selectedEpisodes, 40);
});
