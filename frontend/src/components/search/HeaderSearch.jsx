import { useEffect, useId, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { getSeriesDestination, searchTmdb } from '../../api/tmdb.js';
import SearchIcon from './SearchIcon.jsx';
import SearchSeries from './SearchSeries.jsx';
import { isSearchQuery, searchDestination } from './searchQuery.js';
import './Search.css';

export default function HeaderSearch({ searchOpen, searchFocused, suggestionsAllowed, onEngage, onLeave, onDismiss, onNavigate }) {
    const [value, setValue] = useState('');
    const [engaged, setEngaged] = useState(false);
    const [selected, setSelected] = useState(-1);
    const [response, setResponse] = useState(null);
    const input = useRef(null);
    const listId = useId();
    const navigate = useNavigate();
    const query = value.trim();
    const expanded = suggestionsAllowed && engaged && isSearchQuery(query);
    const current = response?.query === query ? response : null;
    const items = current?.items ?? [];
    const optionCount = items.length + 1;

    useEffect(() => {
        if (searchOpen) input.current.focus({ preventScroll: true });
    }, [searchOpen]);

    useEffect(() => {
        if (!expanded || current) return;
        const controller = new AbortController();
        const timer = setTimeout(async () => {
            try {
                const result = await searchTmdb(query, { limit: 6, signal: controller.signal });
                if (!controller.signal.aborted) setResponse({ query, items: result.items });
            } catch {
                if (!controller.signal.aborted) setResponse({ query, error: true });
            }
        }, 300);
        return () => {
            clearTimeout(timer);
            controller.abort();
        };
    }, [expanded, query, current]);

    function update(next) {
        setValue(next);
        setSelected(-1);
        setEngaged(true);
    }

    function choose(index) {
        if (!isSearchQuery(query)) return;
        setEngaged(false);
        onNavigate();
        navigate(index >= 0 && index < items.length
            ? getSeriesDestination(items[index])
            : searchDestination(query));
    }

    function keyDown(event) {
        if (event.nativeEvent.isComposing) return;
        if (event.key === 'Escape' && (expanded || searchOpen || searchFocused)) {
            event.preventDefault();
            event.stopPropagation();
            setEngaged(false);
            setSelected(-1);
            onDismiss(expanded);
        }
        if (['ArrowDown', 'ArrowUp'].includes(event.key) && isSearchQuery(query)) {
            event.preventDefault();
            if (!current) return;
            setEngaged(true);
            const next = event.key === 'ArrowDown' ? (selected + 1) % optionCount
                : selected <= 0 ? optionCount - 1 : selected - 1;
            setSelected(next);
        }
    }

    const status = !expanded ? '' : !current ? 'Loading suggestions…' : current.error
        ? 'Suggestions unavailable.' : items.length ? `${items.length} suggestions available.` : 'No matching series.';

    return (
        <form id="header-series-search" className="header-search search-form" data-search-open={searchOpen} data-search-focused={searchFocused} role="search" aria-label="Site search"
            onBlur={event => {
                if (!event.currentTarget.contains(event.relatedTarget)) {
                    setEngaged(false);
                    setSelected(-1);
                    onLeave(event.relatedTarget);
                }
            }}
            onSubmit={event => { event.preventDefault(); choose(selected); }}>
            <div className="search-input-shell">
                <SearchIcon />
                <input ref={input} value={value} onChange={event => update(event.target.value)} onKeyDown={keyDown}
                    onFocus={() => { onEngage(); setEngaged(true); }} onClick={() => setEngaged(true)}
                    type="search" enterKeyHint="search" autoComplete="off" maxLength={100}
                    placeholder="Search series..." aria-label="Search series" role="combobox"
                    aria-autocomplete="list" aria-expanded={expanded} aria-haspopup="listbox" aria-controls={expanded ? listId : undefined}
                    aria-activedescendant={expanded && selected >= 0 ? `${listId}-${selected}` : undefined} />
                {value && <button className="search-clear" type="button" aria-label="Clear search"
                    onClick={() => { update(''); input.current.focus(); }}>×</button>}
            </div>
            <span className="search-announcement" aria-live="polite" aria-atomic="true">{status}</span>
            {expanded && (
                <div className="search-suggestions">
                    {!items.length && <p aria-hidden="true">{status}</p>}
                    {current?.error && <button type="button" className="search-retry" onClick={() => {
                        setResponse(null);
                        input.current.focus();
                    }}>Retry suggestions</button>}
                    <ul id={listId} role="listbox" aria-label="Series suggestions">
                        {items.map((item, index) => (
                            <li key={item.tmdb_id} id={`${listId}-${index}`} role="option" aria-selected={selected === index}
                                onPointerDown={event => event.preventDefault()} onClick={() => choose(index)}>
                                <SearchSeries item={item} suggestion />
                            </li>
                        ))}
                        <li id={`${listId}-${items.length}`} role="option" aria-selected={selected === items.length}
                            onPointerDown={event => event.preventDefault()} onClick={() => choose(items.length)}>
                            View all results
                        </li>
                    </ul>
                </div>
            )}
        </form>
    );
}
