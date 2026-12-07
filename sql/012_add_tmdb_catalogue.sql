-- Additive catalogue. The migration runner must use a single transaction.
CREATE SCHEMA tmdb_catalogue;

CREATE TABLE tmdb_catalogue.series (
    id INTEGER PRIMARY KEY CHECK (id > 0),
    name TEXT NOT NULL CHECK (btrim(name) <> ''),
    first_air_date DATE,
    vote_average NUMERIC(5, 3) CHECK (vote_average BETWEEN 0 AND 10),
    vote_count INTEGER NOT NULL CHECK (vote_count >= 0),
    metadata JSONB NOT NULL CHECK (jsonb_typeof(metadata) = 'object'),
    fetched_at TIMESTAMPTZ NOT NULL,
    CHECK (vote_count > 0 OR vote_average IS NULL)
);

CREATE INDEX tmdb_series_votes_idx ON tmdb_catalogue.series (vote_count DESC, id);
CREATE INDEX tmdb_series_premiere_idx ON tmdb_catalogue.series (first_air_date DESC, id);

CREATE TABLE tmdb_catalogue.seasons (
    id INTEGER PRIMARY KEY CHECK (id > 0),
    series_id INTEGER NOT NULL REFERENCES tmdb_catalogue.series(id),
    season_number INTEGER NOT NULL CHECK (season_number >= 0),
    air_date DATE,
    vote_average NUMERIC(5, 3) CHECK (vote_average BETWEEN 0 AND 10),
    vote_count INTEGER CHECK (vote_count >= 0),
    metadata JSONB NOT NULL CHECK (jsonb_typeof(metadata) = 'object'),
    fetched_at TIMESTAMPTZ NOT NULL,
    UNIQUE (series_id, season_number),
    CHECK (vote_count IS DISTINCT FROM 0 OR vote_average IS NULL)
);

CREATE INDEX tmdb_season_premiere_idx ON tmdb_catalogue.seasons (air_date DESC, series_id)
    WHERE season_number >= 2;

CREATE TABLE tmdb_catalogue.episodes (
    id INTEGER PRIMARY KEY CHECK (id > 0),
    season_id INTEGER NOT NULL REFERENCES tmdb_catalogue.seasons(id),
    episode_number INTEGER NOT NULL CHECK (episode_number >= 0),
    air_date DATE,
    vote_average NUMERIC(5, 3) CHECK (vote_average BETWEEN 0 AND 10),
    vote_count INTEGER CHECK (vote_count >= 0),
    metadata JSONB NOT NULL CHECK (jsonb_typeof(metadata) = 'object'),
    fetched_at TIMESTAMPTZ NOT NULL,
    UNIQUE (season_id, episode_number),
    CHECK (vote_count IS DISTINCT FROM 0 OR vote_average IS NULL)
);

CREATE TABLE tmdb_catalogue.artwork_files (
    content_hash TEXT PRIMARY KEY CHECK (content_hash ~ '^[0-9a-f]{64}$'),
    storage_root TEXT NOT NULL CHECK (storage_root IN ('existing', 'catalogue')),
    storage_path TEXT NOT NULL,
    mime_type TEXT NOT NULL CHECK (mime_type IN ('image/jpeg', 'image/png', 'image/webp')),
    size_bytes INTEGER NOT NULL CHECK (size_bytes BETWEEN 1 AND 5242880),
    width INTEGER NOT NULL CHECK (width BETWEEN 1 AND 10000),
    height INTEGER NOT NULL CHECK (height BETWEEN 1 AND 10000),
    verified_at TIMESTAMPTZ NOT NULL,
    CHECK (storage_path = 'tmdb/' || left(content_hash, 2) || '/' || content_hash ||
        CASE mime_type WHEN 'image/jpeg' THEN '.jpg' WHEN 'image/png' THEN '.png' ELSE '.webp' END)
);

CREATE TABLE tmdb_catalogue.artwork_links (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    series_id INTEGER REFERENCES tmdb_catalogue.series(id),
    season_id INTEGER REFERENCES tmdb_catalogue.seasons(id),
    episode_id INTEGER REFERENCES tmdb_catalogue.episodes(id),
    kind TEXT NOT NULL,
    variant TEXT NOT NULL,
    source_path TEXT NOT NULL CHECK (source_path ~ '^/[a-zA-Z0-9_-]+\.(jpg|jpeg|png|webp)$'),
    content_hash TEXT REFERENCES tmdb_catalogue.artwork_files(content_hash),
    state TEXT NOT NULL CHECK (state IN ('verified', 'unavailable')),
    CHECK (num_nonnulls(series_id, season_id, episode_id) = 1),
    CHECK (
        (series_id IS NOT NULL AND (
            (kind = 'poster' AND variant IN ('w185', 'w342', 'w500'))
            OR (kind = 'backdrop' AND variant IN ('w300', 'w780', 'w1280'))
        ))
        OR (season_id IS NOT NULL AND kind = 'poster' AND variant IN ('w92', 'w185', 'w342'))
        OR (episode_id IS NOT NULL AND kind = 'still' AND variant IN ('w92', 'w185', 'w300'))
    ),
    CHECK ((state = 'verified') = (content_hash IS NOT NULL))
);

CREATE UNIQUE INDEX tmdb_series_artwork_idx
    ON tmdb_catalogue.artwork_links (series_id, kind, variant) WHERE series_id IS NOT NULL;
CREATE UNIQUE INDEX tmdb_season_artwork_idx
    ON tmdb_catalogue.artwork_links (season_id, kind, variant) WHERE season_id IS NOT NULL;
CREATE UNIQUE INDEX tmdb_episode_artwork_idx
    ON tmdb_catalogue.artwork_links (episode_id, kind, variant) WHERE episode_id IS NOT NULL;
CREATE INDEX tmdb_artwork_hash_idx ON tmdb_catalogue.artwork_links (content_hash);

CREATE TABLE tmdb_catalogue.ranking_snapshots (
    id TEXT PRIMARY KEY CHECK (id ~ '^[0-9a-f]{64}$'),
    policy_version TEXT NOT NULL CHECK (btrim(policy_version) <> ''),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE tmdb_catalogue.ranking_entries (
    snapshot_id TEXT NOT NULL REFERENCES tmdb_catalogue.ranking_snapshots(id),
    ranking TEXT NOT NULL CHECK (ranking IN (
        'allTimeBest', 'newReleases', 'returningSeries', 'bestOfPoland',
        'koreanDramas', 'bestMiniseries', 'longRunningSeries'
    )),
    rank INTEGER NOT NULL CHECK (rank > 0),
    series_id INTEGER NOT NULL REFERENCES tmdb_catalogue.series(id),
    PRIMARY KEY (snapshot_id, ranking, rank),
    UNIQUE (snapshot_id, ranking, series_id)
);

CREATE INDEX tmdb_ranking_series_idx ON tmdb_catalogue.ranking_entries (series_id);
