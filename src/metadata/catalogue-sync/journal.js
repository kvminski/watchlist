// The caller holds the shared production import lock for planning and writes.
export function openSyncJournal(database, { readOnly = false } = {}) {
    database.exec('PRAGMA busy_timeout = 5000');
    if (!readOnly) database.exec(`
        CREATE TABLE IF NOT EXISTS sync_run (
            id INTEGER PRIMARY KEY,
            started TEXT NOT NULL,
            request TEXT NOT NULL,
            window TEXT NOT NULL,
            plan TEXT,
            completed TEXT,
            planning_error TEXT,
            stop INTEGER NOT NULL DEFAULT 0
        );
        CREATE UNIQUE INDEX IF NOT EXISTS sync_one_unfinished
            ON sync_run ((1)) WHERE completed IS NULL;
    `);
    function decode(row) {
        if (!row) return null;
        return { ...row, request: JSON.parse(row.request), window: JSON.parse(row.window), plan: JSON.parse(row.plan),
            planning_error: JSON.parse(row.planning_error) };
    }
    function active() {
        return decode(database.prepare('SELECT * FROM sync_run WHERE completed IS NULL').get());
    }
    return {
        active,
        previous: () => decode(database.prepare('SELECT * FROM sync_run WHERE completed IS NOT NULL ORDER BY id DESC LIMIT 1').get()),
        checkpoint: () => decode(database.prepare(`
            SELECT * FROM sync_run WHERE completed IS NOT NULL AND json_extract(plan,'$.through') IS NOT NULL
            ORDER BY id DESC LIMIT 1
        `).get())?.plan.through ?? null,
        history: limit => database.prepare('SELECT * FROM sync_run ORDER BY id DESC LIMIT ?').all(limit).map(decode),
        begin(started, request, window) {
            database.prepare('INSERT INTO sync_run(started,request,window) VALUES (?,?,?)')
                .run(started, JSON.stringify(request), JSON.stringify(window));
            return active();
        },
        savePlan(id, plan) {
            database.prepare('UPDATE sync_run SET plan=? WHERE id=? AND plan IS NULL').run(JSON.stringify(plan), id);
        },
        resume(id) {
            database.prepare('UPDATE sync_run SET stop=0,planning_error=NULL WHERE id=? AND completed IS NULL').run(id);
        },
        failPlanning(id, error) {
            database.prepare('UPDATE sync_run SET planning_error=? WHERE id=? AND plan IS NULL').run(JSON.stringify({
                code: typeof error.code === 'string' ? error.code : 'SYNC_PLAN_FAILED',
                status: Number.isInteger(error.statusCode) ? error.statusCode : null,
            }), id);
        },
        closePlanning(id, timestamp) {
            database.prepare('UPDATE sync_run SET completed=? WHERE id=? AND plan IS NULL').run(timestamp, id);
        },
        stop() {
            return database.prepare('UPDATE sync_run SET stop=1 WHERE completed IS NULL').run().changes > 0;
        },
        stopped(id) {
            return Boolean(database.prepare('SELECT stop FROM sync_run WHERE id=?').get(id)?.stop);
        },
        finish(id, timestamp, status) {
            const run = active();
            if (run?.id !== id || run.plan?.targets.length !== status.total_series) return false;
            if (status.active_batch || status.completed_series !== status.total_series || status.pending_items || status.failed_items) {
                return false;
            }
            return database.prepare('UPDATE sync_run SET completed=? WHERE id=? AND plan IS NOT NULL AND completed IS NULL')
                .run(timestamp, id).changes === 1;
        },
    };
}
