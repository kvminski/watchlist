import './TmdbRating.css';

export default function TmdbRating({ value, unavailable = '—' }) {
    return (
        <span className="tmdb-rating">
            {value !== null && <span className="tmdb-rating-star" aria-hidden="true">★</span>}
            <span className="tmdb-rating-value">{value ?? unavailable}</span>
            {' '}
            <span className="tmdb-rating-source">TMDB</span>
        </span>
    );
}
