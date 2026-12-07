
export const ARTWORK_TYPES = Object.freeze({
    SERIES_POSTER: "series_poster",
    SERIES_BACKDROP: "series_backdrop",
    SEASON_POSTER: "season_poster",
});

export const ARTWORK_SAMPLE = Object.freeze([
    Object.freeze({
        imdbId: "tt0903747",
        providerId: 1396,
        title: "Breaking Bad",
    }),
    Object.freeze({
        imdbId: "tt7366338",
        providerId: 87108,
        title: "Chernobyl",
    }),
    Object.freeze({
        imdbId: "tt1196946",
        providerId: 5920,
        title: "The Mentalist",
    }),
    Object.freeze({
        imdbId: "tt0773262",
        providerId: 1405,
        title: "Dexter",
    }),
    Object.freeze({
        imdbId: "tt1475582",
        providerId: 19885,
        title: "Sherlock",
    }),
    Object.freeze({
        imdbId: "tt5753856",
        providerId: 70523,
        title: "Dark",
    }),
    Object.freeze({
        imdbId: "tt6468322",
        providerId: 71446,
        title: "Money Heist",
    }),
    Object.freeze({
        imdbId: "tt10919420",
        providerId: 93405,
        title: "Squid Game",
    }),
    Object.freeze({
        imdbId: "tt7371666",
        providerId: 82798,
        title: "1983",
    }),
    Object.freeze({
        imdbId: "tt0098936",
        providerId: 1920,
        title: "Twin Peaks",
    }),
]);

export const ARTWORK_VARIANTS = Object.freeze({
    [ARTWORK_TYPES.SERIES_POSTER]: Object.freeze([
        "w185",
        "w342",
        "w500",
    ]),
    [ARTWORK_TYPES.SERIES_BACKDROP]: Object.freeze([
        "w300",
        "w780",
        "w1280",
    ]),
    [ARTWORK_TYPES.SEASON_POSTER]: Object.freeze([
        "w92",
        "w185",
        "w342",
    ]),
});

export const DEFAULT_ARTWORK_VARIANTS = Object.freeze({
    [ARTWORK_TYPES.SERIES_POSTER]: "w342",
    [ARTWORK_TYPES.SERIES_BACKDROP]: "w780",
    [ARTWORK_TYPES.SEASON_POSTER]: "w185",
});

export const ARTWORK_CONFIG = Object.freeze({
    provider: "tmdb",
    imageBaseUrl: "https://image.tmdb.org/t/p/",
    maxProductions: 10,
    maxEpisodesPerSeries: 3,
    maxMetadataRequests: 20,
    maxArtworkRequests: 180,
    requestDelayMs: 250,
    timeoutMs: 30000,
    maxImageBytes: 5 * 1024 * 1024,
    maxTotalBytes: 100 * 1024 * 1024,
    allowedContentTypes: Object.freeze([
        "image/jpeg",
        "image/png",
        "image/webp",
    ]),
});
