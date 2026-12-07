const numberFormatter = new Intl.NumberFormat('en-US');
const regionNames = new Intl.DisplayNames('en', { type: 'region', fallback: 'none' });

export function formatOriginCountries(codes) {
    if (!Array.isArray(codes)) {
        return null;
    }

    const countries = codes
        .filter(code => typeof code === 'string' && /^[a-z]{2}$/i.test(code))
        .map(code => regionNames.of(code.toUpperCase()))
        .filter(Boolean);

    return [...new Set(countries)].join(', ');
}

export function formatSeriesTitle(title) {
    return typeof title === 'string' ? title.replace(/_+/g, ' ').replace(/\s+/g, ' ').trim() : '';
}

export function formatRankingTitle(item, preferOriginalTitle) {
    const original = preferOriginalTitle ? formatSeriesTitle(item.original_title) : '';
    return original || formatSeriesTitle(item.primary_title) || 'Untitled series';
}

export function formatTmdbRating(metadata) {
    const rating = metadata?.provider === 'tmdb' ? metadata.rating?.averageRating : null;
    return Number.isFinite(rating) ? rating.toFixed(1) : null;
}

export function formatYears(startYear, endYear) {
    if (startYear === null) {
        return 'Unknown year';
    }

    if (endYear === null) {
        return `${startYear} –`;
    }

    if (startYear === endYear) {
        return String(startYear);
    }

    return `${startYear} – ${endYear}`;
}

export function formatCount(count, label) {
    const formattedCount = numberFormatter.format(count);

    return `${formattedCount} ${label}${count === 1 ? '' : 's'}`;
}

export function formatCatalogueCount(value, unit) {
    return Number.isSafeInteger(value) && value >= 0 ? formatCount(value, unit) : null;
}

const seriesTypes = new Map([
    ['tvSeries', 'TV series'],
    ['tvMiniSeries', 'Miniseries'],
]);

export function formatSeriesSummary(series) {
    return [
        formatYears(series.startYear ?? null, series.endYear ?? null),
        seriesTypes.get(series.titleType) ?? (series.tmdbId ? series.titleType : null),
        formatCatalogueCount(series.seasonCount, 'season'),
        formatCatalogueCount(series.episodeCount, 'episode'),
    ].filter(Boolean).join(' · ');
}

const airDateFormatter = new Intl.DateTimeFormat('en-US', {
    dateStyle: 'medium',
    timeZone: 'UTC',
});

export function formatAirDate(value) {
    const date = typeof value === 'string' ? Date.parse(value) : NaN;
    return Number.isFinite(date) ? airDateFormatter.format(date) : null;
}
