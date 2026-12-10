/* Lane U: the sync UI states, the port contract they are driven by, and the
 * bilingual/RTL rules the strip and the account sheet depend on.
 *
 * These run in node with no browser: the state derivation and the port are
 * plain code. What a real browser shows is checked by eye against a dev build
 * (`npm run build:dev`, then ?sync=saved|waiting|synced|failed|conflict).
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { deriveSyncState, summarizeResults, touchedServer } from '../src/features/sync/state';
import { FakeSyncPort, makeOp } from '../src/features/sync/fake-port';
import { countPhrase, tr } from '../src/i18n';

const none = { queued: 0, failedOffline: 0, conflictRev: 0, conflictDeleted: 0, lastSyncedAt: null, online: true };

/* ---------------- the four visible states ---------------- */

test('a change with nothing owed is saved on this device', () => {
    const v = deriveSyncState({ ...none });
    assert.equal(v.state, 'saved');
    assert.equal(v.labelKey, 'syncSaved');
    assert.equal(v.pending, 0);
    assert.equal(v.retryable, false);
    assert.equal(v.detailKey, null);
});

test('queued work is waiting to sync, and says so when there is no connection', () => {
    const online = deriveSyncState({ ...none, queued: 2 });
    assert.equal(online.state, 'waiting');
    assert.equal(online.pending, 2);
    assert.equal(online.detailKey, null);
    assert.equal(online.retryable, false);

    const offline = deriveSyncState({ ...none, queued: 2, online: false });
    assert.equal(offline.state, 'waiting');
    assert.equal(offline.detailKey, 'syncOffline');
});

test('nothing owed after a send is synced', () => {
    const v = deriveSyncState({ ...none, lastSyncedAt: 1_766_000_000_000 });
    assert.equal(v.state, 'synced');
    assert.equal(v.labelKey, 'syncSynced');
});

test('a dropped send is failed and offers a retry', () => {
    const v = deriveSyncState({ ...none, failedOffline: 1 });
    assert.equal(v.state, 'failed');
    assert.equal(v.failed, 1);
    assert.equal(v.retryable, true);
    assert.equal(v.detailKey, 'syncRetryHint');

    const offline = deriveSyncState({ ...none, failedOffline: 1, online: false });
    assert.equal(offline.detailKey, 'syncOffline');
    assert.equal(offline.retryable, false);
});

test('a conflict is failed, is not a retry, and names which kind it is', () => {
    const rev = deriveSyncState({ ...none, conflictRev: 1 });
    assert.equal(rev.state, 'failed');
    assert.equal(rev.conflicts, 1);
    assert.equal(rev.retryable, false);
    assert.equal(rev.detailKey, 'syncConflictRev');

    const gone = deriveSyncState({ ...none, conflictDeleted: 1 });
    assert.equal(gone.detailKey, 'syncConflictDeleted');
    assert.equal(gone.retryable, false);

    /* A conflict outranks a dropped send in the one line the strip has room for. */
    const both = deriveSyncState({ ...none, conflictRev: 1, failedOffline: 1 });
    assert.equal(both.detailKey, 'syncConflictRev');
    assert.equal(both.retryable, true);
    assert.equal(both.pending, 2);
});

test('summarizeResults counts each outcome and nothing else', () => {
    const counts = summarizeResults([
        { opId: 'a', outcome: 'applied' },
        { opId: 'b', outcome: 'duplicate' },
        { opId: 'c', outcome: 'offline' },
        { opId: 'd', outcome: 'conflict_rev', rev: 3 },
        { opId: 'e', outcome: 'conflict_deleted' },
    ]);
    assert.deepEqual(counts, { applied: 1, duplicate: 1, failedOffline: 1, conflictRev: 1, conflictDeleted: 1 });
    assert.equal(touchedServer([{ opId: 'a', outcome: 'duplicate' }]), true);
    assert.equal(touchedServer([{ opId: 'a', outcome: 'offline' }]), false);
});

/* ---------------- the port contract, on the stand-in ---------------- */

test('the same op id sent twice is a duplicate and writes once (contract §1)', async () => {
    const port = new FakeSyncPort();
    const op = makeOp({ accountId: 'acct-amina', opId: 'op-1', recordId: 'row-1', kind: 'food.edit' });

    port.enqueue(op);
    const first = await port.flush('acct-amina');
    assert.deepEqual(first.map((r) => r.outcome), ['applied']);
    assert.equal(port.rowOf('acct-amina', 'row-1')?.rev, 1);

    port.enqueue(op);
    const second = await port.flush('acct-amina');
    assert.deepEqual(second.map((r) => r.outcome), ['duplicate']);
    assert.equal(port.rowOf('acct-amina', 'row-1')?.rev, 1);
    assert.equal((await port.pending('acct-amina')).length, 0);
});

test('a retry after a dropped connection keeps the op id and applies once', async () => {
    const port = new FakeSyncPort();
    const op = makeOp({ accountId: 'acct-amina', opId: 'op-retry', recordId: 'row-2', kind: 'set.log' });
    port.enqueue(op);

    port.failNext(1);
    const dropped = await port.flush('acct-amina');
    assert.deepEqual(dropped.map((r) => r.outcome), ['offline']);
    const stillOwed = await port.pending('acct-amina');
    assert.equal(stillOwed.length, 1);
    assert.equal(stillOwed[0].opId, op.opId, 'the queued operation keeps its op id');

    const retried = await port.flush('acct-amina');
    assert.deepEqual(retried.map((r) => r.outcome), ['applied']);
    assert.equal(retried[0].opId, op.opId);
    assert.equal(port.rowOf('acct-amina', 'row-2')?.rev, 1);
});

