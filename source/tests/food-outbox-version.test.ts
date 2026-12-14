/* An edit made while a meal is uploading is its own operation, and the answer to
 * the older version does not take it with it (13 December 2026).
 *
 * The defect these pin: an operation in the air was still "waiting" as far as the
 * write path could tell, so an edit collapsed into it - same op id, new payload -
 * and the answer to the version that had already gone out deleted the operation by
 * that id. The newer edit left the queue with nothing sent, and the server kept the
 * older amounts. The tests fail on the previous build because the queue is empty
 * after the edit and the edit never reaches the server.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { createFakeIndexedDb } from './fake-idb';
import { createNutritionStore } from '../src/features/nutrition/storage/index';
import type { NutritionStore } from '../src/features/nutrition/storage/index';
import { FoodSync } from '../src/lib/sync/food';
import type { SyncConfig } from '../src/lib/sync/app';
import {
    applyOutboxChange, CLAIM_TTL_MS, entryOp, planEntryChange, readOps, settleOp,
} from '../src/features/nutrition/storage/outbox';
import type { FoodOp } from '../src/features/nutrition/storage/outbox';
import {
    META_STORE, OUTBOX_STORE, REVISIONS_STORE, openNutritionDb, requestResult, runTransaction,
} from '../src/features/nutrition/storage/db';
import { resolveQuantity } from '../src/features/nutrition/contracts/log';
import type { FoodLogEntry, Quantity } from '../src/features/nutrition/contracts/log';
import { REFERENCE_FOOD, snapshotOf } from '../src/features/nutrition/contracts/fixtures';

const OWNER = '11111111-1111-1111-1111-111111111111';
const DAY = '2026-12-11';
const NOW = 1_800_000_000_000;

function configFor(): SyncConfig {
    return { url: 'http://sync.test', anonKey: 'anon', token: OWNER, userId: OWNER, env: 'test' };
}

function entryOf(id: string, amount: number): FoodLogEntry {
    const quantity: Quantity = { amount, unit: 'g' };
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
    const store: NutritionStore = createNutritionStore({
        indexedDB: fake.factory,
        keyRange: fake.keyRange,
        now: () => new Date(NOW),
        makeId: () => `id-${(counter += 1)}`,
        sync: { owner: () => OWNER },
    });
    return { fake, store };
}

/** A server whose first write is held open until the test says so. */
function heldServer() {
    const calls: { fn: string; body: Record<string, unknown> }[] = [];
    let started!: () => void;
    const startedOnce = new Promise<void>((resolve) => { started = resolve; });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const fetchImpl = (async (input: unknown, init?: { body?: string }) => {
        const url = new URL(String(input));
        const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
        if (url.pathname.startsWith('/rest/v1/rpc/')) {
            const fn = url.pathname.split('/').pop() as string;
            calls.push({ fn, body: JSON.parse(String(init?.body || '{}')) as Record<string, unknown> });
            if (fn === 'pull_watermark') return json(1200);
            started();
            await gate;
            return json('applied');
        }
        return json([]);
    }) as unknown as typeof fetch;
    return { fetchImpl, calls, startedOnce, release };
}

test('an edit made while the meal is uploading is its own operation, not a rewrite of the one in the air', async () => {
    const { fake, store } = makeStore();
    await store.addEntry(entryOf('e-1', 100));

    const server = heldServer();
    const food = new FoodSync(configFor(), { indexedDB: fake.factory, keyRange: fake.keyRange }, server.fetchImpl);
    const pass = food.drain();
    await server.startedOnce;

    /* The person changes the amount while the first version is on its way. */
    await store.updateEntry(entryOf('e-1', 150));
    server.release();
    await pass;

    const ops = await store.pendingOps();
    assert.equal(ops.length, 1, 'the edit made during the upload left the queue with the answer to the older version');
    assert.equal(ops[0].kind, 'update', 'the edit did not become an update on top of the insert that landed');
    assert.equal(ops[0].base_rev, 1, 'the edit is based on a revision the server is not at');
    assert.deepEqual(ops[0].payload.quantity, { amount: 150, unit: 'g' }, 'the edit kept the amount that was sent, not the one on screen');

    /* And it does go up, on the revision the insert landed at. */
    await food.drain();
    const pushed = server.calls.filter((call) => call.fn === 'apply_food_op');
    assert.equal(pushed.length, 2, 'the newer edit never reached the server');
    assert.equal(pushed[1].body.p_kind, 'update');
    assert.deepEqual((pushed[1].body.p_entry as Record<string, unknown>).quantity, { amount: 150, unit: 'g' });
    assert.equal((pushed[1].body.p_entry as Record<string, unknown>).baseRev, 1);
    assert.deepEqual(await store.pendingOps(), []);
});

