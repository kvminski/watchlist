import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assertCatalogueOrigin } from '../catalogue-origin-policy.js';
import { recordCheck } from '../../deployment/catalogue.js';
import { publishSeries } from '../import/catalogue-writer.js';
import { createStagingExecutor } from '../import/staging.js';

test('policy rejects structured excluded origins and tombstones but permits missing origins', () => {
    const excludedIds = new Set([123]);
    for (const origins of [['IN'], ['FR', 'TR']]) {
        assert.throws(() => assertCatalogueOrigin(1, origins,{excludedIds}), {code:'CATALOGUE_ORIGIN_EXCLUDED'});
    }
    assert.throws(() => assertCatalogueOrigin(123, [],{excludedIds}), {code:'CATALOGUE_ORIGIN_EXCLUDED'});
    assert.doesNotThrow(() => assertCatalogueOrigin(1, [],{excludedIds}));
});

test('excluded refresh stops before child tasks or any catalogue writes', async () => {
    const series={providerId:1,originCountries:['FR','TR']};
    const acquire=createStagingExecutor({metadata:{getSeriesDetails:async()=>({series,seasons:[]})},refresh:true});
    await assert.rejects(acquire({kind:'series',series_id:1}), {code:'CATALOGUE_ORIGIN_REVIEW_REQUIRED'});
    await assert.rejects(publishSeries({query:()=>assert.fail('Must not write')},{series},{refresh:true}),
        {code:'CATALOGUE_ORIGIN_REVIEW_REQUIRED'});
});

test('deployment accepts retained unknown origins and rejects excluded origins', () => {
    const row={id:1,name:'Fixture',first_air_date:null,vote_average:null,vote_count:0,
        metadata:{originCountries:[]},fetched_at:'2026-01-01T00:00:00+00:00'};
    assert.doesNotThrow(()=>recordCheck('series','1',row));
    row.metadata.originCountries=['IN'];
    assert.throws(()=>recordCheck('series','1',row),{code:'CATALOGUE_ORIGIN_EXCLUDED'});
});

test('a configured shared origin policy remains mandatory outside an application release', async () => {
    const work = await mkdtemp(join(tmpdir(), 'watchlist-policy-'));
    const policy = join(work, 'origin-policy.json');
    await writeFile(policy, JSON.stringify({ format: 1, excludedTmdbIds: [123] }));
    const moduleUrl = new URL('../catalogue-origin-policy.js', import.meta.url);
    const script = `import { excludedCatalogueIds } from ${JSON.stringify(moduleUrl.href)};
        if (!excludedCatalogueIds.has(123)) process.exitCode = 1;`;
    const load = path => spawnSync(process.execPath, ['--input-type=module', '-e', script], {
        encoding: 'utf8',
        env: { ...process.env, WATCHLIST_CATALOGUE_ORIGIN_POLICY_FILE: path },
    });
    const present = load(policy);
    assert.equal(present.status, 0, present.stderr);
    const missing = load(join(work, 'missing-policy.json'));
    assert.equal(missing.status, 1, missing.stderr);
    assert.match(missing.stderr, /requires its approved origin exclusion file/);
});
