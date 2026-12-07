import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { formatSeriesSummary } from '../../utils/formatSeries.js';
import SeriesRatings from './SeriesRatings.jsx';
import SeriesMetadata from './SeriesMetadata.jsx';

describe('Series ratings', () => {
    it('shows only the TMDB rating and formats its vote count', () => {
        render(
            <SeriesRatings
                ratings={{
                    imdb: { averageRating: 10, numVotes: 1234567 },
                    tmdb: { averageRating: 0, numVotes: 1 },
                }}
            />,
        );

        const ratings = within(screen.getByRole('region', { name: 'Ratings' }));
        const row = ratings.getByText('TMDB').closest('.tmdb-rating');
        expect(ratings.queryByText('IMDb')).not.toBeInTheDocument();
        expect(ratings.queryByText('10.0 / 10')).not.toBeInTheDocument();
        expect(within(row).getByText('0.0 / 10')).toBeInTheDocument();
        expect(within(row).getByText('★')).toHaveAttribute('aria-hidden', 'true');
        expect(ratings.getByText('1 vote')).toBeInTheDocument();
    });

    it.each([
        null,
        { averageRating: null, numVotes: 1 },
        { averageRating: '8.5', numVotes: 1 },
        { averageRating: -1, numVotes: 1 },
        { averageRating: 11, numVotes: 1 },
        { averageRating: 8, numVotes: 0 },
        { averageRating: 8, numVotes: 1.5 },
    ])('shows unavailable for missing or invalid ratings %j', (rating) => {
        render(<SeriesRatings ratings={{ tmdb: rating }} />);

        const ratings = within(screen.getByRole('region', { name: 'Ratings' }));
        expect(ratings.getByText('TMDB').closest('.tmdb-rating')).toHaveTextContent('Unavailable');
        expect(ratings.queryByText('★')).not.toBeInTheDocument();
    });
});

describe('Series metadata', () => {
    it('preserves stored Polish spelling in the original-title row', () => {
        render(<SeriesMetadata series={{
            imdbId: 'tt99000001',
            primaryTitle: 'Blinded by the Lights',
            originalTitle: 'Ślepnąc od świateł',
        }} />);

        expect(screen.getByText('Original title').nextElementSibling).toHaveTextContent('Ślepnąc od świateł');
    });

    it('presents catalogue values alongside available supplementary metadata', () => {
        render(
            <SeriesMetadata series={{
                primaryTitle: 'English title',
                originalTitle: 'Original name',
                titleType: 'tvMiniSeries',
                startYear: 2020,
                endYear: 2020,
                runtimeMinutes: 45,
                seasonCount: 1,
                episodeCount: 6,
                metadata: {
                    seasonCount: 2,
                    episodeCount: 7,
                    originCountries: ['pl', 'DE', 'PL', null, 'invalid', 'QQ'],
                    productionCountries: ['CA'],
                    originalLanguage: 'PL',
                    genres: ['Drama', 'Mystery'],
                    status: 'Ended',
                    networks: ['Network A'],
                    creators: ['Creator A', 'Creator B'],
                },
            }} />,
        );

        const metadata = within(screen.getByRole('region', { name: 'Series information' }));
        const values = {
            'Original title': 'Original name',
            'Country of origin': 'Poland, Germany',
            'Original language': 'Polish',
            Runtime: '45 minutes',
            Genres: 'Drama, Mystery',
            Status: 'Ended',
            Networks: 'Network A',
            Creators: 'Creator A, Creator B',
        };

        for (const [label, value] of Object.entries(values)) {
            expect(metadata.getByText(label).nextElementSibling).toHaveTextContent(value);
        }
    });

    it('omits unrecognized origin and language codes', () => {
        render(<SeriesMetadata series={{
            metadata: { originCountries: ['QQ', 'invalid'], originalLanguage: 'qzz' },
        }} />);

        expect(screen.queryByText('Country of origin')).not.toBeInTheDocument();
        expect(screen.queryByText('Original language')).not.toBeInTheDocument();
    });

    it('preserves zero catalogue counts and omits unavailable optional fields', () => {
        render(
            <SeriesMetadata series={{
                primaryTitle: 'Example show',
                originalTitle: 'Example show',
                titleType: 'tvSeries',
                startYear: 2020,
                endYear: null,
                runtimeMinutes: null,
                seasonCount: 0,
                episodeCount: 0,
                metadata: { genres: [], networks: null },
            }} />,
        );

        expect(screen.queryAllByRole('term')).toHaveLength(0);
        expect(formatSeriesSummary({ titleType: 'tvSeries', startYear: 2020, endYear: null, seasonCount: 0, episodeCount: 0 }))
            .toBe('2020 – · TV series · 0 seasons · 0 episodes');
    });

    it('shows an unknown year and omits invalid counts and runtime', () => {
        render(
            <SeriesMetadata series={{
                seasonCount: -1,
                episodeCount: 1.5,
                runtimeMinutes: 0.5,
                metadata: null,
            }} />,
        );

        expect(screen.queryAllByRole('term')).toHaveLength(0);
        expect(formatSeriesSummary({ seasonCount: -1, episodeCount: 1.5 })).toBe('Unknown year');
    });
});
