import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getSeasonDetails } from '../../api/series.js';
import SeasonEpisodes from './SeasonEpisodes.jsx';

vi.mock('../../api/series.js', () => ({ getSeasonDetails: vi.fn() }));

const imdbId = 'tt0903747';
const response = {
    imdbId,
    seasonNumber: 1,
    episodes: [
        {
            episodeNumber: 0,
            name: 'Prologue',
            runtimeMinutes: 45,
            airDate: '2008-01-20',
            overview: 'An introduction.',
            tmdbRating: { averageRating: 8.6, numVotes: 124 },
            artwork: { still: { url: '/artwork/prologue.jpg', width: 320, height: 180 } },
        },
        { episodeNumber: 2, name: null, runtimeMinutes: 0, airDate: 'invalid', tmdbRating: null },
    ],
};

function renderEpisodes() {
    return render(<SeasonEpisodes imdbId={imdbId} seasonNumber={1} />);
}

describe('Expandable episode list', () => {
    beforeEach(() => {
        getSeasonDetails.mockReset();
    });

    it('opens by keyboard, presents episodes in backend order, and caches a successful response', async () => {
        const user = userEvent.setup();
        getSeasonDetails.mockResolvedValueOnce(response);
        renderEpisodes();

        const toggle = screen.getByRole('button', { name: 'Show episodes for season 1' });
        const panel = document.getElementById(toggle.getAttribute('aria-controls'));
        expect(toggle).toHaveAttribute('aria-expanded', 'false');
        expect(panel).not.toBeVisible();
        expect(getSeasonDetails).not.toHaveBeenCalled();

        await user.tab();
        expect(toggle).toHaveFocus();
        await user.keyboard('{Enter}');

        const list = await screen.findByRole('list', { name: 'Episodes for season 1' });
        const [prologue, second] = Array.from(list.children);
        expect(toggle).toHaveAttribute('aria-expanded', 'true');
        expect(toggle).toHaveAccessibleName('Hide episodes for season 1');
        expect(panel).toBeVisible();
        expect(within(prologue).getByRole('heading', { level: 4 })).toHaveAccessibleName('Episode 0 · Prologue');
        expect(within(second).getByRole('heading', { level: 4 })).toHaveTextContent('Episode 2');
        expect(within(prologue).getByText('45 min')).toBeInTheDocument();
        expect(within(prologue).getByText('Jan 20, 2008')).toHaveAttribute('datetime', '2008-01-20');
        expect(within(prologue).getByText('An introduction.')).toBeInTheDocument();
        expect(list.querySelector('img, .artwork__placeholder')).toBeNull();
        expect(within(prologue).getByText('8.6')).toBeVisible();
        expect(within(prologue).getByText('00')).toBeVisible();
        expect(within(second).getByText('02')).toBeVisible();
        expect(within(prologue.querySelector('.episode-rating')).getByText('124 votes')).toBeVisible();
        expect(within(within(prologue).getByRole('list')).queryByText('124 votes')).not.toBeInTheDocument();
        expect(within(second).getByText('Not rated')).toBeVisible();
        expect(within(second).queryByRole('list')).not.toBeInTheDocument();

        await user.click(toggle);
        expect(panel).not.toBeVisible();
        await user.click(toggle);
        expect(screen.getByRole('list', { name: 'Episodes for season 1' })).toBeVisible();
        expect(getSeasonDetails).toHaveBeenCalledExactlyOnceWith(imdbId, 1, {
            signal: expect.any(AbortSignal),
        });
    });

    it('keeps expansion and episode results independent for different seasons', async () => {
        const user = userEvent.setup();
        getSeasonDetails.mockResolvedValueOnce(response);
        getSeasonDetails.mockResolvedValueOnce({
            ...response,
            seasonNumber: 2,
            episodes: [{ episodeNumber: 1, name: 'New season' }],
        });
        render(
            <>
                <SeasonEpisodes imdbId={imdbId} seasonNumber={1} />
                <SeasonEpisodes imdbId={imdbId} seasonNumber={2} />
            </>,
        );

        await user.click(screen.getByRole('button', { name: 'Show episodes for season 1' }));
        expect(await screen.findByRole('list', { name: 'Episodes for season 1' })).toBeVisible();
        expect(screen.getByRole('button', { name: 'Show episodes for season 2' }))
            .toHaveAttribute('aria-expanded', 'false');
        await user.click(screen.getByRole('button', { name: 'Show episodes for season 2' }));
        expect(await screen.findByRole('heading', { name: 'Episode 1 · New season' })).toBeVisible();
        expect(screen.getByRole('list', { name: 'Episodes for season 1' })).toBeVisible();
        expect(getSeasonDetails).toHaveBeenLastCalledWith(imdbId, 2, { signal: expect.any(AbortSignal) });
    });

    it('shows an empty state and reuses an empty response when reopened', async () => {
        const user = userEvent.setup();
        getSeasonDetails.mockResolvedValueOnce({ ...response, episodes: [] });
        renderEpisodes();

        const toggle = screen.getByRole('button');
        await user.click(toggle);
        expect(await screen.findByText('No episode details available.')).toBeVisible();
        await user.click(toggle);
        await user.click(toggle);
        expect(screen.getByText('No episode details available.')).toBeVisible();
        expect(getSeasonDetails).toHaveBeenCalledTimes(1);
    });

    it('retries a failed episode request within the open panel', async () => {
        const user = userEvent.setup();
        getSeasonDetails.mockRejectedValueOnce(new Error('Service unavailable.'));
        getSeasonDetails.mockResolvedValueOnce(response);
        renderEpisodes();

        await user.click(screen.getByRole('button', { name: 'Show episodes for season 1' }));
        const error = await screen.findByRole('alert');
        expect(error).toHaveTextContent('Unable to load episodes');
        expect(error).toHaveTextContent('Service unavailable.');
        await user.click(within(error).getByRole('button', { name: 'Try again' }));
        expect(await screen.findByRole('list', { name: 'Episodes for season 1' })).toBeVisible();
        expect(getSeasonDetails).toHaveBeenCalledTimes(2);
    });

    it.each([
        null,
        { ...response, seasonNumber: 2 },
        { ...response, episodes: null },
        { ...response, episodes: [null] },
        { ...response, episodes: [{ episodeNumber: -1 }] },
    ])('shows a recoverable error for an unexpected episode response', async (invalidResponse) => {
        const user = userEvent.setup();
        getSeasonDetails.mockResolvedValueOnce(invalidResponse);
        renderEpisodes();

        await user.click(screen.getByRole('button', { name: 'Show episodes for season 1' }));
        expect(await screen.findByRole('alert')).toHaveTextContent('The server returned an unexpected episode list.');
    });

    it.each(['resolve', 'reject'])('cancels on collapse and ignores a late %s after reopening', async (settlement) => {
        const user = userEvent.setup();
        let finishPrevious;
        getSeasonDetails.mockImplementationOnce(() => new Promise((resolve, reject) => {
            finishPrevious = settlement === 'resolve'
                ? () => resolve(response)
                : () => reject(new Error('Late failure'));
        }));
        getSeasonDetails.mockResolvedValueOnce({
            ...response,
            episodes: [{ episodeNumber: 1, name: 'Fresh result' }],
        });
        renderEpisodes();

        const toggle = screen.getByRole('button');
        await user.click(toggle);
        expect(screen.getByRole('status')).toHaveTextContent('Loading episodes');
        const { signal } = getSeasonDetails.mock.calls[0][2];
        await user.click(toggle);
        expect(signal.aborted).toBe(true);
        await user.click(toggle);
        expect(await screen.findByRole('heading', { name: 'Episode 1 · Fresh result' })).toBeVisible();

        await act(() => finishPrevious());
        expect(screen.getByRole('heading', { name: 'Episode 1 · Fresh result' })).toBeVisible();
        expect(screen.queryByRole('heading', { name: 'Episode 0 · Prologue' })).not.toBeInTheDocument();
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('cancels a pending episode request when the panel unmounts', async () => {
        const user = userEvent.setup();
        getSeasonDetails.mockImplementationOnce(() => new Promise(() => {}));
        const { unmount } = renderEpisodes();

        await user.click(screen.getByRole('button', { name: 'Show episodes for season 1' }));
        const { signal } = getSeasonDetails.mock.calls[0][2];
        unmount();

        expect(signal.aborted).toBe(true);
    });
});
