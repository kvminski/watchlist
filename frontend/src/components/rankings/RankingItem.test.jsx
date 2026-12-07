import { MemoryRouter } from 'react-router-dom';

import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import RankingItem from './RankingItem.jsx';

import {
    createRankingItem,
} from '../../test/fixtures/rankings.js';

function renderRankingItem(overrides = {}) {
    const item = createRankingItem(overrides);

    return render(
        <ol>
            <RankingItem item={item} />
        </ol>,
        { wrapper: MemoryRouter },
    );
}

describe('RankingItem', () => {
    it('ITEM-01: displays the series title', () => {
        renderRankingItem();

        expect(
            screen.getByRole('heading', {
                name: 'Breaking Bad',
                level: 3,
            }),
        ).toBeInTheDocument();
    });

    it('ITEM-02: displays the ranking position', () => {
        renderRankingItem({
            rank: 51,
        });

        expect(
            screen.getByText('#51'),
        ).toBeInTheDocument();
    });

    it('ITEM-03: displays the production year range', () => {
        renderRankingItem();

        expect(
            screen.getByText('2008 – 2013'),
        ).toBeInTheDocument();
    });

    it('ITEM-04: displays a single year when start and end years match', () => {
        renderRankingItem({
            start_year: 2019,
            end_year: 2019,
        });

        expect(
            screen.getByText('2019'),
        ).toBeInTheDocument();
    });

    it('ITEM-05: displays an open year range when the end year is unknown', () => {
        renderRankingItem({
            start_year: 2022,
            end_year: null,
        });

        expect(
            screen.getByText('2022 –'),
        ).toBeInTheDocument();
    });

    it('ITEM-06: displays a fallback when the start year is unknown', () => {
        renderRankingItem({
            start_year: null,
            end_year: null,
        });

        expect(
            screen.getByText('Unknown year'),
        ).toBeInTheDocument();
    });

    it('ITEM-07: displays the number of seasons', () => {
        renderRankingItem();

        expect(
            screen.getByText('5 seasons'),
        ).toBeInTheDocument();
    });

    it('ITEM-08: uses the singular label for one season', () => {
        renderRankingItem({
            season_count: 1,
        });

        expect(
            screen.getByText('1 season'),
        ).toBeInTheDocument();
    });

    it('ITEM-09: displays the number of episodes', () => {
        renderRankingItem();

        expect(
            screen.getByText('62 episodes'),
        ).toBeInTheDocument();
    });

    it('ITEM-10: uses the singular label for one episode', () => {
        renderRankingItem({
            episode_count: 1,
        });

        expect(
            screen.getByText('1 episode'),
        ).toBeInTheDocument();
    });

    it('ITEM-11: formats the number of votes', () => {
        renderRankingItem();

        expect(
            screen.getByText('2,500,000 votes'),
        ).toBeInTheDocument();
    });

    it('ITEM-12: uses the singular label for one vote', () => {
        renderRankingItem({
            num_votes: 1,
        });

        expect(
            screen.getByText('1 vote'),
        ).toBeInTheDocument();
    });

    it('ITEM-13: displays zero counts correctly', () => {
        renderRankingItem({
            season_count: 0,
            episode_count: 0,
            num_votes: 0,
        });

        expect(
            screen.getByText('0 seasons'),
        ).toBeInTheDocument();

        expect(
            screen.getByText('0 episodes'),
        ).toBeInTheDocument();

        expect(
            screen.getByText('0 votes'),
        ).toBeInTheDocument();
    });

    it('ITEM-14: hides the IMDb rating and cleans up underscore-separated titles', () => {
        renderRankingItem({ average_rating: 9, primary_title: 'Breaking____Bad' });

        expect(screen.getByRole('link', { name: 'Breaking Bad' })).toBeVisible();
        expect(screen.queryByText('9.0')).not.toBeInTheDocument();
        expect(screen.queryByText('IMDb')).not.toBeInTheDocument();
    });

    it('uses a readable fallback for a title made only of underscores', () => {
        renderRankingItem({ primary_title: '____' });
        expect(screen.getByRole('link', { name: 'Untitled series' })).toBeVisible();
    });

    it('ITEM-15: formats the ranking score to two decimal places', () => {
        renderRankingItem({
            ranking_score: 10.956,
        });

        expect(
            screen.getByText('10.96'),
        ).toBeInTheDocument();

        expect(
            screen.getByText('Watchlist Score'),
        ).toBeInTheDocument();
    });

    it.each([
        ['ITEM-16', 1],
        ['ITEM-17', 2],
        ['ITEM-18', 3],
    ])(
        '%s: highlights ranking position %i',
        (_id, rank) => {
            renderRankingItem({ rank });

            expect(
                screen.getByText(`#${rank}`),
            ).toHaveClass('ranking-item-position-top');
        },
    );

    it.each([
        ['ITEM-19', 4],
        ['ITEM-20', 51],
    ])(
        '%s: does not highlight ranking position %i',
        (_id, rank) => {
            renderRankingItem({ rank });

            expect(
                screen.getByText(`#${rank}`),
            ).not.toHaveClass('ranking-item-position-top');
        },
    );
});

