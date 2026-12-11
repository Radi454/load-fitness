/* The food log on its way to the account (11 December 2026).
 *
 * These run the real storage code against an in-memory IndexedDB, and the real
 * sync client against a fetch that answers like PostgREST, so what they pin is
 * the behaviour the person asked for, not a description of it:
 *
 *   1. a meal logged from the screen is written together with the operation that
 *      uploads it: one transaction, so neither can exist without the other;
 *   2. the operation carries the meal's own day and amount, and its id is stable
 *      across retries, so a lost answer is a duplicate and not a second meal;
 *   3. an offline edit stays one operation, and an edit that follows a landed
 *      insert sends the revision the row is now at;
 *   4. a delete travels the same path, and undoing it puts the same entry back;
 *   5. a pull adds the other device's meal once, keeps its day and its amount,
 *      removes what the account deleted, and never overwrites a change this
 *      device still has waiting;
 *   6. an operation made under one account is never sent under another, and a
 *      write made under no account queues nothing to send;
 *   7. the goal travels dated to the local day, including clearing it.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { createFakeIndexedDb } from './fake-idb';
import type { FakeFailureContext, FakeIndexedDb } from './fake-idb';
import { createNutritionStore } from '../src/features/nutrition/storage/index';
import type { NutritionStore } from '../src/features/nutrition/storage/index';
import { FoodSync } from '../src/lib/sync/food';
import type { SyncConfig } from '../src/lib/sync/app';
import { localDateKey, resolveQuantity } from '../src/features/nutrition/contracts/log';
import type { FoodLogEntry, Quantity } from '../src/features/nutrition/contracts/log';
import { REFERENCE_FOOD, snapshotOf } from '../src/features/nutrition/contracts/fixtures';

const OWNER = '11111111-1111-1111-1111-111111111111';
const OTHER = '22222222-2222-2222-2222-222222222222';
const DAY = '2026-12-11';
const NOW = new Date('2026-12-11T21:30:00.000Z');

function configFor(userId = OWNER): SyncConfig {
    return { url: 'http://sync.test', anonKey: 'anon', token: userId, userId, env: 'test' };
}

function entryOf(id: string, quantity: Quantity = { amount: 150, unit: 'g' }, day = DAY): FoodLogEntry {
    return {
        id,
        date: day,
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
function makeStore(failWhen?: (context: FakeFailureContext) => boolean, sync = true) {
    const fake: FakeIndexedDb = createFakeIndexedDb(failWhen ? { failWhen } : {});
    const store: NutritionStore = createNutritionStore({
        indexedDB: fake.factory,
        keyRange: fake.keyRange,
        now: () => NOW,
        makeId: () => `id-${(counter += 1)}`,
        ...(sync ? { sync: { owner: () => OWNER } } : {}),
    });
    return { fake, store };
}

/** A fetch that answers the way PostgREST does, and records what was sent. */
function fakeServer(rows: Record<string, Record<string, unknown>[]> = {}) {
    const calls: { fn: string; body: Record<string, unknown> }[] = [];
    const fetchImpl = (async (input: unknown, init?: { body?: string }) => {
        const url = new URL(String(input));
        const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
        if (url.pathname.startsWith('/rest/v1/rpc/')) {
            const fn = url.pathname.split('/').pop() as string;
            const body = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
            calls.push({ fn, body });
            if (fn === 'pull_watermark') return json(1000);
            return json('applied');
        }
        return json(rows[url.pathname.split('/').pop() as string] ?? []);
    }) as unknown as typeof fetch;
    return { fetchImpl, calls, rows };
}

/** One `nutrition_entries` row as the server returns it. */
function serverEntry(entry: FoodLogEntry, extra: Record<string, unknown> = {}) {
    return {
        id: entry.id,
        user_id: OWNER,
        log_date: entry.date,
        created_at: entry.createdAt,
        meal: entry.meal,
        food_id: entry.foodId,
        food_revision: entry.foodRevision,
        quantity: entry.quantity,
        resolved: entry.resolved,
        snapshot: entry.snapshot,
        deleted_at: null,
        rev: 1,
        ...extra,
    };
}

test('a logged meal and its operation are written together, or neither is', async () => {
    const entry = entryOf('e-atomic');
    const { store } = makeStore((c) => c.store === 'outbox' && c.op === 'put');

    await assert.rejects(() => store.addEntry(entry), 'the write should fail');
    assert.deepEqual(await store.listByDate(DAY), [], 'the meal must not survive a failed operation');
    assert.deepEqual(await store.pendingOps(), [], 'and no operation may survive it either');
});