test('an edit on a stale revision is conflict_rev and stays owed (contract §3)', async () => {
    const port = new FakeSyncPort();
    port.enqueue(makeOp({ accountId: 'acct-amina', opId: 'op-first', recordId: 'row-3', kind: 'food.edit', baseRev: 0 }));
    await port.flush('acct-amina');

    /* The other device edits the same row while this one is offline. */
    port.bumpRev('acct-amina', 'row-3');
    port.enqueue(makeOp({ accountId: 'acct-amina', opId: 'op-stale', recordId: 'row-3', kind: 'food.edit', baseRev: 1 }));

    const out = await port.flush('acct-amina');
    assert.deepEqual(out.map((r) => r.outcome), ['conflict_rev']);
    assert.equal(out[0].rev, 2, 'the conflict reports the revision to re-apply on');
    assert.equal((await port.pending('acct-amina')).length, 1, 'a conflict is not dropped');
});

test('an edit against a delete is conflict_deleted and the delete wins (contract §3)', async () => {
    const port = new FakeSyncPort();
    port.tombstone('acct-amina', 'row-4');
    port.enqueue(makeOp({ accountId: 'acct-amina', opId: 'op-gone', recordId: 'row-4', kind: 'food.edit', baseRev: 1 }));

    const out = await port.flush('acct-amina');
    assert.deepEqual(out.map((r) => r.outcome), ['conflict_deleted']);
    assert.equal(port.rowOf('acct-amina', 'row-4')?.deleted, true);
    assert.equal((await port.pending('acct-amina')).length, 1);
});

test('switching accounts with work pending never sends it under the other account (contract §5)', async () => {
    const port = new FakeSyncPort();
    port.enqueue(makeOp({ accountId: 'acct-amina', opId: 'a-1', recordId: 'a-row' }));
    port.enqueue(makeOp({ accountId: 'acct-youssef', opId: 'b-1', recordId: 'b-row' }));

    assert.equal((await port.currentAccount())?.id, 'acct-amina');
    const sentForA = await port.flush('acct-amina');
    assert.deepEqual(sentForA.map((r) => r.opId), ['a-1'], 'only the current account was sent');
    assert.deepEqual((await port.pending('acct-youssef')).map((o) => o.opId), ['b-1']);

    /* Switching is allowed while b-1 is still owed, and moves nothing. */
    await port.switchAccount('acct-youssef');
    assert.equal((await port.currentAccount())?.id, 'acct-youssef');
    assert.deepEqual((await port.pending('acct-youssef')).map((o) => o.opId), ['b-1']);
    assert.equal((await port.pending('acct-amina')).length, 0);

    const sentForB = await port.flush('acct-youssef');
    assert.deepEqual(sentForB.map((r) => r.opId), ['b-1']);
    assert.equal(port.rowOf('acct-amina', 'a-row')?.rev, 1);
    assert.equal(port.rowOf('acct-youssef', 'b-row')?.rev, 1);
});

test('a paused client leaves work queued, which is the waiting state', async () => {
    const port = new FakeSyncPort({ paused: true });
    port.seedPending('acct-amina', 2);
    assert.deepEqual(await port.flush('acct-amina'), []);
    const owed = (await port.pending('acct-amina')).length;
    assert.equal(owed, 2);
    const view = deriveSyncState({ ...none, queued: owed });
    assert.equal(view.state, 'waiting');
    assert.equal(view.pending, 2);
});

/* ---------------- bilingual and RTL ---------------- */

const SYNC_KEYS = [
    'syncTitle', 'syncSaved', 'syncWaiting', 'syncSynced', 'syncFailed', 'syncBusy', 'syncOffline',
    'syncRetryHint', 'syncConflictRev', 'syncConflictDeleted', 'syncNow', 'syncAccount', 'syncAccounts',
    'syncCurrent', 'syncSwitch', 'syncSwitchTitle', 'syncSwitchPending', 'syncSwitchKeep',
    'syncSwitchAnyway', 'syncSwitchHint', 'syncLastSynced', 'syncNever', 'syncPending', 'syncTestPort',
    'retry', 'cancel',
];

test('every sync string exists in both languages', () => {
    for (const key of SYNC_KEYS) {
        for (const lang of ['en', 'ar'] as const) {
            const text = tr(lang, key);
            assert.notEqual(text, key, `${key} is missing ${lang}`);
            assert.ok(text.trim().length > 0, `${key} is empty in ${lang}`);
        }
    }
});

test('the pending count reads correctly in Arabic', () => {
    assert.equal(countPhrase('ar', 1, 'change'), 'تغيير واحد');
    assert.equal(countPhrase('ar', 2, 'change'), 'تغييران');
    assert.equal(countPhrase('ar', 3, 'change'), '3 تغييرات');
    assert.equal(countPhrase('ar', 11, 'change'), '11 تغيير');
    assert.equal(countPhrase('en', 1, 'change'), '1 change');
    assert.equal(countPhrase('en', 3, 'change'), '3 changes');
});

test('the stylesheet mirrors by direction: no physical left/right spacing', () => {
    const css = readFileSync(path.resolve(process.cwd(), 'src/style.css'), 'utf8');
    const physical = css.match(/(?:margin|padding|border)-(?:left|right)\s*:/g) ?? [];
    assert.deepEqual(physical, [], 'use margin-inline/padding-inline/border-inline instead');
    assert.equal(/\bfloat\s*:\s*(?:left|right)\b/.test(css), false, 'float has no direction-aware form');
});
