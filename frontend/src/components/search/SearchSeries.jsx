import Artwork from '../artwork/Artwork.jsx';
import TmdbRating from '../ratings/TmdbRating.jsx';
import { formatYears } from '../../utils/formatSeries.js';

export default function SearchSeries({ item, suggestion = false }) {
    const start = item.startYear;
    return (
        <>
            <Artwork artwork={item.poster} />
            <span className="search-series-caption">
                <strong>{item.title}</strong>
                {start && <span>{formatYears(start, Number(item.endYear) || start)}</span>}
                {suggestion && item.seasonCount > 0 && (
                    <span>{item.seasonCount} {item.seasonCount === 1 ? 'season' : 'seasons'}</span>
                )}
                {item.rating !== null && <TmdbRating value={item.rating.toFixed(1)} />}
            </span>
        </>
    );
}
