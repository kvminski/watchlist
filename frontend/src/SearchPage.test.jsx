import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { expect, it, vi } from 'vitest';

import App from './App.jsx';

const show = { tmdb_id: 8, title: 'Żółty serial', startYear: 2005, endYear: 2007, seasonCount: 2, rating: 8, poster: null };
const body = (items = [show], total = items.length) => Response.json({ items, total });
function open(path, get, years = {}) {
    const fetch = vi.fn(async (url, options) => {
        if (url.startsWith('/api/tmdb/search?')) {
            return get(new URL(url, 'http://localhost').searchParams, options);
        }
        if (url === '/api/tmdb/series/8') return Response.json({
            tmdbId: 8, primaryTitle: show.title, originalTitle: show.title, ratings: {}, ...years,
        });
        if (url === '/api/tmdb/series/8/seasons') return Response.json({ tmdbId: 8, seasons: [] });
        throw new Error('Unexpected request');
    });
    vi.stubGlobal('fetch', fetch);
    const router = createMemoryRouter([{ path: '*', element: <App /> }], { initialEntries: [path] });
    render(<RouterProvider router={router} />);
    return { router, fetch };
}

it('opens and closes mobile search, announces loading, debounces, clears, and selects a suggestion with the keyboard', async () => {
    const user = userEvent.setup();
    const { router, fetch } = open('/about', () => body());
    const toggle = screen.getByRole('button', { name: 'Toggle series search' });
    await user.click(toggle);
    const search = screen.getByRole('combobox');
    expect(search).toHaveFocus();
    await user.type(search, 'ż');
    expect(fetch).not.toHaveBeenCalled();
    await user.type(search, 'ółty');
    expect(screen.getByText('Loading suggestions…', { selector: 'span' })).toBeVisible();
    const suggestion = await screen.findByRole('option', { name: /żółty serial/i });
    expect(suggestion).toHaveTextContent('2 seasons');
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0][0]).toContain('limit=6');
    await user.keyboard('{Escape}{Escape}');
    expect(toggle).toHaveFocus();
    await user.click(toggle);
    await user.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(search).toHaveValue('');
    await user.type(search, 'zolty');
    await screen.findByRole('option', { name: /żółty serial/i });
    await user.keyboard('{ArrowUp}{ArrowDown}{Enter}');
    await waitFor(() => expect(router.state.location.pathname).toBe('/series/tmdb/8'));
});

it('cancels stale suggestions, recovers from an error, and submits all results', async () => {
    const pending = new Map();
    const { router } = open('/about', (params, { signal }) => new Promise(resolve => {
        pending.set(params.get('q'), { signal, resolve });
    }));
    const input = screen.getByRole('combobox');
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'old' } });
    await waitFor(() => expect(pending.has('old')).toBe(true));
    fireEvent.change(input, { target: { value: 'new' } });
    await waitFor(() => expect(pending.has('new')).toBe(true));
    expect(pending.get('old').signal.aborted).toBe(true);
    await act(() => pending.get('new').resolve(Response.json({}, { status: 500 })));
    const retry = await screen.findByRole('button', { name: 'Retry suggestions' });
    const first = pending.get('new');
    fireEvent.click(retry);
    await waitFor(() => expect(pending.get('new')).not.toBe(first));
    await act(() => pending.get('new').resolve(body()));
    await act(() => pending.get('old').resolve(body([{ ...show, title: 'Stale suggestion' }])));
    expect(screen.queryByText('Stale suggestion')).not.toBeInTheDocument();
    const all = screen.getByRole('option', { name: 'View all results' });
    fireEvent.pointerDown(all);
    fireEvent.click(all);
    await waitFor(() => expect(router.state.location.search).toBe('?q=new'));
});

it('uses URL query and pagination, retains unrated and missing posters, and responds to browser history', async () => {
    vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    const { router, fetch } = open('/search?q=serial&page=2', params =>
        params.get('q') === 'nothing' ? body([]) : body([{ ...show, rating: null }], 51));
    const input = screen.getByRole('searchbox', { name: 'Search catalogue' });
    expect(input).toHaveValue('serial');
    const grid = await screen.findByRole('list', { name: 'Search results' });
    expect(within(grid).getByRole('link')).toHaveAttribute('href', '/series/tmdb/8');
    expect(grid.querySelector('.artwork__placeholder')).toBeInTheDocument();
    expect(grid).not.toHaveTextContent('Watchlist Score');
    expect(fetch.mock.calls[0][0]).toContain('page=2');
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() => expect(router.state.location.search).toBe('?q=serial&page=3'));
    await act(() => router.navigate(-1));
    expect(router.state.location.search).toBe('?q=serial&page=2');
    await act(() => router.navigate(1));
    expect(router.state.location.search).toBe('?q=serial&page=3');
    fireEvent.change(input, { target: { value: 'nothing' } });
    fireEvent.submit(input.closest('form'));
    expect(await screen.findByText('No series found')).toBeVisible();
    expect(router.state.location.search).toBe('?q=nothing');
});

