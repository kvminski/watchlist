import { useEffect, useId, useState } from 'react';

import { getTmdbSeason } from '../../api/tmdb.js';
import TmdbRating from '../ratings/TmdbRating.jsx';
import { getSeasonDetails } from '../../api/series.js';
import { formatAirDate, formatCount } from '../../utils/formatSeries.js';
import EmptyState from '../feedback/EmptyState.jsx';
import ErrorState from '../feedback/ErrorState.jsx';

import './SeasonEpisodes.css';

function EpisodeRow({ episode }) {
    const name = typeof episode.name === 'string' ? episode.name.trim() : '';
    const overview = typeof episode.overview === 'string' ? episode.overview.trim() : '';
    const airDate = formatAirDate(episode.airDate);
    const runtime = Number.isSafeInteger(episode.runtimeMinutes) && episode.runtimeMinutes > 0
        ? `${episode.runtimeMinutes} min`
        : null;

    return (
        <li className="episode-row">
            <span className="episode-number" aria-hidden="true">{String(episode.episodeNumber).padStart(2, '0')}</span>
            <div className="episode-content">
                <h4 aria-label={name ? `Episode ${episode.episodeNumber} · ${name}` : undefined}>
                    {name || `Episode ${episode.episodeNumber}`}
                </h4>
                {(runtime || airDate) && (
                    <ul className="episode-facts" role="list">
                        {runtime && <li>{runtime}</li>}
                        {airDate && <li><time dateTime={episode.airDate}>{airDate}</time></li>}
                    </ul>
                )}
            </div>
            {Object.hasOwn(episode, 'tmdbRating') && (
                <div className="episode-rating">
                    <TmdbRating value={episode.tmdbRating?.averageRating.toFixed(1) ?? null} unavailable="Not rated" />
                    {episode.tmdbRating && (
                        <span className="episode-votes">{formatCount(episode.tmdbRating.numVotes, 'vote')}</span>
                    )}
                </div>
            )}
            {overview && <p className="episode-overview">{overview}</p>}
        </li>
    );
}

export default function SeasonEpisodes({ imdbId, tmdbId, seasonNumber }) {
    const panelId = useId();
    const [expanded, setExpanded] = useState(false);
    const [episodes, setEpisodes] = useState(null);
    const [error, setError] = useState(null);

    useEffect(() => {
        if (!expanded || episodes !== null || error) {
            return;
        }

        const controller = new AbortController();

        async function loadEpisodes() {
            try {
                const result = await (tmdbId ? getTmdbSeason : getSeasonDetails)(tmdbId ?? imdbId, seasonNumber, { signal: controller.signal });

                if (controller.signal.aborted) {
                    return;
                }

                if (
                    (tmdbId ? result?.tmdbId !== Number(tmdbId) : result?.imdbId !== imdbId)
                    || result.seasonNumber !== seasonNumber
                    || !Array.isArray(result.episodes)
                    || result.episodes.some((episode) =>
                        !Number.isSafeInteger(episode?.episodeNumber) || episode.episodeNumber < 0,
                    )
                ) {
                    throw new Error('The server returned an unexpected episode list.');
                }

                setEpisodes(result.episodes);
            } catch (requestError) {
                if (!controller.signal.aborted) {
                    setError(requestError);
                }
            }
        }

        loadEpisodes();
        return () => controller.abort();
    }, [expanded, episodes, error, imdbId, tmdbId, seasonNumber]);

    const action = expanded ? 'Hide episodes' : 'Show episodes';

    return (
        <div className="season-episodes">
            <button
                type="button"
                className="season-episodes-toggle"
                aria-expanded={expanded}
                aria-controls={panelId}
                aria-label={`${action} for season ${seasonNumber}`}
                onClick={() => setExpanded((open) => !open)}
            >
                {action}
                <svg className="season-episodes-chevron" viewBox="0 0 16 16" fill="none" stroke="currentColor"
                    strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="m4 6 4 4 4-4" />
                </svg>
            </button>
            <div id={panelId} hidden={!expanded}>
                {expanded && (
                    error ? (
                        <ErrorState compact heading="h4" title="Unable to load episodes" error={error} onRetry={() => setError(null)} />
                    ) : episodes === null ? (
                        <p className="episode-loading" role="status">Loading episodes…</p>
                    ) : episodes.length === 0 ? (
                        <EmptyState compact heading="h4" title="No episode details available." description={null} />
                    ) : (
                        <ol className="episode-list" role="list" aria-label={`Episodes for season ${seasonNumber}`}>
                            {episodes.map((episode) => <EpisodeRow key={episode.episodeNumber} episode={episode} />)}
                        </ol>
                    )
                )}
            </div>
        </div>
    );
}
