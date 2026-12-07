import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';

import App from './App.jsx';
import { createRankingItem, createRankingResponse } from './test/fixtures/rankings.js';

const imdbId = 'tt0903747';
const detailsUrl = `/api/series/${imdbId}`;
const seasonsUrl = `${detailsUrl}/seasons`;
const episodesUrl = `${seasonsUrl}/1`;
const rankingUrl = '/api/rankings/longRunningSeries?limit=50&offset=100';
const seriesUrl = `/series/${imdbId}`;

const series = {
    id: '1',
    imdbId,
    primaryTitle: 'Breaking____Bad',
    originalTitle: 'Breaking Bad',
    titleType: 'tvSeries',
    startYear: 2008,
    endYear: 2013,
    runtimeMinutes: 45,
    seasonCount: 5,
    episodeCount: 62,
    ratings: {
        imdb: { averageRating: 9.5, numVotes: 2500000 },
        tmdb: { averageRating: 8.8, numVotes: 100 },
    },
    metadata: {
        provider: 'tmdb',
        overview: 'A chemistry teacher enters the drug trade.',
        genres: ['Drama', 'Crime'],
    },
    artwork: {
        poster: { url: '/artwork/tmdb/series-poster.jpg', width: 200, height: 300 },
        backdrop: { url: '/artwork/tmdb/series-backdrop.jpg', width: 780, height: 439 },
    },
};

const season = {
    id: '101',
    seasonNumber: 1,
    name: 'Season 1',
    airDate: '2008-01-20',
    episodeCount: 7,
    artwork: { poster: null },
};

const seasons = { imdbId, provider: 'tmdb', seasons: [season] };
const episodes = {
    imdbId,
    provider: 'tmdb',
    ...season,
    episodes: [{ id: '1001', episodeNumber: 1, name: 'Pilot', runtimeMinutes: 45 }],
};

function stubFetch(responsesByUrl) {
    const responses = new Map(Object.entries(responsesByUrl));

    const fetch = vi.fn(async (url) => {
        const queue = responses.get(url);

        if (!queue?.length) {
            throw new Error(`Unexpected request for ${url}`);
        }

        return queue.shift();
    });

    vi.stubGlobal('fetch', fetch);

    return fetch;
}

function requestUrls(fetch) {
    return fetch.mock.calls.map(([url]) => url);
}

function renderAt(url) {
    render(
        <MemoryRouter initialEntries={[url]}>
            <App />
        </MemoryRouter>,
    );
}