it('does not request empty or short URLs and allows a full search on Enter', async () => {
    const user = userEvent.setup();
    const { fetch, router } = open('/search?q=x', () => body([]));
    expect(screen.getByText('Search the catalogue')).toBeVisible();
    expect(fetch).not.toHaveBeenCalled();
    await user.type(screen.getByRole('combobox'), 'zz{Enter}');
    expect(await screen.findByText('No series found')).toBeVisible();
    expect(router.state.location.search).toBe('?q=zz');
});

it('shows loading, handles a failed results request, and links an out-of-range page back to results', async () => {
    let calls = 0;
    open('/search?q=serial&page=12', () => ++calls === 1 ? Response.json({}, { status: 500 }) : body([], 1));
    expect(screen.getByRole('status', { name: 'Loading search results' })).toBeVisible();
    await userEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('link', { name: 'Return to the first page' })).toHaveAttribute('href', '/search?q=serial');
});

it('preserves focus on pointer selection and ignores keyboard selection during composition and loading', async () => {
    const { router, fetch } = open('/about', () => body());
    const input = screen.getByRole('combobox');
    fireEvent.focus(input);
    fireEvent.submit(input.closest('form'));
    expect(fetch).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: 'serial' } });
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(input).not.toHaveAttribute('aria-activedescendant');
    const option = await screen.findByRole('option', { name: /żółty serial/i });
    fireEvent.keyDown(input, { key: 'ArrowDown', isComposing: true });
    expect(option).toHaveAttribute('aria-selected', 'false');
    fireEvent.pointerDown(option);
    fireEvent.click(option);
    await waitFor(() => expect(router.state.location.pathname).toBe('/series/tmdb/8'));
});

it('preserves one focused search and its request when scrolling, and restores the compact trigger on dismissal', async () => {
    const user = userEvent.setup();
    const { fetch } = open('/about', () => body());
    const input = screen.getByRole('combobox');
    const trigger = screen.getByRole('button', { name: 'Toggle compact series search' });
    const header = input.closest('.site-header');

    await user.click(input);
    await user.keyboard('{Escape}');
    expect(input).toHaveFocus();
    expect(header).toHaveAttribute('data-compact', 'false');
    await user.type(input, 'serial');
    await screen.findByRole('option', { name: /żółty serial/i });
    vi.stubGlobal('scrollY', 90);
    fireEvent.scroll(window);
    expect(header).toHaveAttribute('data-compact', 'true');
    expect(input).toHaveFocus();
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(fetch).toHaveBeenCalledTimes(1);

    await user.keyboard('{Escape}');
    expect(trigger).toHaveFocus();
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    await user.keyboard('{Enter}');
    expect(input).toHaveFocus();
    expect(input).toHaveValue('serial');
    await screen.findByRole('option', { name: /żółty serial/i });
    expect(fetch).toHaveBeenCalledTimes(1);
    await user.keyboard('{Escape}');
    expect(trigger).toHaveFocus();
    expect(trigger).toHaveAttribute('aria-expanded', 'false');

    await user.keyboard('{Enter}');
    await user.click(screen.getByRole('heading', { name: 'About Watchlist' }));
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    vi.stubGlobal('scrollY', 0);
    fireEvent.scroll(window);
    expect(header).toHaveAttribute('data-compact', 'false');
    expect(screen.getByRole('combobox')).toBe(input);
    expect(input).toHaveValue('serial');
});

