
import { parseArgs } from "node:util";
import { createInterface } from "node:readline/promises";

import pool from "../../db.js";

import { createSyncConfig, parseRequestLimit } from "./config.js";
import { runMetadataSynchronization } from "./index.js";

import {
    getSynchronizationStatus,
    recoverInterruptedSynchronization,
} from "./lifecycle.js";

import {
    printSyncProgress,
    printSyncReport,
} from "./reporting.js";

async function confirmExecution(message, expected) {
    if (!process.stdin.isTTY || !process.stdout.isTTY) {
        throw new Error("Interactive confirmation required");
    }

    const readline = createInterface({
        input: process.stdin,
        output: process.stdout,
    });

    try {
        const answer = await readline.question(
            `${message}\nType ${expected} to continue: `
        );

        return answer === expected;
    } finally {
        readline.close();
    }
}

async function main() {
    const { values } = parseArgs({
        options: {
            live: { type: "boolean" },
            status: { type: "boolean" },
            recover: { type: "boolean" },
            help: { type: "boolean" },
            limit: { type: "string" },
            "imdb-ids": { type: "string" },
            "max-requests": { type: "string" },
            operation: { type: "string" },
        },
        strict: true,
        allowPositionals: false,
    });

    if (values.help) {
        console.log(`
Metadata Synchronization

Options:
  --live         Execute live synchronization
  --limit N      Maximum number of series (default: 10)
  --imdb-ids     Exact ranked IMDb IDs, comma-separated. Cannot be combined with --limit.
  --max-requests N  Cap request attempts and disable retries. Requires --imdb-ids.
  --operation    matching, metadata or full
  --status       Display synchronization history
  --recover      Recover interrupted synchronization
  --help         Display this help
`);
        return;
    }

    if (
        (values.status || values.recover) &&
        (
            values.live ||
            values.limit !== undefined ||
            values["imdb-ids"] !== undefined ||
            values["max-requests"] !== undefined ||
            values.operation !== undefined ||
            (values.status && values.recover)
        )
    ) {
        throw new Error("Conflicting command options");
    }

    if (values.status) {
        const status = await getSynchronizationStatus();

        console.log(`Provider: ${status.provider.code}`);
        console.log(
            `Active run: ${status.activeRun?.id ?? "none"}`
        );

        console.table(status.history.map(run => ({
            id: run.id,
            operation: run.operation,
            status: run.status,
            startedAt: run.started_at,
            finishedAt: run.finished_at,
            processed: run.processed_count,
            failed: run.failed_count,
            apiRequests: run.api_request_count,
            artworkRequests: run.artwork_request_count,
            downloadedBytes: run.downloaded_bytes,
        })));

        return;
    }

    if (values.recover) {
        const confirmed = await confirmExecution(
            "Recover interrupted synchronization?",
            "RECOVER"
        );

        if (!confirmed) {
            console.log("Recovery cancelled.");
            return;
        }

        const result =
            await recoverInterruptedSynchronization();

        console.log(
            result.recovered
                ? `Recovered run ${result.run.id}.`
                : "No interrupted synchronization found."
        );

        console.log(
            `Interrupted attempts: ${result.interruptedAttempts}`
        );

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

        operation: values.operation ?? "full",
        dryRun: !values.live,
        confirmed: false,
    };

    const config = createSyncConfig({
        ...options,
        confirmed: Boolean(values.live),
    });

    if (values.live) {
        options.confirmed = await confirmExecution(
            `Live synchronization of up to ${config.limit} series ` +
            `(${config.operation}). ` +
            (options.maxRequests === undefined ? "" : `At most ${config.maxRequests} requests with no retries. `) +
            "Database writes and API requests enabled.",
            "START"
        );

        if (!options.confirmed) {
            console.log("Synchronization cancelled.");
            return;
        }
    }

    const result = await runMetadataSynchronization(
        options,
        { onProgress: printSyncProgress }
    );

    printSyncReport(result);

    if (!result.dryRun && result.run.status !== "completed") {
        process.exitCode = 1;
    }
}

try {
    await main();
} catch {
    console.error(
        "Metadata command failed. Check configuration and synchronization status."
    );

    process.exitCode = 1;
} finally {
    await pool.end();
}
