export function openPilotCheckpoint(database) {
    database.exec(`
        CREATE TABLE IF NOT EXISTS target (
            id INTEGER PRIMARY KEY,
            rate INTEGER NOT NULL,
            result TEXT
        )
    `);
    const add = database.prepare('INSERT INTO target (id, rate) VALUES (?, ?)');
    const complete = database.prepare('UPDATE target SET result = ? WHERE id = ? AND result IS NULL');
    const list = database.prepare('SELECT * FROM target ORDER BY rowid');

    return {
        initialize(targets) {
            if (list.all().length) return;
            database.exec('BEGIN IMMEDIATE');
            try {
                if (!list.all().length) {
                    for (const { id, rate } of targets) add.run(id, rate);
                }
                database.exec('COMMIT');
            } catch (error) {
                database.exec('ROLLBACK');
                throw error;
            }
        },
        complete(id, result) {
            return complete.run(JSON.stringify(result), id).changes === 1;
        },
        list() {
            return list.all().map(row => ({
                ...row,
                result: row.result === null ? null : JSON.parse(row.result),
            }));
        },
    };
}
