import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';

const excludedOrigins = new Set(['IN', 'TR']);
const provisionedPolicyPath = process.env.WATCHLIST_CATALOGUE_ORIGIN_POLICY_FILE;
const defaultPolicyPath = provisionedPolicyPath || new URL('../../data/catalogue-origin-exclusions.json', import.meta.url);
const activeLedgerPath = new URL('../../data/tmdb-catalogue-production/catalogue-active.sqlite', import.meta.url);

export function readCatalogueOriginPolicy(path = defaultPolicyPath) {
    let source;
    try {
        source = readFileSync(path, 'utf8');
    } catch (error) {
        if (error.code === 'ENOENT') {
            if (path === defaultPolicyPath && (provisionedPolicyPath || existsSync(activeLedgerPath))) {
                throw new Error('The active catalogue requires its approved origin exclusion file.');
            }
            return new Set();
        }
        throw error;
    }
    const policy = JSON.parse(source);
    if (policy.format !== 1 || !Array.isArray(policy.excludedTmdbIds) || !policy.excludedTmdbIds.length ||
        policy.excludedTmdbIds.some(id => !Number.isSafeInteger(id) || id < 1 || id > 2147483647)) {
        throw new Error('Invalid catalogue origin exclusion file.');
    }
    return new Set(policy.excludedTmdbIds);
}

export const excludedCatalogueIds = readCatalogueOriginPolicy();
export const catalogueOriginPolicyFingerprint = createHash('sha256')
    .update(JSON.stringify({version:1, origins:[...excludedOrigins], ids:[...excludedCatalogueIds].sort((a,b)=>a-b)}))
    .digest('hex');

export function assertCatalogueOrigin(id, countries, {
    refresh = false, excludedIds = excludedCatalogueIds,
} = {}) {
    if (excludedIds.has(id) || (Array.isArray(countries) && countries.some(code => excludedOrigins.has(code)))) {
        throw Object.assign(new Error(refresh
            ? `TMDB series ${id} requires country-of-origin review. Existing catalogue data was retained.`
            : `TMDB series ${id} is excluded by the catalogue origin policy.`),
        { code: refresh ? 'CATALOGUE_ORIGIN_REVIEW_REQUIRED' : 'CATALOGUE_ORIGIN_EXCLUDED' });
    }
}
