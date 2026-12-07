import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';

vi.stubEnv('VITE_WATCHLIST_TMDB_PREVIEW', 'true');
const { default: App } = await import('./App.jsx');

const item = {
    rank: 1, tmdb_id: 63351, primary_title: 'Narcos', original_title: 'Narcos',
    start_year: 2015, end_year: 2017, season_count: 3, episode_count: 30,
    ranking_score: '10.543211111125', num_votes: 100,
    metadata: { provider: 'tmdb', rating: { averageRating: 8.2, numVotes: 100 } },
};
const unrated = {
    ...item, rank: 3, tmdb_id: 5, primary_title: 'Unrated title', original_title: 'Unrated title', ranking_score: '9.9999', num_votes: null,
    metadata: { provider: 'tmdb', rating: null },
};
const pendingScore = '10.443123456789';

function open(path) {
    const fetch = vi.fn(async url => {
        if (url.startsWith('/api/tmdb/rankings/')) return Response.json({
            totalCount: 3, items: [item, { rank: 2, unavailable: true, ranking_score: pendingScore }, unrated],
        });
        if (url === '/api/tmdb/series/63351') return Response.json({
            tmdbId: 63351, primaryTitle: 'Narcos', originalTitle: 'Narcos', titleType: 'Scripted',
            typicalEpisodeRuntimeMinutes: 45, ratings: { tmdb: { averageRating: 8.2, numVotes: 100 } },
        });
        if (url === '/api/tmdb/series/63351/seasons') return Response.json({
            tmdbId: 63351, seasons: [{ id: 8, seasonNumber: 0 }],
        });
        if (url === '/api/tmdb/series/63351/seasons/0') return Response.json({
            tmdbId: 63351, seasonNumber: 0, episodes: [
                { id: 1, episodeNumber: 1, name: 'Rated', tmdbRating: { averageRating: 8, numVotes: 17 } },
                { id: 2, episodeNumber: 2, name: 'Missing', tmdbRating: null },
            ],
        });
        return Response.json({ error: { code: 'SERIES_NOT_FOUND', message: 'Not found' } }, { status: 404 });
    });
    vi.stubGlobal('fetch', fetch);
    const router = createMemoryRouter([{ path: '*', element: <App /> }], { initialEntries: [path] });
    render(<RouterProvider router={router} />);
    return { fetch, router };
}

afterEach(() => vi.unstubAllGlobals());

it('navigates from the preview home by TMDB identity with rated and unrated episodes', async () => {
    const user = userEvent.setup();
    const { fetch, router } = open('/');
    const preview = within(screen.getByRole('region', { name: 'All-Time Best' }));
    const series = await preview.findByRole('link', { name: 'Narcos' });
    expect(series).toHaveAttribute('href', '/series/tmdb/63351');
    expect(series).toHaveTextContent('100 votes');
    expect(preview.getByText('Identity pending')).toBeVisible();
    expect(preview.getByText('TMDB match not yet verified.').closest('li')).toHaveTextContent(pendingScore);
    expect(preview.getByText('Not rated')).toBeVisible();
    await user.click(series);
    expect(router.state.location.pathname).toBe('/series/tmdb/63351');
    expect(await screen.findByRole('heading', { name: 'Narcos' })).toBeVisible();
    expect(screen.getByText(/Scripted/)).toBeVisible();
    expect(screen.getByText('Typical episode runtime')).toBeVisible();
    await user.click(await screen.findByRole('button', { name: 'Show episodes for season 0' }));
    expect(await screen.findByText('17 votes')).toBeVisible();
    expect(screen.getByText('Not rated')).toBeVisible();
    expect(fetch.mock.calls.every(([url]) => url.startsWith('/api/tmdb/'))).toBe(true);
});

it('keeps frozen positions and unavailable identities on ranking pages', async () => {
    open('/rankings?ranking=bestOfPoland');
    const list = within(await screen.findByRole('list', { name: 'TV series ranking' }));
    expect(list.getByRole('link', { name: 'Narcos' })).toHaveAttribute('href', '/series/tmdb/63351');
    expect(list.getByText('Identity pending')).toBeVisible();
    expect(list.getByText('10.54')).toBeVisible();
    const pending = list.getByRole('heading', { name: 'Identity pending' }).closest('li');
    expect(within(pending).getByText(pendingScore)).toBeVisible();
    expect(within(pending).getByText('TMDB match not yet verified.')).toBeVisible();
    expect(within(pending).queryByRole('link')).toBeNull();
    expect(list.getByText('No rating votes')).toBeVisible();
});

it('distinguishes operational TMDB metadata from the historical ranking source on About', () => {
    open('/about');
    expect(screen.getByText(/TMDB provides the series, season and episode information/)).toBeVisible();
    expect(screen.getByText(/ranking snapshots and custom scores were originally developed using historical IMDb datasets/)).toBeVisible();
    expect(screen.getByText(/not endorsed or certified by TMDB/)).toBeVisible();
});

it('supports canonical direct routes and never falls back to IMDb for a missing series', async () => {
    const { fetch } = open('/series/tmdb/123');
    expect(await screen.findByRole('heading', { name: 'Series Not Found' })).toBeVisible();
    expect(fetch.mock.calls.map(([url])=>url)).toEqual(['/api/tmdb/series/123']);
});

it.each(['/series/tmdb/4294967296', '/series/tmdb/abc', '/series/tt0903747'])(
    'rejects invalid or legacy identities on the preview route %s', async path => {
        const { fetch } = open(path);
        expect(await screen.findByRole('heading', { name: 'Page Not Found' })).toBeVisible();
        expect(fetch).not.toHaveBeenCalled();
    },
);
