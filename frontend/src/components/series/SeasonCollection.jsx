import { useEffect, useState } from 'react';

import { getTmdbSeasonCollection } from '../../api/tmdb.js';
import { getSeriesSeasons } from '../../api/series.js';
import { formatAirDate, formatCount } from '../../utils/formatSeries.js';
import Artwork from '../artwork/Artwork.jsx';
import EmptyState from '../feedback/EmptyState.jsx';
import ErrorState from '../feedback/ErrorState.jsx';
import LoadingState from '../feedback/LoadingState.jsx';
import SeasonEpisodes from './SeasonEpisodes.jsx';

import './SeasonCollection.css';

function SeasonCard({ imdbId, tmdbId, season }) {
    const title = `Season ${season.seasonNumber}`;
    const name = typeof season.name === 'string' ? season.name.trim() : '';
    const overview = typeof season.overview === 'string' ? season.overview.trim() : '';
    const airDate = formatAirDate(season.airDate);
    const hasEpisodeCount = Number.isSafeInteger(season.episodeCount) && season.episodeCount >= 0;

    return (
        <li className="season-card">
            <Artwork artwork={season.artwork?.poster} />
            <div className="season-card-content">
                <h3>{title}</h3>
                {name && name !== title && <p className="season-card-name">{name}</p>}
                {(hasEpisodeCount || airDate) && (
                    <ul className="season-card-facts" role="list">
                        {hasEpisodeCount && <li>{formatCount(season.episodeCount, 'episode')}</li>}
                        {airDate && (
                            <li>Aired <time dateTime={season.airDate}>{airDate}</time></li>
                        )}
                    </ul>
                )}
                {overview && <p className="season-card-overview">{overview}</p>}
            </div>
            <SeasonEpisodes imdbId={imdbId} tmdbId={tmdbId} seasonNumber={season.seasonNumber} />
        </li>
    );
}

export default function SeasonCollection({ imdbId, tmdbId }) {
    const [seasons, setSeasons] = useState(null);
    const [error, setError] = useState(null);
    const [retryCount, setRetryCount] = useState(0);

    useEffect(() => {
        const controller = new AbortController();

        async function loadSeasons() {
            try {
                const result = await (tmdbId ? getTmdbSeasonCollection : getSeriesSeasons)(tmdbId ?? imdbId, { signal: controller.signal });

                if (controller.signal.aborted) {
                    return;
                }

                if (
                    (tmdbId ? result?.tmdbId !== Number(tmdbId) : result?.imdbId !== imdbId)
                    || !Array.isArray(result.seasons)
                    || result.seasons.some((season) =>
                        !Number.isSafeInteger(season?.seasonNumber) || season.seasonNumber < (tmdbId ? 0 : 1),
                    )
                ) {
                    throw new Error('The server returned an unexpected season collection.');
                }

                setSeasons(result.seasons);
            } catch (requestError) {
                if (!controller.signal.aborted) {
                    setError(requestError);
                }
            }
        }

        loadSeasons();
        return () => controller.abort();
    }, [imdbId, tmdbId, retryCount]);

    function retry() {
        setError(null);
        setRetryCount((count) => count + 1);
    }

    return (
        <section className="season-collection" aria-labelledby="season-collection-heading">
            <h2 id="season-collection-heading">Seasons</h2>

            {error ? (
                <ErrorState compact heading="h3" title="Unable to load seasons" error={error} onRetry={retry} />
            ) : seasons === null ? (
                <LoadingState count={0} label="Loading seasons" message="Loading seasons…" />
            ) : seasons.length === 0 ? (
                <EmptyState compact heading="h3" title="No season details available." description={null} />
            ) : (
                <ol className="season-collection-list" role="list" aria-label="Season collection">
                    {seasons.map((season) => (
                        <SeasonCard key={season.seasonNumber} imdbId={imdbId} tmdbId={tmdbId} season={season} />
                    ))}
                </ol>
            )}
        </section>
    );
}
