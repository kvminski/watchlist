# Local catalogue search

The browser uses the same-origin `GET /api/tmdb/search` on the existing Express reader. The suggestions and results page share this endpoint and use the same local poster URLs as series details. Search has no dependency on ranking snapshots, provider credentials, synchronization, or externally hosted search services. It records no search history.

| Parameter | Default | Accepted values |
| --- | --- | --- |
| `q` | Empty | Up to 100 Unicode code points. A non-empty trimmed query needs at least two Unicode letters or numbers. ASCII control characters are rejected. |
| `page` | `1` | Integer from 1 to 200 |
| `limit` | `20` | Integer from 1 to 20. The header uses 6. |

Example request `GET /api/tmdb/search?q=narcos&page=1&limit=6`.

The JSON envelope contains `items`, the total match count `total`, `page`, and `limit`. Each item contains `tmdb_id`, `title`, `startYear`, `endYear`, `seasonCount`, `rating`, and `poster`. Unknown metadata, unrated series, and missing posters use null where applicable. A poster includes the local URL and image dimensions. A valid page beyond the available items has an empty list and the original total. An empty query returns zero items without accessing the database. Malformed input returns a structured HTTP 400 error.

## Matching and limits

PostgreSQL 17 compares the displayed and original titles. Its standard ICU Unicode collation supplies case conversion, and Unicode decomposition, common combining-mark removal and explicit mappings such as Ł to l cover Polish and other common accents. Partial matching uses literal substrings, so percent and underscore are ordinary characters. Exact displayed matches precede exact original matches, then prefixes, then other substrings. Normalized displayed title and canonical TMDB ID break ties. Duplicate titles from distinct series are preserved. No fuzzy matching or alternative-title metadata is used. Structured IN/TR origins and the approved TMDB ID blocklist are filtered before matching.

The search SQL runs with a 750 ms statement timeout inside a read-only transaction. It scans only series title and origin data, and resolves poster associations only for the returned page. PostgreSQL reuses existing keys and indexes. Search introduces no schema migration, index, extension or runtime permission change. The normal same-origin, loopback, rate-limit and error-redaction controls continue to apply.

## Browser behavior and testing

Header suggestions debounce for 300 ms and abort outdated calls. Responses are checked against the current request before display. The results page derives its query and page from `/search?q=...&page=...`; a new query starts on page one. The header supports Arrow keys, Enter, Escape, and an accessible clear button.

The HTTP contract and frontend behavior run with `npm run test:api` and `npm --prefix frontend run test:coverage`. The real SQL fixture in `src/api/tests/tmdb-search-postgres.test.js` runs only when explicitly pointed at an isolated PostgreSQL 17 socket with ICU via `WATCHLIST_SEARCH_FIXTURE_SOCKET` and `WATCHLIST_SEARCH_FIXTURE_PORT`. It creates session-local temporary tables and tests actual Unicode matching, relevance, literal wildcards and exclusions. Use the same capped PostgreSQL and API profile as the production rehearsal when measuring concurrency.
