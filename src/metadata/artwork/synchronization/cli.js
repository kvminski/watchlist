
import { parseArgs } from "node:util";
import { createInterface } from "node:readline/promises";

import pool from "../../../db.js";

import { createArtworkSyncConfig } from "./config.js";
import { parseRequestLimit } from "../../synchronization/config.js";
import { runArtworkSynchronization } from "./index.js";

import {
    printArtworkProgress,
    printArtworkReport,
} from "./reporting.js";

async function confirmExecution(message) {
    if (!process.stdin.isTTY || !process.stdout.isTTY) {
        throw new Error("Interactive confirmation required");
    }

    const readline = createInterface({
        input: process.stdin,
        output: process.stdout,
    });

    try {
        const answer = await readline.question(
            `${message}\nType START to continue: `
        );

        return answer === "START";
    } finally {
        readline.close();
    }
}

async function main() {
    const { values, tokens } = parseArgs({
        options: {
            live: { type: "boolean" },
            force: { type: "boolean" },
            help: { type: "boolean" },
            limit: { type: "string" },
            "imdb-ids": { type: "string" },
            "max-requests": { type: "string" },
            types: { type: "string" },
        },
        strict: true,
        allowPositionals: false,
        tokens: true,
    });

    const names = tokens
        .filter(token => token.kind === "option")
        .map(token => token.name);

    if (new Set(names).size !== names.length) {
        throw new Error("Duplicate command options");
    }

    if (values.help) {
        console.log(`
Artwork Synchronization

Default mode: dry run

Options:
  --live         Execute live synchronization
  --limit N      Maximum number of series (default: 10)
  --imdb-ids     Exact ranked IMDb IDs, comma-separated. Cannot be combined with --limit.
  --max-requests N  Cap download attempts and disable retries. Requires --imdb-ids.
  --types LIST   Comma-separated artwork types
  --force        Download artwork again
  --help         Display this help

Artwork types:
  series_poster
  series_backdrop
  season_poster

Examples:
  npm run update:artwork
  npm run update:artwork -- --limit 50
  npm run update:artwork -- --types series_poster
  npm run update:artwork -- --force

Live execution requires:
  METADATA_SYNC_ENABLED=true
  Interactive START confirmation
`);
        return;
    }

    if (
        values.limit !== undefined &&
        !/^[1-9]\d*$/.test(values.limit)
    ) {
        throw new Error("Invalid series limit");
    }

    if (values.limit !== undefined && values["imdb-ids"] !== undefined) {
        throw new Error("Use either --limit or --imdb-ids");
    }

    const options = {
        limit: values.limit === undefined ? undefined : Number(values.limit),
        imdbIds: values["imdb-ids"]?.split(","),
        maxRequests: parseRequestLimit(values["max-requests"]),

        dryRun: !values.live,
        confirmed: false,
        force: Boolean(values.force),

        ...(values.types === undefined
            ? {}
            : { types: values.types.split(",") }),
    };

    const config = createArtworkSyncConfig({
        ...options,
        confirmed: Boolean(values.live),
    });

    if (values.live) {
        const preview = await runArtworkSynchronization({
            ...options,
            dryRun: true,
            confirmed: false,
        });

        printArtworkReport(preview);

        options.confirmed = await confirmExecution(
            `Live artwork synchronization of up to ${config.limit} series.\n` +
            `Artwork types: ${config.types.join(", ")}\n` +
            `Planned requests: ${preview.plan.plannedRequests}\n` +
            (options.maxRequests === undefined ? "" : `Request cap: ${config.maxRequests}, no retries\n`) +
            `Force download: ${config.force ? "yes" : "no"}\n` +
            "File storage and database writes enabled."
        );

        if (!options.confirmed) {
            console.log("Synchronization cancelled.");
            return;
        }
    }

    const result = await runArtworkSynchronization(
        options,
        { onProgress: printArtworkProgress }
    );

    printArtworkReport(result);

    if (!result.dryRun && result.run.status !== "completed") {
        process.exitCode = 1;
    }
}

try {
    await main();
} catch {
    console.error(
        "Artwork command failed. Check configuration and synchronization status."
    );

    process.exitCode = 1;
} finally {
    await pool.end();
}
