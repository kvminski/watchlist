import { calculateLengthBonus, calculatePopularityBonus } from '../../ranking/score.js';

const excludedGenres = new Set(['Animation', 'Documentary', 'News', 'Reality', 'Talk', 'Game Show']);
const excludedTypes = new Set(['Documentary', 'Reality', 'Talk Show', 'News']);

function confidence(titles) {
    return Object.fromEntries([10, 25, 50, 100].map(floor => [floor, titles.filter(item => item.numVotes >= floor).length]));
}

export function checkCatalogueEligibility(series, asOf) {
    return series.adult === false &&
        typeof series.name === 'string' && Boolean(series.name.trim()) &&
        typeof series.firstAirDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(series.firstAirDate) &&
        series.firstAirDate <= asOf &&
        !excludedTypes.has(series.type) &&
        Array.isArray(series.genres) && series.genres.length > 0 &&
        !series.genres.some(genre => excludedGenres.has(genre));
}

export function previewTmdbScores(series, { asOf, priorWeight = 100 } = {}) {
    if (!Number.isFinite(priorWeight) || priorWeight <= 0) throw new RangeError('Prior weight must be positive.');
    const eligible = series.filter(item => checkCatalogueEligibility(item, asOf));
    const rated = eligible.filter(item =>
        Number.isSafeInteger(item.numVotes) && item.numVotes > 0 &&
        Number.isFinite(item.averageRating) && item.averageRating >= 0 && item.averageRating <= 10,
    );
    const referenceRating = rated.length
        ? rated.reduce((sum, item) => sum + item.averageRating, 0) / rated.length
        : null;
    const scores = rated.map(item => {
        const weighted = (item.averageRating * item.numVotes + referenceRating * priorWeight) / (item.numVotes + priorWeight);
        return {
            id: item.providerId, votes: item.numVotes,
            score: weighted + calculatePopularityBonus(item.numVotes) + calculateLengthBonus(item.episodeCount ?? 0),
        };
    });
    scores.sort((a, b) => b.score - a.score || b.votes - a.votes || a.id - b.id);
    const year = asOf.slice(0, 4);
    const categories = {
        allTimeBest: eligible,
        bestOfPoland: eligible.filter(item => item.originCountries?.includes('PL')),
        koreanDramas: eligible.filter(item => item.originCountries?.includes('KR') && item.originalLanguage === 'ko'),
        bestMiniseries: eligible.filter(item => item.type === 'Miniseries'),
        longRunningSeries: eligible.filter(item => item.seasonCount >= 5),
        newReleases: eligible.filter(item => item.firstAirDate.startsWith(year)),
        returningSeries: eligible.filter(item => !item.firstAirDate.startsWith(year) &&
            item.laterSeasonPremieres?.some(date => date.startsWith(year) && date <= asOf)),
    };
    return {
        eligible: eligible.length, unrated: eligible.length - rated.length, referenceRating, scores,
        confidence: confidence(rated),
        categoryConfidence: Object.fromEntries(Object.entries(categories).map(([name, items]) =>
            [name, { eligible: items.length, floors: confidence(items) }],
        )),
    };
}
