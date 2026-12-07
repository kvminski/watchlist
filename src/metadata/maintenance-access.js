export async function assertMaintenanceAccess(pool) {
    const { rows: [role] } = await pool.query(`
        SELECT NOT rolsuper
               AND pg_has_role(current_user, to_regrole('watchlist_maintenance'), 'USAGE')
               AND has_column_privilege(current_user, 'tmdb_catalogue.series', 'name', 'UPDATE')
               AS allowed
        FROM pg_roles WHERE rolname = current_user
    `);
    if (!role?.allowed) throw new Error('Watchlist maintenance requires the dedicated catalogue maintenance role.');
}
