const dayMs = 86_400_000;
const maxPages = 500;

function date(milliseconds) {
    return new Date(milliseconds).toISOString().slice(0, 10);
}

function daysBetween(before, after) {
    return (Date.parse(after) - Date.parse(before)) / dayMs;
}

export const smallRunLimit = 50;
const modes = ['changes', 'refresh', 'ratings', 'reconcile', 'pilot'];

export function manualRequest({ mode = 'changes', ids, all = false }) {
    if (!modes.includes(mode)) throw new Error('Unknown synchronization mode.');
    if (all && (ids !== undefined || !['reconcile', 'ratings'].includes(mode))) {
        throw new Error('Use --all only for an explicit reconciliation or ratings refresh without IDs.');
    }
    const selected = ids === undefined ? [] : [...new Set(ids.split(',').map(value => {
        if (!/^[1-9]\d*$/.test(value) || Number(value) > 2_147_483_647) throw new Error('Invalid canonical TMDB ID.');
        return Number(value);
    }))].sort((a, b) => a - b);
    if ((mode === 'changes' && selected.length) || (mode !== 'changes' && !selected.length && !all)) {
        throw new Error('Supply explicit --ids for selected work, or --all where supported.');
    }
    if (mode === 'pilot' && selected.length > smallRunLimit) throw new Error('Pilot limited to 50 unique series.');
    return { mode, ids: selected, all };
}

export function checkRunApproval(request, minutes, targets, approveLarge) {
    if (request.mode === 'pilot' && (minutes > 15 || targets.length > smallRunLimit)) {
        throw new Error('Pilot limited independently to 50 series and 15 minutes.');
    }
    if (targets.length > smallRunLimit && !approveLarge) {
        throw new Error('This plan exceeds 50 series. Review the scope and supply --approve-large only after explicit approval.');
    }
}

export function acquisitionBaseline(catalogue) {
    if (!catalogue.length) return null;
    const oldest = Math.min(...catalogue.map(row => Date.parse(row.fetched_at)));
    if (!Number.isFinite(oldest)) return null;
    return { through: date(oldest - dayMs) };
}

export function changeWindow(now, previous) {
    const through = date(now - dayMs);
    const last = previous?.through;
    if (last && last > through) throw new Error('Current date precedes the synchronization checkpoint.');
    const elapsed = last ? daysBetween(last, through) : Infinity;
    const gap = elapsed > 12;
    return {
        through,
        window: !gap && elapsed > 0 ? { start: date(Date.parse(last) - dayMs), end: through } : null,
        gap,
    };
}

export async function changedCatalogueIds(get, window, catalogueIds, options) {
    const changed = new Set();
    if (!window) return changed;
    // Split by UTC day to keep pagination bounded even after several missed runs.
    for (let cursor = Date.parse(window.start); cursor <= Date.parse(window.end); cursor += dayMs) {
        const day = date(cursor);
        let pages, expected;
        let received = 0;
        for (let page = 1; page <= (pages ?? 1); page++) {
            options?.admissionSignal?.throwIfAborted();
            const result = await get('tv/changes', { start_date: day, end_date: day, page }, options);
            if (result.total_pages >= maxPages) {
                throw Object.assign(new Error('TMDB change window exceeds reliable pagination.'), { code: 'CHANGE_FEED_LIMIT' });
            }
            if (result.page !== page || !Number.isInteger(result.total_pages) || result.total_pages < 0 ||
                (pages !== undefined && result.total_pages !== pages) ||
                (expected !== undefined && result.total_results !== expected) ||
                !Array.isArray(result.results) || (page < result.total_pages && !result.results.length) ||
                (result.total_pages === 0 && result.results.length)) {
                throw new Error('Incomplete or invalid TMDB TV change feed page.');
            }
            pages = result.total_pages;
            expected = result.total_results;
            received += result.results.length;
            for (const { id } of result.results) {
                if (!Number.isSafeInteger(id) || id < 1) throw new Error('Invalid TMDB change identity.');
                if (catalogueIds.has(id)) changed.add(id);
            }
        }
        if (Number.isSafeInteger(expected) && expected !== received) throw new Error('Incomplete TMDB TV change feed results.');
    }
    return changed;
}

export function selectTargets(catalogue, changed, request, window) {
    const ids = new Set(catalogue.map(row => row.id));
    if (request.ids.some(id => !ids.has(id))) throw new Error('Every requested TMDB ID must already exist in the catalogue.');
    const targets = request.mode === 'changes'
        ? [...changed].filter(id => ids.has(id)).sort((a, b) => a - b)
        : request.all ? [...ids] : request.ids;
    const coversChangeHistory = (request.mode === 'changes' && window.window !== null && !window.gap)
        || (request.mode === 'reconcile' && request.all);
    const selected = new Set(targets);
    return {
        targets,
        through: coversChangeHistory ? window.through : null,
        estimated_detail_requests: catalogue.reduce((sum, row) => sum + (selected.has(row.id) ? 1 + row.season_count : 0), 0),
    };
}