test('a goal typed while the previous one is uploading is its own operation', async () => {
    const { fake, store } = makeStore();
    await store.setTarget(2400, DAY);

    const server = heldServer();
    const food = new FoodSync(configFor(), { indexedDB: fake.factory, keyRange: fake.keyRange }, server.fetchImpl);
    const pass = food.drain();
    await server.startedOnce;

    await store.setTarget(2000, DAY);
    server.release();
    await pass;

    const ops = await store.pendingOps();
    assert.equal(ops.length, 1, 'the newer goal left the queue with the answer to the older one');
    assert.equal(ops[0].table, 'nutrition_targets');
    assert.equal(ops[0].kind, 'update');
    assert.equal(ops[0].base_rev, 1);
    assert.equal(ops[0].payload.kcal, 2000, 'the goal that stays queued is not the one the person typed last');

    await food.drain();
    const pushed = server.calls.filter((call) => call.fn === 'apply_target_op');
    assert.equal(pushed.length, 2);
    assert.equal((pushed[1].body.p_target as Record<string, unknown>).kcal, 2000);
});

test('the answer to an older version keeps the newer one, rebased on the revision it landed at', async () => {
    const fake = createFakeIndexedDb();
    const env = { indexedDB: fake.factory, keyRange: fake.keyRange };
    const db = await openNutritionDb(env);
    const stamp = { owner: OWNER, now: () => NOW, makeId: () => 'op-1' };

    await runTransaction(db, [OUTBOX_STORE, META_STORE, REVISIONS_STORE], 'readwrite', async (tx) => {
        await applyOutboxChange(tx, await planEntryChange(tx, entryOf('e-1', 100), 'insert', stamp));
    });
    const [sent] = await readOps(db);
    assert.equal(sent.version, 1);

    /* The pass that claimed it died, so the claim has aged out and the next edit
       rewrites the operation in place - the only way a newer version can share the
       op id of one that was already sent. */
    await runTransaction(db, [OUTBOX_STORE], 'readwrite', (tx) => {
        tx.objectStore(OUTBOX_STORE).put({ ...sent, sending: Date.now() - CLAIM_TTL_MS - 1 } as FoodOp);
    });
    await runTransaction(db, [OUTBOX_STORE, META_STORE, REVISIONS_STORE], 'readwrite', async (tx) => {
        await applyOutboxChange(tx, await planEntryChange(tx, entryOf('e-1', 150), 'update', stamp));
    });
    const [rewritten] = await readOps(db);
    assert.equal(rewritten.op_id, sent.op_id);
    assert.equal(rewritten.version, 2);

    /* The answer for version 1 arrives. */
    await settleOp(db, sent, 'applied');

    const left = await readOps(db);
    assert.equal(left.length, 1, 'the answer to the older version dropped the newer one');
    assert.equal(left[0].version, 2);
    assert.equal(left[0].base_rev, 1, 'the newer version was not rebased on the revision the server answered for');
    assert.equal(left[0].payload.baseRev, 1, 'the payload still carries the base revision the server has moved past');
    assert.deepEqual(left[0].payload.quantity, { amount: 150, unit: 'g' });
    const rev = (await runTransaction(db, [REVISIONS_STORE], 'readonly', (tx) =>
        requestResult(tx.objectStore(REVISIONS_STORE).get('e-1')))) as { rev: number };
    assert.equal(rev.rev, 1, 'the revision the sent version landed at was not recorded');
});

test('the answer to the version that was sent drops it and leaves nothing behind', async () => {
    const fake = createFakeIndexedDb();
    const env = { indexedDB: fake.factory, keyRange: fake.keyRange };
    const db = await openNutritionDb(env);
    const stamp = { owner: OWNER, now: () => NOW, makeId: () => 'op-1' };

    await runTransaction(db, [OUTBOX_STORE, META_STORE, REVISIONS_STORE], 'readwrite', async (tx) => {
        await applyOutboxChange(tx, await planEntryChange(tx, entryOf('e-1', 100), 'insert', stamp));
    });
    const [sent] = await readOps(db);
    await settleOp(db, sent, 'applied');
    assert.deepEqual(await readOps(db), []);
});
