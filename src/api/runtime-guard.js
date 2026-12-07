import pool from '../db.js';

const { rows: [role] } = await pool.query(`
    SELECT current_user = session_user AS direct_login,
           pg_has_role(current_user, to_regrole('watchlist_runtime'), 'USAGE') AS runtime_member,
           rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls AS administrative,
           has_database_privilege(current_user, current_database(), 'CREATE, TEMP') AS can_create,
           EXISTS (
               SELECT FROM pg_tables
               WHERE schemaname = 'tmdb_catalogue'
                 AND (has_any_column_privilege(current_user, format('%I.%I', schemaname, tablename), 'INSERT, UPDATE')
                   OR has_table_privilege(current_user, format('%I.%I', schemaname, tablename), 'DELETE, TRUNCATE, TRIGGER, REFERENCES'))
           ) AS can_write
    FROM pg_roles WHERE rolname = current_user
`).catch(async () => {
    await pool.end();
    throw new Error('Cannot verify the Watchlist API database role. Check the runtime connection settings.');
});

if (!role?.direct_login || !role.runtime_member || role.administrative || role.can_create || role.can_write) {
    await pool.end();
    throw new Error('Watchlist API requires the dedicated read-only database role.');
}