test('the operation carries the meal, its local day and its amount, under the signed-in account', async () => {
    const { store } = makeStore();
    await store.addEntry(entryOf('e-one'));

    const ops = await store.pendingOps();
    assert.equal(ops.length, 1);
    const [op] = ops;
    assert.equal(op.table, 'nutrition_entries');
    assert.equal(op.kind, 'insert');
    assert.equal(op.row_id, 'e-one');
    assert.equal(op.owner, OWNER);
    assert.equal(op.payload.date, DAY, 'the day the person logged it on');
    assert.deepEqual(op.payload.resolved, { amount: 150, unit: 'g' }, 'the amount the arithmetic used');
    assert.equal(op.payload.meal, 'dinner');
    assert.equal(op.base_rev, 0);
});

test('a device that is not signed in writes the meal alone', async () => {
    const { store } = makeStore(undefined, false);
    await store.addEntry(entryOf('e-local'));
    assert.deepEqual(await store.pendingOps(), []);
    assert.equal((await store.listByDate(DAY)).length, 1);
});

test('editing a meal that has not gone up yet keeps one operation', async () => {
    const { store } = makeStore();
    await store.addEntry(entryOf('e-edit'));
    await store.updateEntry(entryOf('e-edit', { amount: 200, unit: 'g' }));

    const ops = await store.pendingOps();
    assert.equal(ops.length, 1, 'one operation, not two');
    assert.equal(ops[0].kind, 'insert');
    assert.deepEqual(ops[0].payload.resolved, { amount: 200, unit: 'g' }, 'the newest amount');
    assert.deepEqual((await store.listByDate(DAY))[0].resolved, { amount: 200, unit: 'g' });
});

test('a delete travels the same path, and undoing it puts the same meal back', async () => {
    const { store } = makeStore();
    const entry = entryOf('e-del');
    await store.addEntry(entry);
    await store.deleteEntry('e-del');

    let ops = await store.pendingOps();
    assert.equal(ops.length, 1);
    assert.equal(ops[0].kind, 'delete', 'the insert it supersedes is dropped, not queued behind');
    assert.deepEqual(await store.listByDate(DAY), []);

    /* Undo: the same entry id, and the insert that revives it. */
    await store.addEntry(entry);
    ops = await store.pendingOps();
    assert.equal(ops.length, 1);
    assert.equal(ops[0].kind, 'insert');
    assert.equal(ops[0].row_id, 'e-del', 'the same record, not a copy');
});

test('after a delete lands, the device still knows the revision and the undo carries it', async () => {
    const { fake, store } = makeStore();
    const entry = entryOf('e-undo');
    await store.addEntry(entry);
    const server = fakeServer();
    const food = new FoodSync(configFor(), { indexedDB: fake.factory, keyRange: fake.keyRange }, server.fetchImpl);

    await food.syncNow();                 /* the insert lands at revision 1 */
    await store.deleteEntry('e-undo');
    await food.syncNow();                 /* the delete lands: its tombstone is at revision 2 */

    /* Undo: the same record comes back, and it has to say which revision it is
       reviving, or the server cannot tell it from an insert made before the delete. */
    await store.addEntry(entry);
    const [op] = await store.pendingOps();
    assert.equal(op.kind, 'insert');
    assert.equal(op.row_id, 'e-undo');
    assert.equal(op.base_rev, 2, 'the tombstone revision the device kept after the delete');
    assert.equal(op.payload.baseRev, 2, 'and it travels in the payload the server reads');
});

test('a send that never reached the server keeps the operation and its id, so a retry is a duplicate', async () => {
    const { fake, store } = makeStore();
    await store.addEntry(entryOf('e-offline'));
    const [queued] = await store.pendingOps();

    /* No network: the client reports it could not reach the server. */
    const offline = new FoodSync(configFor(), { indexedDB: fake.factory, keyRange: fake.keyRange }, (async () => {
        throw new TypeError('Failed to fetch');
    }) as unknown as typeof fetch);
    const first = await offline.syncNow();
    assert.equal(first.skipped, 'unreachable');
    assert.equal(first.pending, 1, 'the operation is still waiting');
    assert.equal((await store.pendingOps())[0].op_id, queued.op_id, 'and it is the same operation');

    /* The connection is back: it goes up once, under the id it was written with. */
    const server = fakeServer();
    const online = new FoodSync(configFor(), { indexedDB: fake.factory, keyRange: fake.keyRange }, server.fetchImpl);
    const second = await online.syncNow();
    assert.equal(second.pushed, 1);
    assert.equal(second.pending, 0);
    const pushes = server.calls.filter((call) => call.fn === 'apply_food_op');
    assert.equal(pushes.length, 1);
    assert.equal(pushes[0].body.p_op, queued.op_id, 'the same op id: a retry cannot be a second meal');
    assert.equal(pushes[0].body.p_kind, 'insert');
});

