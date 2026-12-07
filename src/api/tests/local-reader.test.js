import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { readLocalReader } from '../local-reader.js';

test('local reader is opt-in and accepts only a versioned snapshot basename', t => {
    const directory = mkdtempSync(join(tmpdir(), 'watchlist-local-reader-'));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    const config = join(directory, 'selector.json');

    assert.equal(readLocalReader(config), null);
    writeFileSync(config, JSON.stringify({ snapshot: '../snapshot.json' }));
    assert.throws(() => readLocalReader(config), /Invalid local TMDB ranking snapshot name/);
    const snapshot = `private-rankings-v1-${'a'.repeat(64)}.json`;
    writeFileSync(config, JSON.stringify({ snapshot }));
    assert(readLocalReader(config).endsWith(join('data', 'tmdb-catalogue-production', snapshot)));
});
