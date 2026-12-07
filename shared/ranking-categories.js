export const RANKING_CATEGORIES = Object.freeze([
    Object.freeze({ id: 'allTimeBest', label: 'All-Time Best', title: 'All-Time Best', cap: 2000 }),
    Object.freeze({ id: 'newReleases', label: 'New Releases', title: 'New Releases', cap: 100 }),
    Object.freeze({ id: 'returningSeries', label: 'Returning Series', title: 'Returning Series', cap: 100 }),
    Object.freeze({ id: 'bestOfPoland', label: 'Best of Poland', title: 'Best of Poland', cap: 386 }),
    Object.freeze({ id: 'koreanDramas', label: 'Korean Dramas', title: 'Korean Dramas', cap: 84 }),
    Object.freeze({ id: 'bestMiniseries', label: 'Best Miniseries', title: 'Best Miniseries', cap: 500 }),
    Object.freeze({ id: 'longRunningSeries', label: 'Long-running Series', title: 'Long-running Series', cap: 300 }),
]);

export const DEFAULT_RANKING = 'allTimeBest';
export const RANKING_PAGE_SIZE = 50;

export function hasRankingStructure(rankings) {
    return rankings != null && Object.keys(rankings).length === RANKING_CATEGORIES.length &&
        RANKING_CATEGORIES.every(({ id }) =>
            Object.hasOwn(rankings, id) && Array.isArray(rankings[id]) && rankings[id].every((row, index) =>
                row?.rank === index + 1 && typeof row.score === 'string' && /^\d+(\.\d+)?$/.test(row.score)));
}
