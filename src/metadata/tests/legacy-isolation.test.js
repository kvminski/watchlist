import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

function run(script, ...args) {
    const file = fileURLToPath(new URL('../import/' + script, import.meta.url));
    return spawnSync(process.execPath, [file, ...args], { encoding: 'utf8' });
}

test('retired legacy manifest commands fail before opening the production ledger', () => {
    for (const command of ['prepare-matched', 'expand']) {
        const result = run('cli.js', command, '--production');
        assert.equal(result.status, 1, result.stderr);
        assert.match(result.stderr, /only in the isolated recovery checkout/);
    }
});

test('the evidence reader rejects identity mutation and invalid review limits', () => {
    for (const command of ['accept', 'match']) {
        const result = run('identity-cli.js', command);
        assert.equal(result.status, 1, result.stderr);
        assert.match(result.stderr, /Choose status or review/);
    }
    const result = run('identity-cli.js', 'review', '--limit', '0');
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /Limit must be between 1 and 5000/);
});
