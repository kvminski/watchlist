export async function loadCanonicalArtwork(client) {
    const { rows } = await client.query(`
        SELECT l.source_path,l.variant,l.series_id,l.season_id,l.episode_id,l.kind,
            f.content_hash AS artwork_file_id,f.*
        FROM tmdb_catalogue.artwork_links l JOIN tmdb_catalogue.artwork_files f USING(content_hash)
        WHERE l.state='verified' AND f.storage_root='catalogue'
        ORDER BY l.id
    `);
    return rows;
}

export function indexCanonicalArtwork(rows) {
    const sources = new Map();
    for (const row of rows) {
        const key = `${row.variant}:${row.source_path}`;
        if (!sources.has(key)) sources.set(key, row);
    }
    return (path, variant) => sources.get(`${variant}:${path}`);
}
