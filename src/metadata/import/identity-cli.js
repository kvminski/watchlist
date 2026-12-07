import { DatabaseSync } from 'node:sqlite';
import { parseArgs } from 'node:util';

const { values, positionals } = parseArgs({
    options: { limit: { type: 'string', default: '20' } },
    allowPositionals: true,
});
const [command] = positionals;
const limit = Number(values.limit);
if (positionals.length !== 1 || !['status', 'review'].includes(command)) {
    throw new Error('Choose status or review to inspect retained local identity evidence.');
}
if (!Number.isSafeInteger(limit) || limit < 1 || limit > 5000) {
    throw new Error('Limit must be between 1 and 5000.');
}

const path = new URL('../../../data/tmdb-catalogue-production/identity.sqlite', import.meta.url);
const ledger = new DatabaseSync(path, { readOnly: true });
try {
    const rows = command === 'status'
        ? ledger.prepare(`
            SELECT status, json_extract(evidence, '$.method') AS method, count(*) AS count
            FROM identity GROUP BY status, method ORDER BY status, method
        `).all()
        : ledger.prepare("SELECT * FROM identity WHERE status <> 'verified' ORDER BY rowid LIMIT ?")
            .all(limit).map(row => ({ ...row, evidence: JSON.parse(row.evidence) }));
    console.log(JSON.stringify(rows, null, 2));
} finally {
    ledger.close();
}
