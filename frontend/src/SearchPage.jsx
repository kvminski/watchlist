import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';

import { getSeriesDestination, searchTmdb } from './api/tmdb.js';
import EmptyState from './components/feedback/EmptyState.jsx';
import ErrorState from './components/feedback/ErrorState.jsx';
import LoadingState from './components/feedback/LoadingState.jsx';
import PageHeader from './components/layout/PageHeader.jsx';
import RankingPagination from './components/rankings/RankingPagination.jsx';
import SearchIcon from './components/search/SearchIcon.jsx';
import SearchSeries from './components/search/SearchSeries.jsx';
import { isSearchQuery, searchDestination } from './components/search/searchQuery.js';

const PAGE_SIZE = 20;

function Results({ query, page }) {
    const [result, setResult] = useState(null);
    const [error, setError] = useState(null);
    const [attempt, setAttempt] = useState(0);
    const navigate = useNavigate();

    useEffect(() => {
        const controller = new AbortController();
        searchTmdb(query, { page, signal: controller.signal }).then(data => {
            if (!controller.signal.aborted) setResult(data);
        }).catch(reason => {
            if (!controller.signal.aborted) setError(reason);
        });
        return () => controller.abort();
    }, [query, page, attempt]);

    if (error) return <ErrorState title="Unable to load search results" error={error}
        onRetry={() => { setError(null); setAttempt(count => count + 1); }} />;
    if (!result) return <LoadingState count={0} label="Loading search results" />;
    if (result.total === 0) return <EmptyState title="No series found" description="Try another title or part of a title." />;
    if (!result.items.length) return <EmptyState title="No results on this page"
        description={<Link to={searchDestination(query)}>Return to the first page</Link>} />;

    return (
        <>
            <p className="search-count" role="status">{result.total} {result.total === 1 ? 'result' : 'results'}</p>
            <ul className="search-grid" aria-label="Search results">
                {result.items.map(item => (
                    <li key={item.tmdb_id}><Link className="search-card" to={getSeriesDestination(item)}>
                        <SearchSeries item={item} />
                    </Link></li>
                ))}
            </ul>
            <RankingPagination page={page} pageSize={PAGE_SIZE} totalCount={result.total}
                label="Search pagination" onPageChange={next => {
                    navigate(searchDestination(query, next));
                    window.scrollTo(0, 0);
                }} />
        </>
    );
}

function SearchForm({ query }) {
    const [value, setValue] = useState(query);
    const navigate = useNavigate();
    return (
        <form className="search-page-form search-form" role="search" aria-label="Search catalogue"
            onSubmit={event => {
                event.preventDefault();
                if (isSearchQuery(value.trim()) || !value.trim()) navigate(searchDestination(value));
            }}>
            <div className="search-input-shell">
                <SearchIcon />
                <input type="search" aria-label="Search catalogue" placeholder="Search series..." maxLength={100}
                    value={value} onChange={event => setValue(event.target.value)} />
            </div>
            <button type="submit" className="ranking-pagination-button"
                disabled={Boolean(value.trim()) && !isSearchQuery(value.trim())}>Search</button>
        </form>
    );
}

export default function SearchPage() {
    const [params] = useSearchParams();
    const query = (params.get('q') ?? '').trim();
    const pageParam = params.get('page') ?? '1';
    const page = /^[1-9]\d{0,2}$/.test(pageParam) && Number(pageParam) <= 200 ? Number(pageParam) : 1;
    return (
        <>
            <PageHeader title="Search results" documentTitle="Search Results | Watchlist.pl" />
            <SearchForm key={query} query={query} />
            {isSearchQuery(query)
                ? <Results key={JSON.stringify([query, page])} query={query} page={page} />
                : <EmptyState title="Search the catalogue" description="Enter at least two letters or numbers." />}
        </>
    );
}