describe('RankingItem artwork and metadata', () => {
    it('ITEM-21: displays the locally stored poster', () => {
        const { container } = renderRankingItem({
            artwork: {
                poster: {
                    url: '/api/artwork/example.webp',
                    width: 342,
                    height: 513,
                },
            },
        });

        const image = container.querySelector(
            '.ranking-item-artwork img',
        );

        expect(image).toBeInTheDocument();

        expect(image).toHaveAttribute(
            'src',
            '/api/artwork/example.webp',
        );

        expect(image).toHaveAttribute('alt', '');
        expect(image).toHaveAttribute('loading', 'lazy');
    });

    it('ITEM-22: displays a placeholder without artwork', () => {
        const { container } = renderRankingItem();

        expect(
            container.querySelector('.artwork__placeholder'),
        ).toBeInTheDocument();
    });

    it('ITEM-23: supports a null poster', () => {
        const { container } = renderRankingItem({
            artwork: {
                poster: null,
            },
        });

        expect(
            container.querySelector('.artwork__placeholder'),
        ).toBeInTheDocument();
    });

    it('shows origin countries next to the years using the ranking metadata', () => {
        renderRankingItem({ metadata: { originCountries: ['KR', 'JP', 'kr'], productionCountries: ['US'] } });

        expect(screen.getByText('South Korea, Japan')).toBeVisible();
        expect(screen.queryByText('United States')).not.toBeInTheDocument();
    });

    it('omits unavailable countries without leaving a separator after the years', () => {
        const { container } = renderRankingItem({ metadata: { originCountries: ['QQ'] } });

        expect(container.querySelector('.ranking-item-years')).toHaveTextContent(/^2008 – 2013$/);
    });

    it('ITEM-24: displays the TMDB rating', () => {
        renderRankingItem({
            metadata: {
                provider: 'tmdb',
                rating: {
                    averageRating: 8.86,
                    numVotes: 15000,
                },
            },
        });

        expect(
            screen.getByText('8.9'),
        ).toBeInTheDocument();

        expect(
            screen.getByText('TMDB'),
        ).toBeInTheDocument();
        expect(screen.getByText('TMDB').closest('.tmdb-rating')).toHaveTextContent('★8.9 TMDB');
    });

    it('ITEM-25: handles missing metadata', () => {
        renderRankingItem({
            metadata: null,
        });

        expect(
            screen.getByText('—'),
        ).toBeInTheDocument();
    });

    it('ITEM-26: handles missing TMDB rating', () => {
        renderRankingItem({
            metadata: {
                provider: 'tmdb',
                rating: null,
            },
        });

        expect(
            screen.getByText('—'),
        ).toBeInTheDocument();
    });

    it('ITEM-27: preserves a zero TMDB rating', () => {
        renderRankingItem({
            metadata: {
                provider: 'tmdb',
                rating: {
                    averageRating: 0,
                    numVotes: 0,
                },
            },
        });

        expect(
            screen.getByText('0.0'),
        ).toBeInTheDocument();
    });

    it('ITEM-28: does not label another provider as TMDB', () => {
        renderRankingItem({
            metadata: {
                provider: 'other',
                rating: {
                    averageRating: 8.8,
                    numVotes: 100,
                },
            },
        });

        expect(
            screen.getByText('—'),
        ).toBeInTheDocument();

        expect(
            screen.queryByText('8.8'),
        ).not.toBeInTheDocument();
    });

    it('ITEM-29: handles an invalid TMDB rating', () => {
        renderRankingItem({
            metadata: {
                provider: 'tmdb',
                rating: {
                    averageRating: 'invalid',
                    numVotes: 100,
                },
            },
        });

        expect(
            screen.getByText('—'),
        ).toBeInTheDocument();
    });
});
