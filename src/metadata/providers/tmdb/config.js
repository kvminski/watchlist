export const TMDB_CONFIG = Object.freeze({
    baseUrl: 'https://api.themoviedb.org/3/',
    language: 'en-US',
    timeoutMs: 30000
});

export function getTmdbAccessToken() {
    const token = process.env.TMDB_READ_ACCESS_TOKEN;

    if (
        typeof token !== 'string' ||
        token.length === 0 ||
        /\s/.test(token)
    ) {
        throw new Error(
            'A valid TMDB_READ_ACCESS_TOKEN is required.'
        );
    }

    return token;
}