test('an edit after the insert landed sends the revision the row is now at', async () => {
    const { fake, store } = makeStore();
    await store.addEntry(entryOf('e-rev'));
    const server = fakeServer();
    const food = new FoodSync(configFor(), { indexedDB: fake.factory, keyRange: fake.keyRange }, server.fetchImpl);

    await food.syncNow();
    await store.updateEntry(entryOf('e-rev', { amount: 250, unit: 'g' }));
    const [op] = await store.pendingOps();
    assert.equal(op.kind, 'update');
    assert.equal(op.base_rev, 1, 'the revision a fresh insert lands at');
    assert.deepEqual(op.payload.resolved, { amount: 250, unit: 'g' });
});

test('a meal from another device arrives once, with the same day and the same amount', async () => {
    const { fake, store } = makeStore();
    const theirs = entryOf('e-theirs', { amount: 175, unit: 'g' });
    const server = fakeServer({ nutrition_entries: [serverEntry(theirs)] });
    const food = new FoodSync(configFor(), { indexedDB: fake.factory, keyRange: fake.keyRange }, server.fetchImpl);

    const first = await food.syncNow();
    assert.equal(first.entries, 1);
    const day = await store.listByDate(DAY);
    assert.equal(day.length, 1);
    assert.equal(day[0].id, 'e-theirs');
    assert.equal(day[0].date, DAY, 'the same day');
    assert.deepEqual(day[0].resolved, { amount: 175, unit: 'g' }, 'the same amount');

    /* The same page again is still one meal, and the cursor did not go back. */
    const second = await food.pull();
    assert.equal(second.entries, 1);
    assert.equal((await store.listByDate(DAY)).length, 1, 'one meal, not two');
});

test('a meal deleted on another device leaves this one', async () => {
    const { fake, store } = makeStore();
    const theirs = entryOf('e-gone');
    const server = fakeServer({ nutrition_entries: [serverEntry(theirs)] });
    const food = new FoodSync(configFor(), { indexedDB: fake.factory, keyRange: fake.keyRange }, server.fetchImpl);
    await food.syncNow();
    assert.equal((await store.listByDate(DAY)).length, 1);

    server.rows.nutrition_entries = [serverEntry(theirs, { deleted_at: '2026-12-11T22:00:00.000Z', rev: 2 })];
    const after = await food.pull();
    assert.equal(after.removed, 1);
    assert.deepEqual(await store.listByDate(DAY), []);
});

test('a pull does not overwrite a change this device still has waiting', async () => {
    const { fake, store } = makeStore();
    await store.addEntry(entryOf('e-mine', { amount: 120, unit: 'g' }));
    const server = fakeServer({ nutrition_entries: [serverEntry(entryOf('e-mine', { amount: 300, unit: 'g' }))] });
    const food = new FoodSync(configFor(), { indexedDB: fake.factory, keyRange: fake.keyRange }, server.fetchImpl);

    await food.pull();
    const [local] = await store.listByDate(DAY);
    assert.deepEqual(local.resolved, { amount: 120, unit: 'g' }, 'the local edit is the newer word');
    assert.equal((await store.pendingOps()).length, 1, 'and it is still on its way up');
});

test('a row whose day is not a calendar day is refused, not moved to another day', async () => {
    const { fake, store } = makeStore();
    const theirs = entryOf('e-odd');
    const server = fakeServer({ nutrition_entries: [serverEntry(theirs, { log_date: '2026-12-10T22:00:00.000Z' })] });
    const food = new FoodSync(configFor(), { indexedDB: fake.factory, keyRange: fake.keyRange }, server.fetchImpl);

    const out = await food.syncNow();
    assert.equal(out.entries, 0);
    assert.equal(out.refused.length, 1);
    assert.deepEqual(await store.listByDate('2026-12-10'), [], 'nothing landed on the day before either');
    assert.deepEqual(await store.listByDate(DAY), []);
});

test('one account never sends another account\'s meal', async () => {
    const { fake, store } = makeStore();
    await store.addEntry(entryOf('e-owner'));

    const server = fakeServer();
    const other = new FoodSync(configFor(OTHER), { indexedDB: fake.factory, keyRange: fake.keyRange }, server.fetchImpl);
    const out = await other.syncNow();

    assert.equal(out.pushed, 0, 'nothing of the other account went out');
    assert.equal(server.calls.filter((call) => call.fn === 'apply_food_op').length, 0);
    const [still] = await store.pendingOps();
    assert.equal(still.owner, OWNER, 'and the operation still belongs to the account that made it');
});

