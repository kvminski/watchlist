import { RANKING_CATEGORIES } from '../../shared/ranking-categories.js';

const caps = Object.fromEntries(RANKING_CATEGORIES.map(({ id, cap }) => [id, cap]));

export const RANKING_ALGORITHM_VERSION = '0.1.0';

export const RANKING_CONFIG = Object.freeze({
    bayesianWeight: 10_000,
    popularityWeight: 0.50,
    popularityScale: 10_000,
    lengthWeight: 0.30,
    lengthScale: 10,
    episodeCap: 100,
});

export const EXCLUDED_GENRES = Object.freeze([
    'Animation',
    'Documentary',
    'Reality-TV',
    'Game-Show',
    'Talk-Show',
    'News',
]);

export const RANKING_PRESETS = Object.freeze({
    overall: Object.freeze({
        minVotes: 1_000,
        minSeasons: 0,
        titleType: null,
        sortBy: 'rankingScore',
    }),

    series: Object.freeze({
        minVotes: 1_000,
        minSeasons: 2,
        titleType: 'tvSeries',
        sortBy: 'rankingScore',
    }),

    longRunning: Object.freeze({
        minVotes: 1_000,
        minSeasons: 5,
        titleType: 'tvSeries',
        sortBy: 'rankingScore',
    }),

    miniseries: Object.freeze({
        minVotes: 500,
        minSeasons: 0,
        titleType: 'tvMiniSeries',
        sortBy: 'rankingScore',
    }),

    popular: Object.freeze({
        minVotes: 1_000,
        minSeasons: 0,
        titleType: null,
        sortBy: 'numVotes',
    }),

    allTimeBest: Object.freeze({
        minVotes: 5_000, minSeasons: 0, titleType: null,
        sortBy: 'rankingScore', cap: caps.allTimeBest,
    }),

    bestMiniseries: Object.freeze({
        minVotes: 1_000, minSeasons: 0, titleType: 'tvMiniSeries',
        sortBy: 'rankingScore', cap: caps.bestMiniseries,
    }),

    longRunningSeries: Object.freeze({
        minVotes: 2_000, minSeasons: 5, titleType: 'tvSeries',
        sortBy: 'rankingScore', cap: caps.longRunningSeries,
    }),

    newReleases: Object.freeze({
        minVotes: 500, minSeasons: 0, titleType: null,
        sortBy: 'rankingScore', cap: caps.newReleases, calendarRule: 'seriesPremiere',
    }),

    returningSeries: Object.freeze({
        minVotes: 1_000, minSeasons: 2, titleType: null,
        sortBy: 'rankingScore', cap: caps.returningSeries, calendarRule: 'seasonPremiere',
    }),

    bestOfPoland: Object.freeze({
        minVotes: 0, minSeasons: 0, titleType: null,
        sortBy: 'rankingScore', cap: caps.bestOfPoland,
    }),

    koreanDramas: Object.freeze({
        minVotes: 0, minSeasons: 0, titleType: null,
        sortBy: 'numVotes', cap: caps.koreanDramas,
    }),
});
