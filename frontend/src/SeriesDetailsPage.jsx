import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';

import { getTmdbDetails } from './api/tmdb.js';
import { getSeriesDetails } from './api/series.js';
import Artwork from './components/artwork/Artwork.jsx';
import ErrorState from './components/feedback/ErrorState.jsx';
import LoadingState from './components/feedback/LoadingState.jsx';
import ArrowIcon from './components/layout/ArrowIcon.jsx';
import PageHeader from './components/layout/PageHeader.jsx';
import SeasonCollection from './components/series/SeasonCollection.jsx';
import SeriesMetadata from './components/series/SeriesMetadata.jsx';
import SeriesRatings from './components/series/SeriesRatings.jsx';
import { formatSeriesSummary, formatSeriesTitle, formatYears } from './utils/formatSeries.js';

import './SeriesDetailsPage.css';

function SeriesDetailsPage({ imdbId, tmdbId, rankingSearch, rankingPathname = '/rankings', fromHome }) {
    const [series, setSeries] = useState(null);
    const [error, setError] = useState(null);
    const [retryCount, setRetryCount] = useState(0);
    const notFound = error?.status === 404 && error.code === 'SERIES_NOT_FOUND';

    function retry() {
        setError(null);
        setRetryCount((count) => count + 1);
    }

    useEffect(() => {
        const controller = new AbortController();

        async function loadSeries() {
            try {
                const details = await (tmdbId ? getTmdbDetails : getSeriesDetails)(tmdbId ?? imdbId, {
                    signal: controller.signal,
                });

                if (controller.signal.aborted) {
                    return;
                }

                if (
                    (tmdbId ? details?.tmdbId !== Number(tmdbId) : details?.imdbId !== imdbId)
                    || typeof details.primaryTitle !== 'string'
                    || !details.primaryTitle.trim()
                ) {
                    throw new Error('The server returned unexpected series details.');
                }

                setSeries(details);
            } catch (requestError) {
                if (!controller.signal.aborted) {
                    setError(requestError);
                }
            }
        }

        loadSeries();
        return () => controller.abort();
    }, [imdbId, tmdbId, retryCount]);

    const title = series && (formatSeriesTitle(series.primaryTitle) || 'Untitled series');
    const startYear = series?.startYear;
    const year = Number.isInteger(startYear)
        ? formatYears(startYear, Number.isInteger(series.endYear) ? series.endYear : startYear) : null;
    const overview = series?.metadata?.overview;
    const synopsis = typeof overview === 'string' ? overview.trim() : '';

    return (
        <>
            <Link
                className="series-details-return"
                to={fromHome ? '/' : { pathname: rankingPathname, search: rankingSearch }}
            >
                <ArrowIcon className="series-details-return-arrow" direction="left" />
                {fromHome ? 'Back to home' : 'Back to rankings'}
            </Link>

            {notFound ? (
                <PageHeader title="Series Not Found" documentTitle="Page Not Found | Watchlist.pl" description="This series is unavailable in the catalogue." />
            ) : series ? (
                <>
                    <div className="series-details">
                        {series.artwork?.backdrop?.url && (
                            <div className="series-details-backdrop" aria-hidden="true">
                                <Artwork artwork={series.artwork.backdrop} variant="backdrop" />
                            </div>
                        )}
                        <Artwork artwork={series.artwork?.poster} priority />
                        <div className="series-details-content">
                            <PageHeader
                                title={title}
                                documentTitle={`${title}${year ? ` (${year})` : ''} | Watchlist.pl`}
                                accent={false}
                            />
                            <p className="series-details-summary">{formatSeriesSummary(series)}</p>
                            <SeriesRatings ratings={series.ratings} unavailable={tmdbId ? 'Not rated' : 'Unavailable'} />
                            <p className="series-details-overview">
                                {synopsis || 'No synopsis available.'}
                            </p>
                        </div>
                    </div>
                    <SeriesMetadata series={series} />
                    <SeasonCollection imdbId={imdbId} tmdbId={tmdbId} />
                </>
            ) : (
                <>
                    <PageHeader title="Series Details" />
                    {error ? (
                        <ErrorState title="Unable to load series details" error={error} onRetry={retry} />
                    ) : (
                        <LoadingState count={0} label="Loading series details" message="Loading series details…" />
                    )}
                </>
            )}
        </>
    );
}

export default SeriesDetailsPage;