test('a meal logged before anyone signed in is local only, and never goes up as the account that signs in', async () => {
    /* A device with no session writes the meal alone: the stamp is null, so no
       operation is queued at all. That is what this file and the bridge both say a
       signed-out write is, and it is why such a record cannot be adopted by whichever
       account signs in first. */
    const fake: FakeIndexedDb = createFakeIndexedDb({});
    const signedOut = createNutritionStore({
        indexedDB: fake.factory,
        keyRange: fake.keyRange,
        now: () => NOW,
        makeId: () => `id-${(counter += 1)}`,
        sync: { owner: () => null },
    });
    await signedOut.addEntry(entryOf('e-unowned'));
    assert.deepEqual(await signedOut.pendingOps(), [], 'a signed-out write queues no operation');

    /* Signed in for the first time: only the write made now is queued, and it is the
       only thing that can go up. */
    const signedIn = createNutritionStore({
        indexedDB: fake.factory,
        keyRange: fake.keyRange,
        now: () => NOW,
        makeId: () => `id-${(counter += 1)}`,
        sync: { owner: () => OWNER },
    });
    await signedIn.addEntry(entryOf('e-owned'));
    const ops = await signedIn.pendingOps();
    assert.deepEqual(ops.map((op) => op.owner), [OWNER], 'only the write made while signed in queued one');

    const server = fakeServer();
    const food = new FoodSync(configFor(), { indexedDB: fake.factory, keyRange: fake.keyRange }, server.fetchImpl);
    const out = await food.drain();
    assert.equal(out.pushed, 1, 'only the write made while signed in went out');
    assert.equal(server.calls.filter((call) => call.fn === 'apply_food_op').length, 1);
});

test('a goal change is dated to the person\'s own local day, and clearing it travels too', async () => {
    const { store } = makeStore();
    await store.setTarget(2000, DAY);

    let ops = await store.pendingOps();
    assert.equal(ops.length, 1);
    assert.equal(ops[0].table, 'nutrition_targets');
    assert.equal(ops[0].kind, 'insert');
    assert.equal(ops[0].payload.date, DAY, 'the local day the goal is for');
    assert.equal(ops[0].payload.kcal, 2000);
    assert.equal((await store.getSettings()).targetKcal, 2000);

    /* Changing it again the same day is one operation, not two. */
    await store.setTarget(2200, DAY);
    ops = await store.pendingOps();
    assert.equal(ops.length, 1);
    assert.equal(ops[0].payload.kcal, 2200);

    /* Clearing it is an intentional change too: a delete for that day. */
    await store.setTarget(null, DAY);
    ops = await store.pendingOps();
    assert.equal(ops.length, 1);
    assert.equal(ops[0].kind, 'delete');
    assert.equal(ops[0].payload.kcal, null);
    assert.equal((await store.getSettings()).targetKcal, null);
});

test('the goal another device set becomes the goal on this one', async () => {
    const { fake, store } = makeStore();
    const server = fakeServer({
        nutrition_targets: [{ user_id: OWNER, effective_date: '2026-12-01', kcal: 2400, protein: null, carb: null, fat: null, rev: 1, sync_xid: 5 }],
    });
    const food = new FoodSync(configFor(), { indexedDB: fake.factory, keyRange: fake.keyRange }, server.fetchImpl);
    const out = await food.syncNow();

    assert.equal(out.targetChanged, true);
    assert.equal((await store.getSettings()).targetKcal, 2400);

    /* Cleared from today on: the goal on screen goes away. */
    const today = localDateKey(new Date());
    server.rows.nutrition_targets = [
        { user_id: OWNER, effective_date: '2026-12-01', kcal: 2400, protein: null, carb: null, fat: null, rev: 1, sync_xid: 5 },
        { user_id: OWNER, effective_date: today, kcal: null, protein: null, carb: null, fat: null, rev: 2, sync_xid: 6 },
    ];
    await food.pull();
    assert.equal((await store.getSettings()).targetKcal, null, 'cleared from that day on');
});

test('erasing the log is an erase the account learns about', async () => {
    const { store } = makeStore();
    await store.addEntry(entryOf('e-erase'));
    await store.setTarget(2000, DAY);
    await store.clearNutrition();

    assert.deepEqual(await store.listByDate(DAY), []);
    const ops = await store.pendingOps();
    const kinds = ops.map((op) => `${op.table}:${op.kind}`).sort();
    assert.deepEqual(kinds, ['nutrition_entries:delete', 'nutrition_targets:delete'], 'the erase travels as deletes');
});
