import { useEffect, useRef, useState } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';

import PageHeader from './components/layout/PageHeader.jsx';
import RankingList from './components/rankings/RankingList.jsx';
import RankingTabs from './components/rankings/RankingTabs.jsx';
import RankingPagination from './components/rankings/RankingPagination.jsx';

import LoadingState from './components/feedback/LoadingState.jsx';
import ErrorState from './components/feedback/ErrorState.jsx';
import EmptyState from './components/feedback/EmptyState.jsx';

import { getTmdbRanking, tmdbPreview } from './api/tmdb.js';
import { getRanking } from './api/rankings.js';

import {
    DEFAULT_RANKING,
    getActiveRanking,
    RANKING_PAGE_SIZE,
} from './config/rankings.js';

function RankingsPage() {
    const heading = useRef(null);
    const { pathname } = useLocation();
    const [searchParams, setSearchParams] = useSearchParams();
    const pageValues = searchParams.getAll('page');
    const activeCategory = getActiveRanking(searchParams);
    const categoryTitle = activeCategory.title;
    const namedCategory = searchParams.getAll('ranking').length === 1 && searchParams.get('ranking') === activeCategory.id;
    const rankingTitle = namedCategory
        ? `${categoryTitle}${/Poland|Series|Dramas|Miniseries|Ranking/i.test(categoryTitle) ? '' : ' TV Series'}`
        : 'TV Series Rankings';
    const [pageValue = '1'] = pageValues;
    const requestedPage = Number(pageValue);
    const page = pageValues.length <= 1
        && /^[1-9][0-9]*$/.test(pageValue)
        && Number.isSafeInteger((requestedPage - 1) * RANKING_PAGE_SIZE)
        ? requestedPage
        : 1;

    function updateRanking(nextRanking, nextPage) {
        const params = new URLSearchParams(searchParams);

        params.delete('ranking');
        params.delete('page');

        if (nextRanking !== DEFAULT_RANKING || pathname === '/') {
            params.set('ranking', nextRanking);
        }

        if (nextPage !== 1) {
            params.set('page', String(nextPage));
        }

        setSearchParams(params);
    }

    function handleRankingChange(nextRanking) {
        if (nextRanking !== activeCategory.id) {
            updateRanking(nextRanking, 1);
        }
    }

    function handlePageChange(nextPage) {
        updateRanking(activeCategory.id, nextPage);
        heading.current.focus({ preventScroll: true });
    }

    return (
        <>
            <PageHeader
                headingRef={heading}
                title="TV Series Rankings"
                documentTitle={`${rankingTitle} | Watchlist.pl`}
                description="Discover the highest-ranked television series."
            />

            <RankingTabs
                activeRanking={activeCategory.id}
                onRankingChange={handleRankingChange}
            />

            <RankingResults
                key={`${activeCategory.id}:${page}`}
                activeCategory={activeCategory}
                page={page}
                onPageChange={handlePageChange}
            />
        </>
    );
}

function RankingResults({ activeCategory, page, onPageChange }) {
    const [ranking, setRanking] = useState(null);
    const [error, setError] = useState(null);
    const [retryCount, setRetryCount] = useState(0);

    function handlePageChange(nextPage) {
        if (ranking === null) {
            return;
        }

        const totalPages = Math.ceil(
            ranking.totalCount / RANKING_PAGE_SIZE,
        );

        if (
            !Number.isSafeInteger(nextPage)
            || nextPage < 1
            || nextPage > totalPages
            || nextPage === page
        ) {
            return;
        }

        onPageChange(nextPage);

        window.scrollTo({
            top: 0,
            behavior: 'instant',
        });
    }

    function handleRetry() {
        setRanking(null);
        setError(null);
        setRetryCount((previousCount) => previousCount + 1);
    }

    useEffect(() => {
        const controller = new AbortController();

        async function loadRanking() {
            try {
                const data = await (tmdbPreview ? getTmdbRanking : getRanking)(activeCategory.id, {
                    limit: RANKING_PAGE_SIZE,
                    offset: (page - 1) * RANKING_PAGE_SIZE,
                    signal: controller.signal,
                });

                if (!controller.signal.aborted) {
                    setRanking(data);
                }

            } catch (error) {
                if (!controller.signal.aborted) {
                    setError(error);
                }
            }
        }

        loadRanking();

        return () => {
            controller.abort();
        };
    }, [activeCategory.id, page, retryCount]);

    return (
        <>
            {error ? (
                <ErrorState
                    error={error}
                    onRetry={handleRetry}
                />
            ) : ranking === null ? (
                <LoadingState />
            ) : ranking.totalCount === 0 ? (
                <EmptyState description={ranking.year
                    ? `No TV series found for calendar year ${ranking.year}.`
                    : undefined}
                />
            ) : ranking.items.length === 0 ? (
                <EmptyState
                    title="Page unavailable"
                    description="This ranking page is no longer available."
                    actionLabel={page === 1 ? 'Try again' : 'Back to first page'}
                    onAction={page === 1 ? handleRetry : () => handlePageChange(1)}
                />
            ) : (
                <section aria-labelledby="ranking-heading">
                    <div className="ranking-heading">
                        <h2 id="ranking-heading">
                            {activeCategory.title}
                            {ranking.year && ` · ${ranking.year}`}
                        </h2>

                        <span className="ranking-count">
                            {ranking.totalCount.toLocaleString('en-US')}
                            {' '}titles
                        </span>
                    </div>

                    <RankingList
                        items={ranking.items}
                        preferOriginalTitle={activeCategory.id === 'bestOfPoland'}
                    />

                    <RankingPagination
                        page={page}
                        pageSize={RANKING_PAGE_SIZE}
                        totalCount={ranking.totalCount}
                        onPageChange={handlePageChange}
                    />
                </section>
            )}
        </>
    );
}

export default RankingsPage;