it('sets document titles from the route and loaded series data through history navigation', async () => {
    const { router } = open('/search?q=serial', () => body(), { startYear: 2005, endYear: 2007 });
    expect(document.title).toBe('Search Results | Watchlist.pl');
    await userEvent.click(await screen.findByRole('link', { name: /żółty serial/i }));
    await waitFor(() => expect(document.title).toBe('Żółty serial (2005 – 2007) | Watchlist.pl'));
    await act(() => router.navigate(-1));
    expect(document.title).toBe('Search Results | Watchlist.pl');
    await act(() => router.navigate(1));
    await waitFor(() => expect(document.title).toBe('Żółty serial (2005 – 2007) | Watchlist.pl'));
    await act(() => router.navigate('/about'));
    expect(document.title).toBe('About Watchlist | Watchlist.pl');
    await act(() => router.navigate('/rankings'));
    expect(document.title).toBe('TV Series Rankings | Watchlist.pl');
    await act(() => router.navigate('/rankings?ranking=bestOfPoland'));
    expect(document.title).toBe('Best of Poland | Watchlist.pl');
    await act(() => router.navigate('/rankings?ranking=newReleases'));
    expect(document.title).toBe('New Releases TV Series | Watchlist.pl');
    await act(() => router.navigate('/'));
    expect(document.title).toBe('Watchlist.pl – Discover TV Series');
    await act(() => router.navigate('/missing'));
    expect(document.title).toBe('Page Not Found | Watchlist.pl');
});

it('uses a series title without showing missing years or internal identifiers', async () => {
    open('/series/tmdb/8', () => body());
    await waitFor(() => expect(document.title).toBe('Żółty serial | Watchlist.pl'));
});

it('keeps focus in the full desktop input when dismissing after scrolling back to the top', async () => {
    vi.stubGlobal('matchMedia', () => ({
        matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn(),
    }));
    vi.stubGlobal('scrollY', 90);
    const user = userEvent.setup();
    open('/about', () => body());
    const input = screen.getByRole('combobox');
    await user.click(screen.getByRole('button', { name: 'Toggle compact series search' }));
    expect(input).toHaveFocus();
    vi.stubGlobal('scrollY', 0);
    fireEvent.scroll(window);
    await user.keyboard('{Escape}');
    expect(input).toHaveFocus();
    expect(input.closest('form')).toHaveAttribute('data-search-open', 'false');
    await user.type(input, 'serial');
    vi.stubGlobal('scrollY', 90);
    fireEvent.scroll(window);
    expect(input.closest('form')).toHaveAttribute('data-search-focused', 'true');
    await screen.findByRole('option', { name: /żółty serial/i });
});

it('keeps the compact search and Rankings dropdown mutually exclusive', async () => {
    vi.stubGlobal('scrollY', 90);
    vi.stubGlobal('matchMedia', query => ({
        matches: query.includes('hover: hover'), addEventListener: vi.fn(), removeEventListener: vi.fn(),
    }));
    const user = userEvent.setup();
    const { fetch } = open('/about', () => body());
    const search = screen.getByRole('button', { name: 'Toggle compact series search' });
    const rankings = screen.getByRole('button', { name: 'Rankings', exact: true });
    const input = screen.getByRole('combobox');

    await user.click(search);
    expect(input).toHaveFocus();
    expect(rankings).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('list', { name: 'Rankings' })).not.toBeInTheDocument();

    await user.type(input, 'serial');
    await screen.findByRole('option', { name: /żółty serial/i });
    await user.hover(rankings);
    expect(screen.queryByRole('list', { name: 'Rankings' })).not.toBeInTheDocument();
    await user.click(rankings);
    expect(screen.getByRole('list', { name: 'Rankings' })).toBeVisible();
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();

    await user.click(search);
    expect(input).toHaveFocus();
    expect(input).toHaveValue('serial');
    expect(screen.queryByRole('list', { name: 'Rankings' })).not.toBeInTheDocument();
    expect(screen.getByRole('listbox', { name: 'Series suggestions' })).toBeVisible();
    expect(fetch).toHaveBeenCalledTimes(1);
    await user.keyboard('{Escape}');
    expect(search).toHaveFocus();
});

it('requires pointer movement to hover-open Rankings in the compact header', async () => {
    vi.stubGlobal('scrollY', 90);
    vi.stubGlobal('matchMedia', query => ({
        matches: query.includes('hover: hover'), addEventListener: vi.fn(), removeEventListener: vi.fn(),
    }));
    open('/about', () => body());
    const trigger = screen.getByRole('button', { name: 'Rankings', exact: true });
    const mouseEvent = type => {
        const event = new MouseEvent(type, { bubbles: true });
        Object.defineProperty(event, 'pointerType', { value: 'mouse' });
        fireEvent(trigger, event);
    };

    mouseEvent('pointerover');
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    mouseEvent('pointermove');
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
});
