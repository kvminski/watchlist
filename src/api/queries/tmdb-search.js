import { excludedCatalogueIds } from '../../metadata/catalogue-origin-policy.js';

const blocked = [...excludedCatalogueIds];
// Unicode decomposition and a few explicit letter mappings need no extension.
const fold = value => `translate(regexp_replace(lower(normalize(${value}, NFKD) COLLATE "und-x-icu"), '[̀-ͯ]', '', 'g'), 'łøđðı', 'loddi')`;

export const searchSql = `
WITH needle AS (SELECT ${fold('$1::text')} AS title),
titles AS (
    SELECT id, ${fold('name')} AS displayed,
        ${fold("coalesce(metadata->>'originalName', '')")} AS original
    FROM tmdb_catalogue.series
    WHERE NOT (id = ANY($4::int[]))
      AND NOT (coalesce(metadata->'originCountries', '[]'::jsonb) ?| ARRAY['IN','TR'])
), matches AS MATERIALIZED (
    SELECT id, displayed, CASE
        WHEN displayed = needle.title THEN 0
        WHEN original = needle.title THEN 1
        WHEN starts_with(displayed, needle.title) OR starts_with(original, needle.title) THEN 2
        ELSE 3 END AS relevance
    FROM titles CROSS JOIN needle
    WHERE strpos(displayed, needle.title) > 0 OR strpos(original, needle.title) > 0
), page AS (
    SELECT * FROM matches ORDER BY relevance, displayed COLLATE "C", id LIMIT $2 OFFSET $3
)
SELECT (SELECT count(*)::int FROM matches) AS total,
    coalesce(jsonb_agg(jsonb_build_object(
        'tmdb_id', s.id, 'title', s.name,
        'startYear', extract(year FROM s.first_air_date),
        'endYear', CASE WHEN s.metadata->>'status' IN ('Ended','Canceled')
            THEN left(s.metadata->>'lastAirDate', 4)::int END,
        'seasonCount', s.metadata->'seasonCount',
        'rating', CASE WHEN s.vote_count > 0 THEN s.vote_average END,
        'poster', CASE WHEN image.content_hash IS NOT NULL THEN jsonb_build_object(
            'url', '/api/tmdb/artwork/' || image.content_hash,
            'width', image.width, 'height', image.height) END
    ) ORDER BY page.relevance, page.displayed COLLATE "C", page.id)
    FILTER (WHERE s.id IS NOT NULL), '[]'::jsonb) AS items
FROM page JOIN tmdb_catalogue.series s USING(id)
LEFT JOIN LATERAL (
    SELECT f.content_hash, f.width, f.height
    FROM tmdb_catalogue.artwork_links l JOIN tmdb_catalogue.artwork_files f USING(content_hash)
    WHERE l.series_id = s.id AND l.kind = 'poster' AND l.state = 'verified'
    ORDER BY (l.variant = 'w342') DESC, l.id LIMIT 1
) image ON true
`;

export async function searchTmdbCatalogue(pool, query, page, limit) {
    const client = await pool.connect();
    let discard = false;
    try {
        await client.query('BEGIN READ ONLY');
        await client.query("SET LOCAL statement_timeout = '750ms'");
        const { rows: [result] } = await client.query(searchSql, [query, limit, (page - 1) * limit, blocked]);
        await client.query('COMMIT');
        return { ...result, page, limit };
    } catch (error) {
        try {
            await client.query('ROLLBACK');
        } catch {
            discard = true;
        }
        throw error;
    } finally {
        client.release(discard);
    }
}
