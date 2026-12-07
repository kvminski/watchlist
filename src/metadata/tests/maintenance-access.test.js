import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assertMaintenanceAccess } from '../maintenance-access.js';

test('admits a scoped maintenance role and rejects other connections', async () => {
    await assertMaintenanceAccess({ query: async () => ({ rows: [{ allowed: true }] }) });
    for (const rows of [[{ allowed: false }], [{ allowed: null }], []]) {
        await assert.rejects(assertMaintenanceAccess({ query: async () => ({ rows }) }), /dedicated catalogue maintenance role/);
    }
});
