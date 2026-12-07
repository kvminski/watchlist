import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';

import { getSeriesDestination, getTmdbRanking, tmdbPreview } from './api/tmdb.js';
import { getRanking } from './api/rankings.js';
import Artwork from './components/artwork/Artwork.jsx';
import ErrorState from './components/feedback/ErrorState.jsx';
import LoadingState from './components/feedback/LoadingState.jsx';
import ArrowIcon from './components/layout/ArrowIcon.jsx';
import PageHeader from './components/layout/PageHeader.jsx';
import TmdbRating from './components/ratings/TmdbRating.jsx';
import { getRankingDestination, RANKING_CATEGORIES } from './config/rankings.js';
import { formatCount, formatRankingTitle, formatTmdbRating, formatYears } from './utils/formatSeries.js';

import './HomePage.css';

const PREVIEW_SIZE = 5;

function PreviewSeries({ item, rankingId }) {
    if (item.unavailable) {
        return <li><Artwork /><div className="home-ranking-caption">
            <span className="home-ranking-number">#{item.rank}</span>
            <span className="home-ranking-title">Identity pending</span>
            <span className="home-ranking-years">TMDB match not yet verified.</span>
            <span className="home-ranking-years home-ranking-pending-score">Watchlist Score {item.ranking_score}</span>
        </div></li>;
    }
    const title = formatRankingTitle(item, rankingId === 'bestOfPoland');
    const rating = formatTmdbRating(item.metadata);
    const titleId = `preview-${rankingId}-${item.imdb_id ?? item.tmdb_id}-title`;
    const metaId = `preview-${rankingId}-${item.imdb_id ?? item.tmdb_id}-meta`;
    const hasYear = Number.isInteger(item.start_year);

    return (
        <li>
            <Link
                className="home-ranking-series"
                to={getSeriesDestination(item)}
                state={{ fromHome: true }}
                aria-labelledby={titleId}
                aria-describedby={hasYear ? `${metaId}-years ${metaId}` : metaId}
            >
                <Artwork artwork={item.artwork?.poster} />
                <div className="home-ranking-caption">
                    <div className="home-ranking-meta">
                        <span className="home-ranking-number" aria-hidden="true">#{item.rank}</span>
                        <span id={metaId}>
                            {(rating !== null || item.tmdb_id) && <TmdbRating value={rating} unavailable="Not rated" />}
                            {item.tmdb_id && rating !== null && (
                                <span className="home-ranking-years home-ranking-votes">
                                    {formatCount(item.num_votes, 'vote')}
                                </span>
                            )}
                        </span>
                    </div>
                    <span className="home-ranking-title" id={titleId}>{title}</span>
                    {hasYear && (
                        <span className="home-ranking-years" id={`${metaId}-years`}>
                            {formatYears(item.start_year, item.end_year ?? item.start_year)}
                        </span>
                    )}
                </div>
            </Link>
        </li>
    );
}

function RankingPreview({ category }) {
    const { id, title } = category;
    const [preview, setPreview] = useState(null);
    const [error, setError] = useState(null);
    const [attempt, setAttempt] = useState(0);
    const headingId = `preview-${id}`;
    const destination = getRankingDestination(id);

    useEffect(() => {
        const controller = new AbortController();

        async function loadPreview() {
            try {
                const ranking = await (tmdbPreview ? getTmdbRanking : getRanking)(id, { limit: PREVIEW_SIZE, signal: controller.signal });
                if (!controller.signal.aborted) {
                    setPreview(ranking.items.slice(0, PREVIEW_SIZE));
                }
            } catch (requestError) {
                if (!controller.signal.aborted) {
                    setError(requestError);
                }
            }
        }

        loadPreview();
        return () => controller.abort();
    }, [id, attempt]);

    function retry() {
        setError(null);
        setAttempt(count => count + 1);
    }

    return (
        <section className="home-ranking" aria-labelledby={headingId}>
            <div className="home-ranking-heading">
                <h2 id={headingId}><Link className="home-ranking-heading-link" to={destination}>{title}</Link></h2>
                <Link
                    className="home-ranking-full"
                    to={destination}
                    aria-label={`View ranking for ${title}`}
                >
                    View ranking
                    <ArrowIcon className="home-ranking-arrow" />
                </Link>
            </div>

            {error ? (
                <ErrorState error={error} onRetry={retry} title="Unable to load this preview" heading="h3" compact />
            ) : preview === null ? (
                <LoadingState count={0} label={`Loading ${title}`} />
            ) : preview.length === 0 ? (
                <p className="home-ranking-empty">No series in this ranking yet.</p>
            ) : (
                <ol className="home-ranking-grid" role="list" aria-labelledby={headingId}>
                    {preview.map(item => <PreviewSeries key={item.rank} item={item} rankingId={id} />)}
                </ol>
            )}
        </section>
    );
}

export default function HomePage() {
    return (
        <>
            <div className="home-intro">
                <PageHeader
                    title="Discover TV series"
                    documentTitle="Watchlist.pl – Discover TV Series"
                    description="Browse ranked lists of TV series, compare ratings and explore detailed information about your favorite shows, their seasons and individual episodes."
                />
                <p className="home-intro-tagline">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor"
                        strokeWidth="2" strokeLinecap="round" aria-hidden="true" focusable="false">
                        <circle cx="12" cy="12" r="9" />
                        <path d="M12 11v5m0-8h.01" />
                    </svg>
                    No streaming, just discovery.
                </p>
            </div>
            <div className="home-rankings">
                {RANKING_CATEGORIES.map(category => <RankingPreview key={category.id} category={category} />)}
            </div>
        </>
    );
}
