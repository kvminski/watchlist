import { DEFAULT_RANKING, RANKING_CATEGORIES, RANKING_PAGE_SIZE } from '../../../shared/ranking-categories.js';

export { DEFAULT_RANKING, RANKING_CATEGORIES, RANKING_PAGE_SIZE };

export const LEGACY_RANKING_CATEGORIES = [
    {
        id: 'overall',
        label: 'Overall',
        title: 'Overall Ranking',
    },
    {
        id: 'series',
        label: 'TV Series',
        title: 'TV Series Ranking',
    },
    {
        id: 'longRunning',
        label: 'Long-running',
        title: 'Long-running Series',
    },
    {
        id: 'miniseries',
        label: 'Miniseries',
        title: 'Miniseries Ranking',
    },
    {
        id: 'popular',
        label: 'Most Popular',
        title: 'Most Popular Series',
    },
];

export function getRankingDestination(id = DEFAULT_RANKING) {
    return {
        pathname: '/rankings',
        search: id === DEFAULT_RANKING ? '' : `?ranking=${id}`,
    };
}

export function getActiveRanking(searchParams) {
    const values = searchParams.getAll('ranking');
    const id = values.length === 1 ? values[0] : DEFAULT_RANKING;

    return RANKING_CATEGORIES.find(category => category.id === id)
        ?? LEGACY_RANKING_CATEGORIES.find(category => category.id === id)
        ?? RANKING_CATEGORIES.find(category => category.id === DEFAULT_RANKING);
}
