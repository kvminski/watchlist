import { mkdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

import { decideMatch } from '../matching/decision.js';
import { normalizeTitle } from '../matching/titles.js';
import { tmdbGet } from '../providers/tmdb/client.js';
import { tmdbProvider } from '../providers/tmdb/provider.js';

export function openIdentityLedger() {
    const directory = new URL('../../../data/tmdb-catalogue-production/', import.meta.url);
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    const database = new DatabaseSync(new URL('identity.sqlite', directory));
    database.exec(`
        PRAGMA busy_timeout = 5000;
        CREATE TABLE IF NOT EXISTS identity (
            imdb_id TEXT PRIMARY KEY, tmdb_id INTEGER UNIQUE, status TEXT NOT NULL, evidence TEXT NOT NULL
        );
    `);
    return database;
}

export function readIdentityMatches() {
    const database = openIdentityLedger();
    try {
        return database.prepare("SELECT imdb_id, tmdb_id FROM identity WHERE status = 'verified' ORDER BY rowid").all();
    } finally {
        database.close();
    }
}

export function readIdentityReviewIds() {
    const database = openIdentityLedger();
    try {
        const ids = new Set();
        for (const row of database.prepare("SELECT evidence FROM identity WHERE status <> 'verified'").iterate()) {
            const evidence = JSON.parse(row.evidence);
            for (const id of evidence.candidateIds ?? []) ids.add(id);
            for (const candidate of evidence.candidates ?? []) ids.add(candidate.id);
        }
        return ids;
    } finally {
        database.close();
    }
}

export async function resolveIdentity(source, {
    find = imdbId => tmdbProvider.findByImdbId(imdbId, { maxAttempts: 5 }),
    externalId = async id => (await tmdbGet(`tv/${id}/external_ids`, {}, { maxAttempts: 5 })).imdb_id,
    search = async (title, year) => {
        const response = await tmdbGet('search/tv', { query: title, first_air_date_year: year, include_adult: false }, { maxAttempts: 5 });
        if (!Array.isArray(response.results)) throw new Error('Invalid TMDB search result.');
        return response.results.map(item => ({
            providerId: item.id, name: item.name, originalName: item.original_name,
            firstAirDate: item.first_air_date, originCountries: item.origin_country,
            originalLanguage: item.original_language,
        }));
    },
} = {}) {
    const candidates = await find(source.imdbId);
    if (candidates.length) {
        const decision = decideMatch(source, candidates);
        const match = decision.matchedCandidate;
        const countryConflict = source.country && match?.originCountries?.length &&
            !match.originCountries.includes(source.country);
        const languageConflict = source.language && match?.originalLanguage &&
            source.language !== match.originalLanguage;
        return {
            status: match && !countryConflict && !languageConflict ? 'verified' : 'review',
            tmdbId: match && !countryConflict && !languageConflict ? match.providerId : null,
            evidence: {
                method: 'find', candidateIds: candidates.map(item => item.providerId), reasons: decision.reasons,
                countryConflict: Boolean(countryConflict), languageConflict: Boolean(languageConflict),
            },
        };
    }

    const names = [source.originalTitle, source.primaryTitle, ...(source.alternativeTitles ?? [])];
    const used = new Set();
    const matches = new Map();
    const returned = new Map();
    for (const name of names) {
        const normalized = normalizeTitle(name);
        if (!normalized || used.has(normalized)) continue;
        used.add(normalized);
        for (const candidate of await search(name, source.startYear ?? undefined)) {
            if (Number.isSafeInteger(candidate.providerId) && candidate.providerId > 0) {
                returned.set(candidate.providerId, candidate);
                matches.set(candidate.providerId, {
                    id: candidate.providerId,
                    country: candidate.originCountries,
                    language: candidate.originalLanguage,
                    year: candidate.firstAirDate?.slice(0, 4),
                });
            }
        }
        // Keep alias fan-out bounded. Unexamined aliases can be investigated during review.
        if (used.size >= 3) break;
    }
    // A single exact candidate is only an automatic match when TMDB corroborates
    // the same external identity. Other title hits go to the review queue.
    if (returned.size === 1) {
        const [candidate] = returned.values();
        const matchesTitle = [candidate.name, candidate.originalName].some(title => used.has(normalizeTitle(title)));
        const matchesYear = source.startYear != null && String(source.startYear) === candidate.firstAirDate?.slice(0, 4);
        const matchesCountry = !source.country || candidate.originCountries?.includes(source.country);
        const matchesLanguage = !source.language || candidate.originalLanguage === source.language;
        if (matchesTitle && matchesYear && matchesCountry && matchesLanguage &&
            await externalId(candidate.providerId) === source.imdbId) {
            return {
                status: 'verified', tmdbId: candidate.providerId,
                evidence: { method: 'search_external_id', candidates: [...matches.values()] },
            };
        }
    }
    return {
        status: matches.size ? 'review' : 'unresolved',
        tmdbId: null,
        evidence: { method: 'search', candidates: [...matches.values()] },
    };
}
