/* The outbox records the revision the server saved for an operation, not the one
 * the device worked out for itself (13 December 2026, from the SQL lane).
 *
 * The defect these pin: a delete carries no revision of its own - the server
 * tombstones whatever is there - so `base + 1` is a guess. "Erase the log" sends
 * every delete from base 0 and clears the revisions, so a row at revision 5 is
 * tombstoned at 6 while the device records 1. The undo of that delete is an insert
 * that must be at least as new as the tombstone, so it is refused, settled as done,
 * and the meal stays deleted on every device: the undo appears not to work.
 *
 * The server now records the revision each operation left the row at and hands it
 * back for the op id (`op_revision(op_id)`). The tests fail on the previous build
 * because the device records 1 where the server saved 6, and the undo goes up
 * carrying 1.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { createFakeIndexedDb } from './fake-idb';
import { createNutritionStore } from '../src/features/nutrition/storage/index';
import type { NutritionStore } from '../src/features/nutrition/storage/index';
import { FoodSync } from '../src/lib/sync/food';
import type { SyncConfig } from '../src/lib/sync/app';
import { postgrestTransport } from '../src/lib/sync/postgrest';
import { openNutritionDb } from '../src/features/nutrition/storage/db';
import { entryRev } from '../src/features/nutrition/storage/outbox';
import { runTransaction, REVISIONS_STORE } from '../src/features/nutrition/storage/db';
import { resolveQuantity } from '../src/features/nutrition/contracts/log';
import type { FoodLogEntry } from '../src/features/nutrition/contracts/log';
import { REFERENCE_FOOD, snapshotOf } from '../src/features/nutrition/contracts/fixtures';

const OWNER = '11111111-1111-1111-1111-111111111111';
const DAY = '2026-12-11';
const NOW = new Date('2026-12-11T21:30:00.000Z');

function entryOf(id: string): FoodLogEntry {
    const quantity = { amount: 150, unit: 'g' as const };
    return {
        id,
        date: DAY,
        createdAt: '2026-12-11T21:30:00.000Z',
        meal: 'dinner',
        foodId: REFERENCE_FOOD.foodId,
        foodRevision: REFERENCE_FOOD.revision,
        quantity,
        resolved: resolveQuantity(REFERENCE_FOOD, quantity),
        snapshot: snapshotOf(REFERENCE_FOOD),
    };
}

let counter = 0;
function makeStore() {
    const fake = createFakeIndexedDb();
    const env = { indexedDB: fake.factory, keyRange: fake.keyRange };
    const store: NutritionStore = createNutritionStore({
        indexedDB: fake.factory,
        keyRange: fake.keyRange,
        now: () => NOW,
        makeId: () => `id-${(counter += 1)}`,
        sync: { owner: () => OWNER },
    });
    return { fake, env, store };
}

function configFor(): SyncConfig {
    return { url: 'http://sync.test', anonKey: 'anon', token: OWNER, userId: OWNER, env: 'test' };
}

/**
 * A server that takes every operation and answers `op_revision` from a script, the
 * way the migration does: the revision the operation left the row at.
 */
function server(revisions: (number | null)[]) {
    const asked: string[] = [];
    const fetchImpl = (async (input: unknown, init?: { body?: string }) => {
        const url = new URL(String(input));
        const json = (body: unknown) =>
            new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
        if (url.pathname.startsWith('/rest/v1/rpc/')) {
            const fn = url.pathname.split('/').pop() as string;
            if (fn === 'pull_watermark') return json(1200);
            if (fn === 'op_revision') {
                const body = JSON.parse(String(init?.body || '{}')) as { p_op?: string };
                asked.push(String(body.p_op));
                return json(revisions.shift() ?? null);
            }
            return json('applied');
        }
        return json([]);
    }) as unknown as typeof fetch;
    return { fetchImpl, asked };
}
test('a delete records the revision the server saved, and the undo carries it', async () => {
    const { fake, env, store } = makeStore();
    await store.addEntry(entryOf('e-1'));

    /* The insert lands at 1, as the server says. */
    const first = server([1]);
    const food = new FoodSync(configFor(), env, first.fetchImpl);
    await food.syncNow();
    const db = await openNutritionDb(env);
    assert.equal(await runTransaction(db, [REVISIONS_STORE], 'readonly', (tx) => entryRev(tx, 'e-1')), 1);

    /* "Erase the log": every delete goes up from base 0 and the device's own
       revisions are cleared, so the delete's base says nothing about the row. The
       server tombstones it at 6 and says so. */
    await store.clearNutrition();
    const erase = server([6]);
    const erasing = new FoodSync(configFor(), env, erase.fetchImpl);
    await erasing.syncNow();
    assert.ok(erase.asked.length >= 1, 'the revision of the delete was never asked for');
    assert.equal(
        await runTransaction(db, [REVISIONS_STORE], 'readonly', (tx) => entryRev(tx, 'e-1')),
        6,
        'the device recorded a revision the tombstone is not at',
    );

    /* The undo is an insert, and it has to be at least as new as the tombstone. */
    await store.addEntry(entryOf('e-1'));
    const [undo] = await store.pendingOps();
    assert.equal(undo.kind, 'insert');
    assert.equal(undo.base_rev, 6, 'the undo was sent at a revision the server will refuse');
    assert.equal(undo.payload.baseRev, 6);
});

test('an answer with no revision falls back to the device\'s own arithmetic', async () => {
    const { env, store } = makeStore();
    await store.addEntry(entryOf('e-1'));

    const api = server([null]);
    const food = new FoodSync(configFor(), env, api.fetchImpl);
    await food.syncNow();

    const db = await openNutritionDb(env);
    assert.equal(
        await runTransaction(db, [REVISIONS_STORE], 'readonly', (tx) => entryRev(tx, 'e-1')),
        1,
        'a server that reports nothing left the row without a revision',
    );
});

test('the revision is asked for by op id, and only for an operation that was applied', async () => {
    const { env, store } = makeStore();
    await store.addEntry(entryOf('e-1'));
    const [queued] = await store.pendingOps();
    const api = server([1]);
    const food = new FoodSync(configFor(), env, api.fetchImpl);
    await food.syncNow();

    assert.deepEqual(api.asked, [queued.op_id], 'the lookup did not carry the op id the device holds');
});

test('the transport asks the server for the revision of one op id', async () => {
    const calls: { path: string; body: unknown }[] = [];
    const fetchImpl = (async (input: unknown, init?: { body?: string }) => {
        const url = new URL(String(input));
        calls.push({ path: url.pathname, body: JSON.parse(String(init?.body || '{}')) });
        return new Response(JSON.stringify(7), { status: 200, headers: { 'content-type': 'application/json' } });
    }) as unknown as typeof fetch;
    const transport = postgrestTransport({ url: 'http://sync.test', anonKey: 'anon', accessToken: 'token', fetchImpl });

    assert.equal(await transport.revision?.('op-1'), 7);
    assert.equal(calls[0].path, '/rest/v1/rpc/op_revision');
    assert.deepEqual(calls[0].body, { p_op: 'op-1' });

    const empty = postgrestTransport({
        url: 'http://sync.test',
        anonKey: 'anon',
        accessToken: 'token',
        fetchImpl: (async () => new Response('null', { status: 200, headers: { 'content-type': 'application/json' } })) as unknown as typeof fetch,
    });
    assert.equal(await empty.revision?.('op-1'), null, 'a null answer is not a revision');
});
