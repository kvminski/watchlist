-- Apply only to an approved deployment database, never to the authoritative source.
-- Set login password interactively using psql \password.
CREATE ROLE watchlist_deployment_login LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
GRANT USAGE ON SCHEMA tmdb_catalogue TO watchlist_deployment_login;
GRANT SELECT, INSERT, UPDATE ON tmdb_catalogue.series, tmdb_catalogue.seasons,
    tmdb_catalogue.episodes, tmdb_catalogue.artwork_files, tmdb_catalogue.artwork_links
    TO watchlist_deployment_login;
