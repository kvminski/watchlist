import { useEffect, useRef, useState } from 'react';
import { Link, Route, Routes, useLocation, useParams } from 'react-router-dom';

import { tmdbPreview } from './api/tmdb.js';
import AboutPage from './AboutPage.jsx';
import HomePage from './HomePage.jsx';
import SiteHeader from './components/layout/SiteHeader.jsx';
import PageHeader from './components/layout/PageHeader.jsx';
import SeriesDetailsPage from './SeriesDetailsPage.jsx';
import SearchPage from './SearchPage.jsx';
import RankingsPage from './RankingsPage.jsx';

import './App.css';

function NotFoundPage() {
    return (
        <>
            <PageHeader title="Page Not Found" />
            <Link className="app-route-link" to="/rankings">Back to rankings</Link>
        </>
    );
}

function SeriesDestination() {
    const { imdbId, tmdbId } = useParams();
    const { state } = useLocation();

    if (tmdbId ? !/^[1-9]\d{0,9}$/.test(tmdbId) || Number(tmdbId) > 2147483647
        : tmdbPreview || !/^tt[0-9]{7,20}$/.test(imdbId)) {
        return <NotFoundPage />;
    }

    return (
        <SeriesDetailsPage
            key={tmdbId ?? imdbId}
            imdbId={imdbId}
            tmdbId={tmdbId}
            rankingSearch={state?.rankingSearch}
            rankingPathname={state?.rankingPathname}
            fromHome={state?.fromHome}
        />
    );
}

function App() {
    const { pathname, search } = useLocation();
    const params = new URLSearchParams(search);
    const previousPathname = useRef(pathname);
    const main = useRef(null);
    const [usingPointer, setUsingPointer] = useState(false);

    useEffect(() => {
        if (previousPathname.current !== pathname) {
            previousPathname.current = pathname;
            main.current.focus();
        }
    }, [pathname]);

    return (
        <div
            className="app"
            onPointerDownCapture={() => setUsingPointer(true)}
            onKeyDownCapture={() => setUsingPointer(false)}
        >
            <a
                className="skip-link"
                href="#main-content"
                onClick={(event) => {
                    event.preventDefault();
                    main.current.focus();
                }}
            >
                Skip to main content
            </a>
            <SiteHeader onNavigate={() => main.current.focus({ preventScroll: true })} />

            <main
                className="app-main"
                id="main-content"
                ref={main}
                tabIndex={-1}
                data-pointer-navigation={usingPointer || undefined}
            >
                <div className="app-content">
                    <Routes>
                        <Route path="/" element={params.has('ranking') || params.has('page')
                            ? <RankingsPage />
                            : <HomePage />} />
                        <Route path="/rankings" element={<RankingsPage />} />
                        <Route path="/search" element={<SearchPage />} />
                        <Route path="/about" element={<AboutPage />} />
                        <Route path="/series/tmdb/:tmdbId" element={<SeriesDestination />} />
                        <Route path="/series/:imdbId" element={<SeriesDestination />} />
                        <Route path="*" element={<NotFoundPage />} />
                    </Routes>
                </div>
            </main>
        </div>
    );
}

export default App;
