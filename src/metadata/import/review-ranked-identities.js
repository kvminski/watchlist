import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve, dirname, join } from 'node:path';

import pool from '../../db.js';
import { getHistoricalMembership } from '../../ranking/historical-membership.js';
import { loadPrivateRankings } from '../../api/queries/tmdb-rankings.js';
import { prepareSources } from '../poc/sources.js';
import { normalizeTitle } from '../matching/titles.js';
import { tmdbGet } from '../providers/tmdb/client.js';
import { openIdentityLedger } from './identity.js';

const path = process.argv[2];
if (!path) throw new Error('Provide the private ranking snapshot path.');
const polish = new Set(await getHistoricalMembership('bestOfPoland'));
const korean = new Set(await getHistoricalMembership('koreanDramas'));
const snapshot = await loadPrivateRankings(path);
const original = JSON.parse(await readFile(path, 'utf8'));
const unresolved = new Map();
for (const [ranking, slots] of Object.entries(snapshot.rankings)) {
    for (const slot of slots) {
        if (slot.tmdb_id !== null) continue;
        if (!unresolved.has(slot.imdb_id)) unresolved.set(slot.imdb_id, []);
        unresolved.get(slot.imdb_id).push({ ranking, rank: slot.rank });
    }
}
const ledger = openIdentityLedger();
const ids = [...unresolved.keys()];
const local = new Map();
const decisions = new Map();
const rate = { rate: 5, maxAttempts: 3 };
async function fetchItem(endpoint, params) {
    try {
        return await tmdbGet(endpoint, params, rate);
    } catch (error) {
        if (error.statusCode === 404) return null;
        throw error;
    }
}

try {
    const { rows } = await pool.query('SELECT id, metadata FROM tmdb_catalogue.series');
    for (const { id, metadata } of rows) local.set(id, metadata);
    const owners = new Map(Object.values(snapshot.rankings).flat()
        .filter(row => row.tmdb_id !== null).map(row => [row.tmdb_id, row.imdb_id]));
    const { rows: prior } = await pool.query(`
        SELECT m.external_id, t.imdb_id FROM series_provider_mappings m
        JOIN titles t ON t.id=m.title_id JOIN metadata_providers p ON p.id=m.provider_id
        WHERE p.code='tmdb' AND m.external_id IS NOT NULL AND m.match_status='matched'
    `);
    for (const row of prior) owners.set(Number(row.external_id), row.imdb_id);
    for (const row of ledger.prepare("SELECT imdb_id,tmdb_id FROM identity WHERE status='verified'").all()) owners.set(row.tmdb_id,row.imdb_id);

    const sources = await prepareSources(pool, ids);
    const read = ledger.prepare('SELECT evidence, status FROM identity WHERE imdb_id=?');
    for (const source of sources) {
        const previous = read.get(source.imdbId);
        const evidence = JSON.parse(previous?.evidence ?? '{}');
        const candidateIds = new Set([...(evidence.candidateIds ?? []), ...(evidence.candidates ?? []).map(item=>item.id)]);
        const title = source.originalTitle ?? source.primaryTitle;
        const names = new Set([title, source.primaryTitle, ...source.alternativeTitles].map(normalizeTitle).filter(Boolean));
        const language = polish.has(source.imdbId) ? 'pl' : korean.has(source.imdbId) ? 'ko' : null;
        const country = polish.has(source.imdbId) ? 'PL' : korean.has(source.imdbId) ? 'KR' : null;
        if (!candidateIds.size && process.argv.includes('--lookup')) {
            const found = await fetchItem('search/tv', { query: title, include_adult: false });
            for (const hit of (found?.results ?? [])) {
                if (Number.isInteger(hit.id) && hit.first_air_date?.startsWith(String(source.startYear)) &&
                    [hit.name,hit.original_name].some(name=>names.has(normalizeTitle(name)))) candidateIds.add(hit.id);
            }
        }
        const findings = [];
        for (const id of candidateIds) {
            let item = local.get(id);
            if (!item && process.argv.includes('--lookup') && candidateIds.size <= 2) {
                const raw = await fetchItem(`tv/${id}`);
                if (raw?.id === id && !raw.adult) item = {
                    name:raw.name, originalName:raw.original_name, firstAirDate:raw.first_air_date,
                    originCountries:raw.origin_country, originalLanguage:raw.original_language,
                };
            }
            const titleMatches = [item?.name,item?.originalName].some(name=>names.has(normalizeTitle(name)));
            const yearMatches = Number.isInteger(source.startYear) && item?.firstAirDate?.slice(0,4) === String(source.startYear);
            const localeMatches = (!language || item?.originalLanguage === language) && (!country || item?.originCountries?.includes(country));
            const ownerConflict = owners.has(id) && owners.get(id) !== source.imdbId;
            const candidate = { id, title:item?.originalName ?? item?.name, firstAirDate:item?.firstAirDate,
                loaded:local.has(id), titleMatches, yearMatches, localeMatches, ownerConflict };
            if (titleMatches && yearMatches && localeMatches && !ownerConflict && process.argv.includes('--lookup')) {
                const external = await fetchItem(`tv/${id}/external_ids`);
                candidate.externalIdMatches = external?.imdb_id === source.imdbId;
            }
            findings.push(candidate);
        }
        const confirmed = findings.filter(candidate => candidate.externalIdMatches);
        decisions.set(source.imdbId, {
            title, year:source.startYear, previous:previous?.status ?? 'review', positions:unresolved.get(source.imdbId),
            candidates: findings, verified: confirmed.length === 1 ? confirmed[0].id : null,
        });
    }
    const claims = Map.groupBy([...decisions.values()].filter(item=>item.verified), item=>item.verified);
    for (const matches of claims.values()) if (matches.length > 1) for (const match of matches) match.verified = null;
    const directory = dirname(resolve(path));
    const rankings = Object.fromEntries(Object.entries(snapshot.rankings).map(([name, slots]) => [name, slots.map(slot => {
        const verified = decisions.get(slot.imdb_id)?.verified;
        return verified ? { ...slot, tmdb_id:verified, mapping:local.has(verified) ? 'published' : 'verified_not_published' } : slot;
    })]));
    const revised = { format: 1, algorithm: original.algorithm, rankings };
    const digest = createHash('sha256').update(JSON.stringify(revised)).digest('hex');
    const verified = [...decisions.values()].filter(row=>row.verified);
    const review = { base: snapshot.digest, revised: digest, evaluated: decisions.size,
        verified: verified.length, additionIds:[...new Set(verified.map(row=>row.verified).filter(id=>!local.has(id)))],
        entries:[...decisions.entries()].map(([imdbId,row])=>({imdbId,...row})),
    };
    await writeFile(join(directory,`private-identity-review-${digest}.json`), JSON.stringify(review,null,2), { mode:0o600, flag:'wx' });
    if (digest !== snapshot.digest) {
        await writeFile(join(directory,`private-rankings-v1-${digest}.json`),
            JSON.stringify({...revised,capturedAt:new Date().toISOString(),digest},null,2), {mode:0o600,flag:'wx'});
    }
    console.log(JSON.stringify({evaluated:review.evaluated,verified:review.verified,additionIds:review.additionIds,digest}));
} finally {
    ledger.close();
    await pool.end();
}
