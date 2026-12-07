import { Link, useLocation } from 'react-router-dom';

import { getSeriesDestination } from '../../api/tmdb.js';
import Artwork from "../artwork/Artwork.jsx";
import TmdbRating from "../ratings/TmdbRating.jsx";
import {
    formatCount, formatOriginCountries, formatRankingTitle, formatTmdbRating, formatYears,
} from "../../utils/formatSeries.js";

import './RankingItem.css';

function RankingItem({ item, preferOriginalTitle }) {
    const { pathname, search } = useLocation();
    const title = item.unavailable ? 'Identity pending' : formatRankingTitle(item, preferOriginalTitle);
    const originCountries = formatOriginCountries(item.metadata?.originCountries);
    const tmdbRating = formatTmdbRating(item.metadata);

    const isTopThree = item.rank >= 1 && item.rank <= 3;

    const positionClassName = isTopThree
        ? 'ranking-item-position ranking-item-position-top'
        : 'ranking-item-position';

    return (
        <li className="ranking-item">
            <div className={positionClassName}>
                #{item.rank}
            </div>

            <div className="ranking-item-artwork">
                <Artwork
                    artwork={item.artwork?.poster}
                    variant="poster"
                />
            </div>

            <div className="ranking-item-details">
                <h3 className="ranking-item-title">
                    {item.unavailable ? title : <Link
                        className="ranking-item-title-link"
                        to={getSeriesDestination(item)}
                        state={{ rankingPathname: pathname, rankingSearch: search }}
                    >
                        {title}
                    </Link>}
                </h3>

                {item.unavailable ? (
                    <div className="ranking-item-years">TMDB match not yet verified.</div>
                ) : <>
                <div className="ranking-item-years">
                    {formatYears(item.start_year, item.end_year)}
                    {originCountries && (
                        <>
                            <span aria-hidden="true"> · </span>
                            <span>{originCountries}</span>
                        </>
                    )}
                </div>

                <div className="ranking-item-metadata">
                    <span>
                        {formatCount(item.season_count, 'season')}
                    </span>

                    <span aria-hidden="true">·</span>

                    <span>
                        {formatCount(item.episode_count, 'episode')}
                    </span>

                    <span aria-hidden="true">·</span>

                    <span>
                        {item.num_votes === null ? 'No rating votes' : formatCount(item.num_votes, 'vote')}
                    </span>
                </div>
                </>}
            </div>

            <div className="ranking-item-metric ranking-item-metric-tmdb">
                <TmdbRating value={tmdbRating} unavailable={item.tmdb_id ? 'Not rated' : undefined} />
            </div>

            <div className="ranking-item-metric ranking-item-metric-score">
                <span className={item.unavailable ? 'ranking-item-score ranking-item-score-pending' : 'ranking-item-score'}>
                    {item.unavailable ? item.ranking_score : Number(item.ranking_score).toFixed(2)}
                </span>

                <span className="ranking-item-metric-label">
                    Watchlist Score
                </span>
            </div>
        </li>
    );
}

export default RankingItem;
