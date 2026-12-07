import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import App from './App.jsx';
import { getRanking } from './api/rankings.js';
import { ApiError } from './api/client.js';
import { getSeasonDetails, getSeriesDetails, getSeriesSeasons } from './api/series.js';
import { createRankingItem, createRankingResponse } from './test/fixtures/rankings.js';

vi.mock('./api/rankings.js', () => ({ getRanking: vi.fn() }));
vi.mock('./api/series.js', () => ({
    getSeriesDetails: vi.fn(),
    getSeriesSeasons: vi.fn(),
    getSeasonDetails: vi.fn(),
}));

const seriesDetails = {
    imdbId: 'tt0903747',
    primaryTitle: 'Breaking Bad',
    titleType: 'tvSeries',
    startYear: 2008,
    endYear: 2013,
    ratings: { imdb: { averageRating: 9.5, numVotes: 2500000 }, tmdb: null },
    metadata: { overview: 'A chemistry teacher enters the drug trade.' },
    artwork: {
        poster: { url: '/artwork/poster.jpg', width: 200, height: 300 },
    },
};

function renderAt(url) {
    const router = createMemoryRouter([{ path: '*', element: <App /> }], {
        initialEntries: [url],
    });

    render(<RouterProvider router={router} />);
    return router;
}

describe('Series details navigation', () => {
    beforeEach(() => {
        getRanking.mockReset();
        getRanking.mockImplementation(async (ranking, { offset }) =>
            createRankingResponse({ ranking, offset, totalCount: 123 }),
        );
        getSeriesDetails.mockReset();
        getSeriesDetails.mockImplementation(async (imdbId) => ({ ...seriesDetails, imdbId }));
        getSeasonDetails.mockReset();
        getSeriesSeasons.mockReset();
        getSeriesSeasons.mockImplementation(async (imdbId) => ({ imdbId, provider: null, seasons: [] }));
        vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    });

    it('shows five series per homepage preview and opens the full ranking', async () => {
        const user = userEvent.setup();
        const items = Array.from({ length: 6 }, (_, index) => createRankingItem({
            id: String(index),
            imdb_id: `tt000000${index}`,
            primary_title: `Series ${index + 1}`,
            original_title: `Series ${index + 1}`,
            rank: index + 1,
            start_year: index === 0 ? 2023 : null,
            end_year: index === 0 ? 2025 : null,
            metadata: index === 0 ? { provider: 'tmdb', rating: { averageRating: 8.67 } } : null,
        }));
        getRanking.mockImplementation(async (ranking, options) => createRankingResponse({
            ranking,
            items: options.limit === 5 ? items : [createRankingItem()],
        }));
        const router = renderAt('/');
        expect(screen.getByText('No streaming, just discovery.')).toBeVisible();
        expect(screen.getByRole('heading', { name: 'Discover TV series' })).toHaveAttribute('data-accent');
        expect(screen.getByRole('heading', { name: 'Best of Poland' })).not.toHaveAttribute('data-accent');
        expect(screen.getByRole('link', { name: 'Home' })).toHaveAttribute('aria-current', 'page');
        const preview = within(screen.getByRole('region', { name: 'Best of Poland' }));
        const first = await preview.findByRole('link', { name: 'Series 1' });
        expect(first).toHaveTextContent('#1');
        expect(first).toHaveAccessibleDescription('2023 – 2025 8.7 TMDB');
        expect(preview.getByRole('link', { name: 'Series 2' })).not.toHaveTextContent(/TMDB|Unknown year/);
        expect(preview.getAllByRole('listitem')).toHaveLength(5);
        const rankingLinks = screen.getAllByRole('link', { name: /^View ranking/ });
        expect(rankingLinks).toHaveLength(7);
        for (const link of rankingLinks) {
            expect(link.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
            expect(link).toHaveTextContent(/^View ranking$/);
            const region = within(link.closest('section'));
            const heading = within(region.getByRole('heading', { level: 2 }));
            expect(heading.getByRole('link')).toHaveAttribute('href', link.getAttribute('href'));
        }
        expect(getRanking).toHaveBeenCalledTimes(7);
        expect(getRanking).toHaveBeenCalledWith('bestOfPoland', { limit: 5, signal: expect.any(AbortSignal) });

        await user.click(preview.getByRole('link', { name: 'View ranking for Best of Poland' }));
        expect(router.state.location.pathname).toBe('/rankings');
        expect(router.state.location.search).toBe('?ranking=bestOfPoland');
        expect(await screen.findByRole('list', { name: 'TV series ranking' })).toBeVisible();
        expect(getRanking).toHaveBeenLastCalledWith('bestOfPoland', {
            limit: 50, offset: 0, signal: expect.any(AbortSignal),
        });
    });

    it.each(['pointer', 'keyboard'])('retains the main focus target for %s series navigation', async (input) => {
        const user = userEvent.setup();
        renderAt('/');
        const preview = within(screen.getByRole('region', { name: 'All-Time Best' }));
        const link = await preview.findByRole('link', { name: 'Breaking Bad' });

        if (input === 'pointer') {
            await user.click(link);
        } else {
            link.focus();
            await user.keyboard('{Enter}');
        }

        expect(await screen.findByRole('heading', { name: 'Breaking Bad', level: 1 })).toBeVisible();
        const main = screen.getByRole('main');
        expect(main).toHaveFocus();
        if (input === 'pointer') {
            expect(main).toHaveAttribute('data-pointer-navigation', 'true');
        } else {
            expect(main).not.toHaveAttribute('data-pointer-navigation');
        }
    });

    it('keeps other homepage previews available when a single ranking fails', async () => {
        const user = userEvent.setup();
        getRanking.mockRejectedValueOnce(new Error('Preview unavailable'));
        getRanking.mockResolvedValueOnce(createRankingResponse({ items: [], totalCount: 0 }));
        renderAt('/');

        const failed = within(screen.getByRole('region', { name: 'All-Time Best' }));
        expect(await failed.findByRole('alert')).toHaveTextContent('Preview unavailable');
        expect(await screen.findByText('No series in this ranking yet.')).toBeVisible();
        expect(within(screen.getByRole('region', { name: 'Korean Dramas' })).getByRole('link', { name: 'Breaking Bad' })).toBeVisible();
        await user.click(failed.getByRole('button', { name: 'Try again' }));
        await user.click(await failed.findByRole('link', { name: 'Breaking Bad' }));
        expect(await screen.findByRole('link', { name: 'Back to home' })).toHaveAttribute('href', '/');
    });

    it('lets keyboard users skip the header and enter the rankings controls', async () => {
        const user = userEvent.setup();
        const router = renderAt('/rankings');
        await screen.findByRole('link', { name: 'Breaking Bad' });

        const skip = screen.getByRole('link', { name: 'Skip to main content' });
        const main = screen.getByRole('main');
        expect(skip).toHaveAttribute('href', `#${main.id}`);

        await user.tab();
        expect(skip).toHaveFocus();
        await user.keyboard('{Enter}');
        expect(main).toHaveFocus();
        expect(router.state.location.hash).toBe('');

        await user.tab();
        expect(screen.getByRole('button', { name: 'All-Time Best' })).toHaveFocus();
    });

    it('preserves explicit legacy ranking URLs and their pagination', async () => {
        renderAt('/?ranking=overall&page=2');

        expect(await screen.findByRole('heading', { name: 'Overall Ranking' })).toBeVisible();
        expect(screen.getByText('Page 2 / 3')).toBeVisible();
        expect(getRanking).toHaveBeenLastCalledWith('overall', {
            limit: 50, offset: 50, signal: expect.any(AbortSignal),
        });
    });

    it('links to all seven rankings from a series page and tracks the selected ranking', async () => {
        const user = userEvent.setup();
        const router = renderAt('/series/tt0903747');
        expect(await screen.findByRole('heading', { name: 'Breaking Bad', level: 1 })).not.toHaveAttribute('data-accent');
        const toggle = screen.getByRole('button', { name: 'Rankings', exact: true });
        expect(toggle).toHaveAttribute('aria-expanded', 'false');
        await user.click(toggle);
        const links = within(screen.getByRole('list', { name: 'Rankings' }));

        expect(links.getAllByRole('link')).toHaveLength(7);
        expect(links.getAllByRole('link').map(link => link.textContent)).toEqual([
            'All-Time Best', 'New Releases', 'Returning Series', 'Best of Poland',
            'Korean Dramas', 'Best Miniseries', 'Long-running Series',
        ]);
        expect(links.queryByRole('link', { name: 'About' })).not.toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'About' })).toHaveAttribute('href', '/about');
        expect(links.getByRole('link', { name: 'All-Time Best' })).toHaveAttribute('href', '/rankings');
        const korean = links.getByRole('link', { name: 'Korean Dramas' });
        expect(korean).not.toHaveAttribute('aria-current');

        await user.click(korean);
        expect(router.state.location.search).toBe('?ranking=koreanDramas');
        expect(await screen.findByRole('heading', { name: 'Korean Dramas', level: 2 })).toBeVisible();
        expect(screen.queryByRole('list', { name: 'Rankings' })).not.toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: 'Rankings', exact: true }));
        expect(within(screen.getByRole('list', { name: 'Rankings' })).getByRole('link', { name: 'Korean Dramas' }))
            .toHaveAttribute('aria-current', 'page');

        await act(() => router.navigate(-1));
        expect(await screen.findByRole('heading', { name: 'Breaking Bad', level: 1 })).toBeVisible();
        expect(screen.queryByRole('list', { name: 'Rankings' })).not.toBeInTheDocument();
    });

    it('supports keyboard disclosure, Escape and outside dismissal in the header', async () => {
        const user = userEvent.setup();
        renderAt('/about');
        const toggle = screen.getByRole('button', { name: 'Rankings', exact: true });
        toggle.focus();
        await user.keyboard('{Enter}');
        expect(toggle).toHaveAttribute('aria-expanded', 'true');
        await user.tab();
        expect(screen.getByRole('link', { name: 'All-Time Best' })).toHaveFocus();
        await user.keyboard('{Escape}');
        expect(toggle).toHaveFocus();
        expect(toggle).toHaveAttribute('aria-expanded', 'false');

        await user.click(toggle);
        await user.click(screen.getByRole('heading', { name: 'About Watchlist' }));
        expect(toggle).toHaveAttribute('aria-expanded', 'false');
    });

    it('opens on desktop mouse hover and keeps the dropdown available during pointer and focus travel', async () => {
        vi.stubGlobal('matchMedia', query => Object.assign(new EventTarget(), {
            matches: query.includes('pointer: fine'),
        }));

        try {
            const user = userEvent.setup();
            renderAt('/about');
            const trigger = screen.getByRole('button', { name: 'Rankings', exact: true });
            await user.hover(trigger);
            expect(trigger).toHaveAttribute('aria-expanded', 'true');

            const links = within(screen.getByRole('list', { name: 'Rankings' })).getAllByRole('link');
            expect(links).toHaveLength(7);
            await user.hover(links[0]);
            act(() => links[0].focus());
            await user.unhover(links[0]);
            await act(async () => new Promise(resolve => setTimeout(resolve, 175)));
            expect(trigger).toHaveAttribute('aria-expanded', 'true');

            await user.keyboard('{Escape}');
            expect(trigger).toHaveFocus();
            expect(trigger).toHaveAttribute('aria-expanded', 'false');

            fireEvent.pointerOver(trigger, { pointerType: 'touch' });
            expect(trigger).toHaveAttribute('aria-expanded', 'false');
            await user.hover(trigger);
            act(() => trigger.blur());
            await user.unhover(trigger);
            await waitFor(() => expect(trigger).toHaveAttribute('aria-expanded', 'false'));
        } finally {
            vi.unstubAllGlobals();
        }
    });

    it('offers ranking, home, About and GitHub destinations from the mobile disclosure', async () => {
        const user = userEvent.setup();
        renderAt('/about');
        const menu = screen.getByRole('button', { name: 'Navigation menu' });
        await user.click(menu);
        expect(menu).toHaveAttribute('aria-expanded', 'true');
        expect(screen.getByRole('list', { name: 'Rankings' })).toBeVisible();
        expect(screen.getByRole('link', { name: 'Home', exact: true })).toHaveAttribute('href', '/');
        expect(screen.getByRole('link', { name: 'About' })).toHaveAttribute('href', '/about');
        expect(screen.getByRole('link', { name: 'GitHub' })).toHaveAttribute('href', 'https://github.com/kvminski/watchlist');
        await user.keyboard('{Escape}');
        expect(menu).toHaveAttribute('aria-expanded', 'false');
        expect(menu).toHaveFocus();
    });

    it('closes the open navigation when crossing the desktop breakpoint', async () => {
        const layout = new EventTarget();
        vi.stubGlobal('matchMedia', () => layout);

        try {
            const user = userEvent.setup();
            renderAt('/about');
            const menu = screen.getByRole('button', { name: 'Navigation menu' });
            await user.click(menu);
            expect(menu).toHaveAttribute('aria-expanded', 'true');

            act(() => layout.dispatchEvent(new Event('change')));

            expect(menu).toHaveAttribute('aria-expanded', 'false');
            expect(screen.queryByRole('list', { name: 'Rankings' })).not.toBeInTheDocument();
        } finally {
            vi.unstubAllGlobals();
        }
    });

    it('labels calendar rankings with the year returned by the API', async () => {
        getRanking.mockResolvedValueOnce(createRankingResponse({ ranking: 'newReleases', year: 2090 }));
        renderAt('/?ranking=newReleases');

        expect(await screen.findByRole('heading', { name: 'New Releases · 2090' })).toBeVisible();
    });

    it('includes the year in an empty calendar ranking', async () => {
        getRanking.mockResolvedValueOnce(createRankingResponse({
            ranking: 'returningSeries', year: 2090, totalCount: 0, items: [],
        }));
        renderAt('/?ranking=returningSeries');

        expect(await screen.findByText('No TV series found for calendar year 2090.')).toBeVisible();
    });

    it('opens About from rankings and preserves navigation history', async () => {
        const user = userEvent.setup();
        const router = renderAt('/?ranking=longRunningSeries&page=3');
        await screen.findByText('Page 3 / 3');

        await user.click(screen.getByRole('link', { name: 'About' }));

        expect(router.state.location.pathname).toBe('/about');
        expect(screen.getByRole('main')).toHaveFocus();
        expect(screen.getByRole('link', { name: 'About' })).toHaveAttribute('aria-current', 'page');
        expect(screen.getByRole('button', { name: 'Rankings', exact: true })).toHaveAttribute('data-active', 'false');
        expect(getRanking).toHaveBeenCalledTimes(1);

        await act(() => router.navigate(-1));
        expect(await screen.findByText('Page 3 / 3')).toBeInTheDocument();
    });

    it('presents the project, discovery features and verified technology stack', () => {
        renderAt('/about');

        const intro = within(screen.getByRole('heading', { name: 'About Watchlist' }).closest('header'));
        expect(intro.getByText('No streaming, just discovery.')).toBeVisible();
        expect(intro.getByText('An independent TV series discovery and software quality assurance project.')).toBeVisible();
        const project = screen.getByRole('region', { name: 'The project' });
        expect(project).toHaveTextContent('personal, non-commercial portfolio project');
        expect(project).toHaveTextContent('without advertisements, subscriptions or payments');
        const explore = screen.getByRole('region', { name: 'What you can explore' });
        expect(within(explore).getAllByRole('listitem')).toHaveLength(3);
        const discovery = screen.getByRole('region', { name: 'Discovery, not streaming' });
        expect(discovery).toHaveTextContent('It does not host, stream or provide downloads of TV series.');
        expect(within(discovery).queryByText('No streaming, just discovery.')).not.toBeInTheDocument();
        const behind = within(screen.getByRole('region', { name: 'Behind the project' }));
        expect(behind.getByText('Frontend')).toBeVisible();
        expect(behind.getByText('Backend & data')).toBeVisible();
        expect(behind.getByText('Quality assurance')).toBeVisible();
        expect(behind.getByText('PostgreSQL')).toBeVisible();
        expect(behind.getByRole('link', { name: 'Explore the source code on GitHub' }))
            .toHaveAttribute('href', 'https://github.com/kvminski/watchlist');
        const credits = within(screen.getByRole('region', { name: 'Data & Acknowledgements' }));
        expect(credits.getByRole('region', { name: 'Historical ranking data' })).toBeVisible();
        expect(credits.getByRole('region', { name: 'The Movie Database (TMDB)' })).toBeVisible();
    });

    it('shows the TMDB logo and required notice on direct About navigation', () => {
        renderAt('/about');

        expect(screen.getByRole('heading', { name: 'About Watchlist', level: 1 })).toBeVisible();
        expect(screen.getByRole('region', { name: 'The Movie Database (TMDB)' })).toBeVisible();
        expect(screen.getByRole('img', { name: 'The Movie Database (TMDB)' }))
            .toHaveAttribute('src', '/tmdb-logo.svg');
        expect(screen.getByRole('link', { name: 'The Movie Database (TMDB)' }))
            .toHaveAttribute('href', 'https://www.themoviedb.org');
        expect(screen.getByText('This product uses the TMDB API but is not endorsed or certified by TMDB.'))
            .toBeVisible();
        expect(screen.getByRole('link', { name: 'Visit themoviedb.org' }))
            .toHaveAttribute('href', 'https://www.themoviedb.org');
        expect(screen.getByText('A special thank you to the TMDB team and its global community of contributors for making this project possible.'))
            .toBeVisible();
        expect(getRanking).not.toHaveBeenCalled();
        expect(getSeriesDetails).not.toHaveBeenCalled();
    });

    it('credits historical IMDb data and explains the two rating concepts', () => {
        renderAt('/about');

        const attribution = screen.getByRole('region', { name: 'Historical ranking data' });
        expect(attribution).toHaveTextContent(
            'Information courtesy of IMDb (https://www.imdb.com). Used with permission.',
        );
        expect(within(attribution).getByRole('link', { name: 'https://www.imdb.com' }))
            .toHaveAttribute('href', 'https://www.imdb.com');
        expect(attribution).toHaveTextContent('IMDb is no longer an active metadata or ratings provider');
        const ratings = within(screen.getByRole('region', { name: 'Rankings & Ratings' }));
        expect(ratings.getByText('Watchlist Score')).toBeVisible();
        expect(ratings.getByText('TMDB Rating')).toBeVisible();
        expect(ratings.getByText(/maintained independently of current TMDB community ratings and are not automatically recalculated/)).toBeVisible();
        expect(ratings.getByText('Watchlist Scores are not limited to the traditional 10-point rating scale.')).toBeVisible();
        expect(ratings.getByText(/Catalogue information and ratings are refreshed manually when needed/)).toBeVisible();
    });

    it('opens a canonical series URL by keyboard and restores the ranking through browser history', async () => {
        const user = userEvent.setup();
        const router = renderAt('/?ranking=longRunningSeries&page=3');
        const seriesLink = await screen.findByRole('link', { name: 'Breaking Bad' });

        expect(seriesLink).toHaveAttribute('href', '/series/tt0903747');
        expect(screen.getByText('Page 3 / 3')).toBeInTheDocument();
        expect(getRanking).toHaveBeenLastCalledWith('longRunningSeries', {
            limit: 50, offset: 100, signal: expect.any(AbortSignal),
        });

        seriesLink.focus();
        await user.keyboard('{Enter}');

        expect(router.state.location.pathname).toBe('/series/tt0903747');
        expect(screen.getByRole('main')).toHaveFocus();
        expect(await screen.findByRole('heading', { name: 'Breaking Bad', level: 1 })).toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'Back to rankings' }))
            .toHaveAttribute('href', '/?ranking=longRunningSeries&page=3');
        expect(screen.getByRole('button', { name: 'Rankings', exact: true })).toHaveAttribute('data-active', 'false');
        expect(getRanking).toHaveBeenCalledTimes(1);

        await act(() => router.navigate(-1));
        expect(await screen.findByText('Page 3 / 3')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Long-running Series' })).toHaveAttribute('aria-pressed', 'true');
        expect(screen.getByRole('button', { name: 'Rankings', exact: true })).toHaveAttribute('data-active', 'true');

        await act(() => router.navigate(1));
        expect(await screen.findByRole('heading', { name: 'Breaking Bad', level: 1 })).toBeInTheDocument();
    });

    it('opens a direct series URL and links back to rankings', async () => {
        const user = userEvent.setup();
        renderAt('/series/tt12345678901234567890');

        expect(await screen.findByRole('heading', { name: 'Breaking Bad', level: 1 })).toBeInTheDocument();
        expect(getSeriesDetails).toHaveBeenCalledExactlyOnceWith(
            'tt12345678901234567890',
            { signal: expect.any(AbortSignal) },
        );
        expect(getRanking).not.toHaveBeenCalled();

        await user.click(screen.getByRole('link', { name: 'Back to rankings' }));
        expect(await screen.findByRole('link', { name: 'Breaking Bad' })).toBeInTheDocument();
    });

    it.each([
        '/unknown',
        '/series/',
        '/series/not-an-imdb-id',
        '/series/tt123456',
        '/series/tt123456789012345678901',
        '/series/tt0903747/extra',
    ])('shows Page Not Found for %s', (url) => {
        renderAt(url);

        expect(screen.getByRole('heading', { name: 'Page Not Found' })).toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'Back to rankings' })).toHaveAttribute('href', '/rankings');
        expect(getRanking).not.toHaveBeenCalled();
        expect(getSeriesDetails).not.toHaveBeenCalled();
    });

    it.each([
        '?ranking=unknown&page=0',
        '?ranking=globalFavorites',
        '?ranking=newReleases&ranking=koreanDramas&page=2&page=3',
        '?page=1.5',
        '?page=2e3',
        '?page=9007199254740991',
    ])('defaults invalid ranking parameters in %s', async (search) => {
        renderAt('/' + search);
        await screen.findByRole('link', { name: 'Breaking Bad' });

        expect(getRanking).toHaveBeenCalledExactlyOnceWith('allTimeBest', {
            limit: 50, offset: 0, signal: expect.any(AbortSignal),
        });
    });

    it('writes ranking and page changes into browser history', async () => {
        const user = userEvent.setup();
        const router = renderAt('/?ranking=newReleases&page=2');

        await screen.findByText('Page 2 / 3');
        await user.click(screen.getByRole('button', { name: 'Korean Dramas' }));
        expect(router.state.location.search).toBe('?ranking=koreanDramas');
        await screen.findByText('Page 1 / 3');

        const next = screen.getByRole('button', { name: 'Next' });
        next.focus();
        await user.keyboard('{Enter}');
        expect(screen.getByRole('heading', { name: 'TV Series Rankings', level: 1 })).toHaveFocus();
        expect(router.state.location.search).toBe('?ranking=koreanDramas&page=2');

        await act(() => router.navigate(-1));
        expect(await screen.findByText('Page 1 / 3')).toBeInTheDocument();
    });

    it('aborts an in-flight ranking request when leaving the rankings route', async () => {
        getRanking.mockImplementation(() => new Promise(() => {}));
        const router = renderAt('/rankings');

        await waitFor(() => expect(getRanking).toHaveBeenCalledTimes(1));
        const { signal } = getRanking.mock.calls[0][1];

        await act(() => router.navigate('/series/tt0903747'));

        expect(signal.aborted).toBe(true);
    });

    it('loads the synopsis, local poster and season collection without requesting episodes', async () => {
        renderAt('/series/tt0903747');

        expect(screen.getByRole('status')).toHaveTextContent('Loading series details');
        expect(getSeriesSeasons).not.toHaveBeenCalled();
        expect(await screen.findByRole('heading', { name: 'Breaking Bad', level: 1 })).toBeInTheDocument();
        expect(screen.getByText(seriesDetails.metadata.overview)).toBeInTheDocument();
        expect(document.querySelector('main img')).toHaveAttribute('src', '/artwork/poster.jpg');
        expect(document.querySelector('main img')).toHaveAttribute('alt', '');
        const hero = within(document.querySelector('.series-details-content'));
        expect(hero.getByRole('region', { name: 'Ratings' })).toHaveTextContent('Unavailable');
        expect(document.querySelector('.series-details-backdrop')).toBeNull();
        expect(hero.getByText('2008 – 2013 · TV series')).toBeVisible();
        expect(screen.queryByRole('region', { name: 'Series information' })).not.toBeInTheDocument();
        expect(getSeriesDetails).toHaveBeenCalledExactlyOnceWith(
            'tt0903747',
            { signal: expect.any(AbortSignal) },
        );
        expect(await screen.findByText('No season details available.')).toBeVisible();
        expect(getSeriesSeasons).toHaveBeenCalledExactlyOnceWith(
            'tt0903747',
            { signal: expect.any(AbortSignal) },
        );
        expect(getSeasonDetails).not.toHaveBeenCalled();
    });

    it.each([null, { overview: '   ' }])('handles missing synopsis and poster with metadata %j', async (metadata) => {
        getSeriesDetails.mockResolvedValueOnce({ ...seriesDetails, metadata, artwork: null });
        renderAt('/series/tt0903747');

        expect(await screen.findByText('No synopsis available.')).toBeInTheDocument();
        expect(document.querySelector('main .artwork__placeholder')).toHaveAttribute('aria-hidden', 'true');
    });

    it('shows a catalogue-specific not-found result for an unknown valid IMDb ID', async () => {
        getSeriesDetails.mockRejectedValueOnce(new ApiError('Series not found.', 404, 'SERIES_NOT_FOUND'));
        renderAt('/series/tt9999999');

        expect(await screen.findByRole('heading', { name: 'Series Not Found' })).toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'Back to rankings' })).toHaveAttribute('href', '/rankings');
        expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
        expect(getSeriesSeasons).not.toHaveBeenCalled();
    });

    it('offers retry for a request failure and recovers on success', async () => {
        const user = userEvent.setup();
        getSeriesDetails.mockRejectedValueOnce(new ApiError('Service unavailable.', 503, 'DATABASE_UNAVAILABLE'));
        renderAt('/series/tt0903747');

        expect(await screen.findByRole('alert')).toHaveTextContent('Unable to load series details');
        expect(screen.getByRole('alert')).toHaveTextContent('Service unavailable.');
        await user.click(screen.getByRole('button', { name: 'Try again' }));

        expect(await screen.findByRole('heading', { name: 'Breaking Bad', level: 1 })).toBeInTheDocument();
        expect(getSeriesDetails).toHaveBeenCalledTimes(2);
    });

    it.each([
        null,
        { ...seriesDetails, imdbId: 'tt9999999' },
        { ...seriesDetails, primaryTitle: null },
        { ...seriesDetails, primaryTitle: ' ' },
    ])('shows a recoverable error for an invalid details response', async (details) => {
        getSeriesDetails.mockResolvedValueOnce(details);
        renderAt('/series/tt0903747');

        expect(await screen.findByRole('alert')).toHaveTextContent('The server returned unexpected series details.');
    });

    it.each(['resolve', 'reject'])('cancels the old request and ignores its late %s after changing IDs', async (settlement) => {
        let finishPrevious;
        getSeriesDetails.mockImplementationOnce(() => new Promise((resolve, reject) => {
            finishPrevious = settlement === 'resolve'
                ? () => resolve(seriesDetails)
                : () => reject(new Error('Late failure'));
        }));
        getSeriesDetails.mockResolvedValueOnce({
            ...seriesDetails,
            imdbId: 'tt0944947',
            primaryTitle: 'Game of Thrones',
        });

        const router = renderAt('/series/tt0903747');
        const { signal } = getSeriesDetails.mock.calls[0][1];

        await act(() => router.navigate('/series/tt0944947'));
        expect(signal.aborted).toBe(true);
        await act(() => finishPrevious());

        expect(screen.getByRole('heading', { name: 'Game of Thrones', level: 1 })).toBeInTheDocument();
        expect(screen.queryByRole('heading', { name: 'Breaking Bad' })).not.toBeInTheDocument();
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('replaces the season collection and aborts its old request when the series changes', async () => {
        getSeriesSeasons.mockImplementationOnce(() => new Promise(() => {}));
        getSeriesSeasons.mockResolvedValueOnce({
            imdbId: 'tt0944947',
            seasons: [{ seasonNumber: 1, name: 'The new collection' }],
        });
        const router = renderAt('/series/tt0903747');

        expect(await screen.findByText('Loading seasons…')).toBeInTheDocument();
        const { signal } = getSeriesSeasons.mock.calls[0][1];

        await act(() => router.navigate('/series/tt0944947'));

        expect(signal.aborted).toBe(true);
        expect(await screen.findByText('The new collection')).toBeInTheDocument();
        expect(getSeasonDetails).not.toHaveBeenCalled();
    });

    it('opens episodes for the selected season and cancels the request when leaving the series', async () => {
        const user = userEvent.setup();
        getSeriesSeasons.mockResolvedValueOnce({
            imdbId: 'tt0903747',
            seasons: [{ seasonNumber: 1 }, { seasonNumber: 2 }],
        });
        getSeasonDetails.mockImplementationOnce(() => new Promise(() => {}));
        const router = renderAt('/series/tt0903747');

        const toggle = await screen.findByRole('button', { name: 'Show episodes for season 2' });
        expect(getSeasonDetails).not.toHaveBeenCalled();
        await user.click(toggle);
        expect(getSeasonDetails).toHaveBeenCalledExactlyOnceWith(
            'tt0903747', 2, { signal: expect.any(AbortSignal) },
        );
        const { signal } = getSeasonDetails.mock.calls[0][2];

        await act(() => router.navigate('/rankings'));

        expect(signal.aborted).toBe(true);
        expect(await screen.findByRole('link', { name: 'Breaking Bad' })).toBeVisible();
    });
});