describe('Watchlist API integration at the fetch boundary', () => {
    it('loads rankings, series, seasons and episodes through the real frontend API client', async () => {
        const user = userEvent.setup();
        const ranking = createRankingResponse({
            ranking: 'longRunningSeries',
            offset: 100,
            totalCount: 123,
            items: [createRankingItem({ rank: 101 })],
        });
        const fetch = stubFetch({
            [rankingUrl]: [Response.json(ranking), Response.json(ranking)],
            [detailsUrl]: [Response.json(series)],
            [seasonsUrl]: [Response.json(seasons)],
            [episodesUrl]: [Response.json(episodes)],
        });
        renderAt('/?ranking=longRunningSeries&page=3');

        await user.click(await screen.findByRole('link', { name: 'Breaking Bad' }));
        expect(await screen.findByRole('heading', { name: 'Breaking Bad', level: 1 })).toBeVisible();
        const ratings = within(screen.getByRole('region', { name: 'Ratings' }));
        expect(ratings.queryByText('9.5 / 10')).not.toBeInTheDocument();
        expect(ratings.getByText('8.8 / 10')).toBeVisible();
        const backdrop = document.querySelector('.series-details-backdrop');
        expect(backdrop).toHaveAttribute('aria-hidden', 'true');
        expect(backdrop.querySelector('img')).toHaveAttribute('src', '/artwork/tmdb/series-backdrop.jpg');

        const seasonToggle = await screen.findByRole('button', { name: 'Show episodes for season 1' });
        expect(requestUrls(fetch)).toEqual([rankingUrl, detailsUrl, seasonsUrl]);

        await user.click(seasonToggle);
        expect(await screen.findByRole('heading', { name: 'Episode 1 · Pilot' })).toBeVisible();
        await user.click(seasonToggle);
        await user.click(seasonToggle);
        expect(screen.getByRole('heading', { name: 'Episode 1 · Pilot' })).toBeVisible();

        await user.click(screen.getByRole('link', { name: 'Back to rankings' }));
        expect(await screen.findByText('Page 3 / 3')).toBeVisible();
        expect(requestUrls(fetch)).toEqual([rankingUrl, detailsUrl, seasonsUrl, episodesUrl, rankingUrl]);

        for (const [, options] of fetch.mock.calls) {
            expect(options).toMatchObject({
                method: 'GET',
                headers: { Accept: 'application/json' },
                signal: expect.any(AbortSignal),
            });
        }
    });

    it('maps a structured catalogue 404 to the series not-found page', async () => {
        const fetch = stubFetch({
            [detailsUrl]: [
                Response.json({ error: { code: 'SERIES_NOT_FOUND', message: 'Series not found.' } }, { status: 404 }),
            ],
        });
        renderAt(seriesUrl);

        expect(await screen.findByRole('heading', { name: 'Series Not Found' })).toBeVisible();
        expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
        expect(requestUrls(fetch)).toEqual([detailsUrl]);
    });

    it('treats a non-JSON 404 as retryable and loads an empty season collection after recovery', async () => {
        const user = userEvent.setup();
        const fetch = stubFetch({
            [detailsUrl]: [
                new Response('<!doctype html><title>Proxy error</title>', {
                    status: 404,
                    headers: { 'content-type': 'text/html' },
                }),
                Response.json({ ...series, metadata: null, artwork: null }),
            ],
            [seasonsUrl]: [Response.json({ imdbId, provider: null, seasons: [] })],
        });
        renderAt(seriesUrl);

        const error = await screen.findByRole('alert');
        expect(error).toHaveTextContent('The server returned an unexpected response.');
        expect(screen.queryByRole('heading', { name: 'Series Not Found' })).not.toBeInTheDocument();
        expect(requestUrls(fetch)).toEqual([detailsUrl]);

        await user.click(within(error).getByRole('button', { name: 'Try again' }));

        expect(await screen.findByText('No season details available.')).toBeVisible();
        expect(screen.getByRole('heading', { name: 'Breaking Bad', level: 1 })).toBeVisible();
        expect(requestUrls(fetch)).toEqual([detailsUrl, detailsUrl, seasonsUrl]);
    });

    it('retries only the failed episode endpoint and preserves the series and season content', async () => {
        const user = userEvent.setup();
        const fetch = stubFetch({
            [detailsUrl]: [Response.json(series)],
            [seasonsUrl]: [Response.json(seasons)],
            [episodesUrl]: [
                Response.json({ error: { code: 'DATABASE_UNAVAILABLE', message: 'Try shortly.' } }, { status: 503 }),
                Response.json(episodes),
            ],
        });
        renderAt(seriesUrl);

        await user.click(await screen.findByRole('button', { name: 'Show episodes for season 1' }));
        const error = await screen.findByRole('alert');
        expect(error).toHaveTextContent('Unable to load episodes');
        expect(error).toHaveTextContent('Try shortly.');
        expect(screen.getByRole('heading', { name: 'Breaking Bad', level: 1 })).toBeVisible();
        expect(screen.getByRole('heading', { name: 'Season 1', level: 3 })).toBeVisible();

        await user.click(within(error).getByRole('button', { name: 'Try again' }));

        expect(await screen.findByRole('heading', { name: 'Episode 1 · Pilot' })).toBeVisible();
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
        expect(requestUrls(fetch)).toEqual([detailsUrl, seasonsUrl, episodesUrl, episodesUrl]);
    });
});
