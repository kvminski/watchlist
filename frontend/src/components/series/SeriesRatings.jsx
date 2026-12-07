import { formatCount } from '../../utils/formatSeries.js';
import TmdbRating from '../ratings/TmdbRating.jsx';

import './SeriesFacts.css';

export default function SeriesRatings({ ratings, unavailable = "Unavailable" }) {
    const rating = ratings?.tmdb;
    const score = rating?.averageRating;
    const votes = rating?.numVotes;
    const available = Number.isFinite(score) && score >= 0 && score <= 10
        && Number.isSafeInteger(votes) && votes > 0;

    return (
        <section className="series-rating" aria-label="Ratings">
            <TmdbRating value={available ? `${score.toFixed(1)} / 10` : null} unavailable={unavailable} />
            {available && <span className="series-rating-votes">{formatCount(votes, 'vote')}</span>}
        </section>
    );
}
