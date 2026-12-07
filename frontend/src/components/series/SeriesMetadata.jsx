import {
    formatCatalogueCount, formatOriginCountries, formatSeriesTitle,
} from '../../utils/formatSeries.js';

import './SeriesFacts.css';

const languageNames = new Intl.DisplayNames('en', { type: 'language', fallback: 'none' });

function formatOriginalLanguage(code) {
    return typeof code === 'string' && /^[a-z]{2,3}$/i.test(code)
        ? languageNames.of(code.toLowerCase())
        : null;
}

function formatList(values) {
    return Array.isArray(values) ? values.join(', ') : null;
}

export default function SeriesMetadata({ series }) {
    const { metadata } = series;
    const originalTitle = formatSeriesTitle(series.originalTitle);
    const facts = [
        ['Original title', originalTitle !== formatSeriesTitle(series.primaryTitle) ? originalTitle : null],
        ['Country of origin', formatOriginCountries(metadata?.originCountries)],
        ['Original language', formatOriginalLanguage(metadata?.originalLanguage)],
        ['Runtime', series.runtimeMinutes > 0 ? formatCatalogueCount(series.runtimeMinutes, 'minute') : null],
        ['Typical episode runtime', formatCatalogueCount(series.typicalEpisodeRuntimeMinutes, 'minute')],
        ['Genres', formatList(metadata?.genres)],
        ['Status', metadata?.status],
        ['Networks', formatList(metadata?.networks)],
        ['Creators', formatList(metadata?.creators)],
    ].filter(([, value]) => value);

    if (facts.length === 0) return null;

    return (
        <section className="series-facts" aria-labelledby="series-metadata-heading">
            <h2 id="series-metadata-heading">Series information</h2>
            <dl className="series-metadata">
                {facts.map(([label, value]) => (
                    <div className="series-metadata-row" key={label}>
                        <dt>{label}</dt>
                        <dd>{value}</dd>
                    </div>
                ))}
            </dl>
        </section>
    );
}
