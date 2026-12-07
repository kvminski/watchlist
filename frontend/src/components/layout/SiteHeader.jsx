import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';

import HeaderSearch from '../search/HeaderSearch.jsx';
import SearchIcon from '../search/SearchIcon.jsx';
import GitHubIcon from './GitHubIcon.jsx';
import Brand from '../brand/Brand.jsx';
import { getActiveRanking, getRankingDestination, RANKING_CATEGORIES } from '../../config/rankings.js';

import './SiteHeader.css';

const DESKTOP_HOVER = '(min-width: 769px) and (hover: hover) and (pointer: fine)';
const REPOSITORY_URL = 'https://github.com/kvminski/watchlist';

function HeaderNavigation({ activeRanking, homeIsCurrent, compact, onNavigate }) {
    const [open, setOpen] = useState(null);
    const [searchFocused, setSearchFocused] = useState(false);
    const navigation = useRef(null);
    const rankings = useRef(null);
    const rankingsTrigger = useRef(null);
    const pointerInside = useRef(false);
    const closeTimer = useRef(null);
    const rankingsOpen = open === 'rankings' || open === 'hover';
    const mobileTrigger = useRef(null);
    const searchTrigger = useRef(null);
    const compactSearchTrigger = useRef(null);
    const searchOpen = open === 'search';
    const restoreSearchFocus = useRef(null);

    function isMobileLayout() {
        return window.matchMedia?.('(max-width: 768px)')?.matches ?? !compact;
    }

    function closeSearch(restoreFocus) {
        if (restoreFocus) restoreSearchFocus.current = (isMobileLayout() ? searchTrigger : compactSearchTrigger).current;
        setOpen(null);
        setSearchFocused(false);
    }

    useLayoutEffect(() => {
        if (searchOpen || searchFocused) return;
        restoreSearchFocus.current?.focus();
        restoreSearchFocus.current = null;
    }, [searchOpen, searchFocused]);

    useEffect(() => () => clearTimeout(closeTimer.current), []);

    useEffect(() => {
        if (!open && !searchFocused) return;

        const mobileLayout = window.matchMedia?.('(max-width: 768px)');

        function dismissOnLayoutChange() {
            pointerInside.current = false;
            clearTimeout(closeTimer.current);
            setOpen(null);
            setSearchFocused(false);
        }

        function dismissOnOutsideClick(event) {
            if (!navigation.current.contains(event.target)) dismissOnLayoutChange();
        }

        function dismissOnEscape(event) {
            if (event.key !== 'Escape' || !open || open === 'search') return;

            event.preventDefault();
            dismissOnLayoutChange();
            if (navigation.current.contains(document.activeElement)) {
                const trigger = open === 'mobile' ? mobileTrigger : rankingsTrigger;
                trigger.current.focus();
            }
        }

        document.addEventListener('pointerdown', dismissOnOutsideClick);
        document.addEventListener('keydown', dismissOnEscape);
        mobileLayout?.addEventListener('change', dismissOnLayoutChange);
        return () => {
            document.removeEventListener('pointerdown', dismissOnOutsideClick);
            document.removeEventListener('keydown', dismissOnEscape);
            mobileLayout?.removeEventListener('change', dismissOnLayoutChange);
        };
    }, [open, searchFocused]);

    function enterRankings(event) {
        if (searchOpen || searchFocused || event.pointerType !== 'mouse' ||
            !window.matchMedia?.(DESKTOP_HOVER)?.matches) return;

        pointerInside.current = true;
        clearTimeout(closeTimer.current);
        setOpen(current => current ?? 'hover');
    }

    function leaveRankings(event) {
        if (event.pointerType !== 'mouse' || !pointerInside.current) return;

        pointerInside.current = false;
        closeTimer.current = setTimeout(() => {
            if (!rankings.current.contains(document.activeElement)) {
                setOpen(current => current === 'rankings' || current === 'hover' ? null : current);
            }
        }, 150);
    }

    function blurRankings(event) {
        if (!event.currentTarget.contains(event.relatedTarget) && !pointerInside.current) {
            setOpen(current => current === 'rankings' || current === 'hover' ? null : current);
        }
    }

    function navigate(event) {
        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;

        setOpen(null);
        onNavigate();
    }

    return (
        <nav
            className="header-navigation"
            aria-label="Main navigation"
            ref={navigation}
            onBlur={event => {
                if (!event.currentTarget.contains(event.relatedTarget) && !pointerInside.current) setOpen(null);
            }}
        >
            <button className="header-link header-mobile-toggle header-search-toggle" type="button"
                ref={searchTrigger} aria-label="Toggle series search" aria-expanded={searchOpen}
                aria-controls="header-series-search" onClick={() => setOpen(searchOpen ? null : 'search')}>
                <SearchIcon />
            </button>
            <button
                className="header-link header-mobile-toggle"
                type="button"
                ref={mobileTrigger}
                aria-label="Navigation menu"
                aria-expanded={open === 'mobile'}
                aria-controls="header-navigation-links"
                onClick={() => setOpen(open === 'mobile' ? null : 'mobile')}
            >
                <span aria-hidden="true" className="header-menu-icon" />
            </button>
            <div className="header-navigation-links" id="header-navigation-links" data-mobile-open={open === 'mobile'}>
                <Link
                    className="header-link"
                    to="/"
                    aria-current={homeIsCurrent ? 'page' : undefined}
                    onClick={navigate}
                >
                    Home
                </Link>
                <div
                    className="header-rankings"
                    ref={rankings}
                    data-expanded={rankingsOpen}
                    onPointerEnter={compact ? undefined : enterRankings}
                    onPointerMove={compact ? enterRankings : undefined}
                    onPointerLeave={leaveRankings}
                    onBlur={blurRankings}
                >
                    <button
                        className="header-link header-rankings-toggle"
                        type="button"
                        ref={rankingsTrigger}
                        aria-expanded={rankingsOpen}
                        aria-controls="header-ranking-links"
                        data-active={Boolean(activeRanking)}
                        onPointerDown={event => {
                            // Keep the search field in place until the Rankings click completes.
                            if (compact && (searchOpen || searchFocused)) event.preventDefault();
                        }}
                        onClick={() => {
                            setOpen(open === 'rankings' ? null : 'rankings');
                            if (compact && (searchOpen || searchFocused)) rankingsTrigger.current.focus({ preventScroll: true });
                        }}
                    >
                        Rankings <span className="header-chevron" aria-hidden="true" />
                    </button>
                    <span className="header-mobile-label" aria-hidden="true">Rankings</span>
                    <ul id="header-ranking-links" className="header-ranking-links" aria-label="Rankings" hidden={!rankingsOpen && open !== 'mobile'}>
                        {RANKING_CATEGORIES.map(({ id, label }) => (
                            <li key={id}>
                                <Link
                                    className="header-link"
                                    to={getRankingDestination(id)}
                                    aria-current={activeRanking === id ? 'page' : undefined}
                                    onClick={navigate}
                                >
                                    {label}
                                </Link>
                            </li>
                        ))}
                    </ul>
                </div>
                <NavLink className="header-link" to="/about" end onClick={navigate}>About</NavLink>
                <div className="header-search-slot" data-search-visible={searchOpen || searchFocused}>
                    <button className="header-link header-compact-search-toggle" type="button"
                        ref={compactSearchTrigger} aria-label="Toggle compact series search"
                        aria-expanded={searchOpen || searchFocused} aria-controls="header-series-search"
                        onClick={() => setOpen('search')}>
                        <SearchIcon />
                    </button>
                    <HeaderSearch searchOpen={searchOpen} searchFocused={searchFocused}
                        suggestionsAllowed={!rankingsOpen && open !== 'mobile'}
                        onEngage={() => {
                            pointerInside.current = false;
                            clearTimeout(closeTimer.current);
                            setSearchFocused(true);
                            setOpen(current => current === 'search' ? current : null);
                        }}
                        onLeave={target => {
                            setSearchFocused(false);
                            if (target !== searchTrigger.current) {
                                setOpen(current => current === 'search' ? null : current);
                            }
                        }}
                        onDismiss={hadSuggestions => {
                            const mobile = isMobileLayout();
                            if (!mobile && compact) closeSearch(true);
                            else if (searchOpen && !hadSuggestions) {
                                if (mobile) closeSearch(true);
                                else setOpen(null);
                            }
                        }}
                        onNavigate={() => closeSearch(false)} />
                </div>
                <a className="header-link" href={REPOSITORY_URL}>
                    <GitHubIcon className="header-github-icon" />
                    GitHub
                </a>
            </div>
        </nav>
    );
}

export default function SiteHeader({ onNavigate }) {
    const { pathname, search, key } = useLocation();
    const [compact, setCompact] = useState(false);
    const params = new URLSearchParams(search);
    const isLegacyRanking = pathname === '/' && (params.has('ranking') || params.has('page'));
    const activeRanking = pathname === '/rankings' || isLegacyRanking ? getActiveRanking(params).id : null;

    useEffect(() => {
        function updateCompact() {
            setCompact(window.scrollY >= 32);
        }

        window.addEventListener('scroll', updateCompact, { passive: true });
        updateCompact();
        return () => window.removeEventListener('scroll', updateCompact);
    }, []);

    return (
        <div className="site-header-slot">
            <header className="site-header" data-compact={compact}>
                <div className="site-header-inner">
                    <Link to="/" className="site-header-brand" aria-label="Watchlist home">
                        <Brand />
                    </Link>
                    <HeaderNavigation
                        key={key}
                        compact={compact}
                        activeRanking={activeRanking}
                        homeIsCurrent={pathname === '/' && !isLegacyRanking}
                        onNavigate={onNavigate}
                    />
                </div>
            </header>
        </div>
    );
}
