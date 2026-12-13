/* A pull that answers after another one has already moved the cursor writes
 * nothing (13 December 2026).
 *
 * The defect these pin: two passes can start from the same cursor - two tabs, or
 * a pass that was slow while another ran - and the slower one answers last. Its
 * page was read from an older watermark, so it carries the older copy of every
 * row it holds, and applying it put those older rows over the newer ones and
 * moved the cursor back. The tests fail on the previous build because the older
 * page is written: the meal keeps the amount it was edited away from, and the
 * cursor goes back to where it was before the newer page arrived.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { IDBFactory } from 'fake-indexeddb';

import { applyPull, getRow, openLocalDb, readCursor } from '../src/lib/sync/local';
import type { Row } from '../src/lib/sync/local';
import { createFakeIndexedDb } from './fake-idb';
import { createNutritionStore } from '../src/features/nutrition/storage/index';
import { openNutritionDb } from '../src/features/nutrition/storage/db';
import { applyFoodPull, readFoodCursor } from '../src/features/nutrition/storage/pull';
import { resolveQuantity } from '../src/features/nutrition/contracts/log';
import { REFERENCE_FOOD, snapshotOf } from '../src/features/nutrition/contracts/fixtures';

const OWNER = '11111111-1111-1111-1111-111111111111';
const DAY = '2026-12-11';

function foodRow(amount: number, rev: number): Record<string, unknown> {
    const quantity = { amount, unit: 'g' as const };
    return {
        id: 'e-1',
        user_id: OWNER,
        log_date: DAY,
        created_at: '2026-12-11T21:30:00.000Z',
        meal: 'dinner',
        food_id: REFERENCE_FOOD.foodId,
        food_revision: REFERENCE_FOOD.revision,
        quantity,
        resolved: resolveQuantity(REFERENCE_FOOD, quantity),
        snapshot: snapshotOf(REFERENCE_FOOD),
        deleted_at: null,
        rev,
    };
}

test('a food page older than the cursor already stored writes nothing', async () => {
    const fake = createFakeIndexedDb();
    const env = { indexedDB: fake.factory, keyRange: fake.keyRange };
    const db = await openNutritionDb(env);

    /* The pass that read further answers first: 150 g at revision 2, cursor 1200. */
    await applyFoodPull(db, [{ table: 'nutrition_entries', id: 'e-1', data: foodRow(150, 2) }], '1200', {
        today: DAY,
        waiting: new Set(),
    });
    /* The pass that read from the same cursor answers last, with the copy it read
       before the edit: 100 g at revision 1, watermark 900. */
    const late = await applyFoodPull(db, [{ table: 'nutrition_entries', id: 'e-1', data: foodRow(100, 1) }], '900', {
        today: DAY,
        waiting: new Set(),
    });

    assert.equal(late.entries, 0, 'an overtaken page reported rows it did not write');
    const store = createNutritionStore({ indexedDB: fake.factory, keyRange: fake.keyRange });
    const [entry] = await store.listByDate(DAY);
    assert.deepEqual(entry.quantity, { amount: 150, unit: 'g' }, 'the older page overwrote the newer meal');
    assert.equal(await readFoodCursor(db), '1200', 'the older page moved the cursor backwards');
});

test('a food page at or ahead of the stored cursor still applies', async () => {
    const fake = createFakeIndexedDb();
    const env = { indexedDB: fake.factory, keyRange: fake.keyRange };
    const db = await openNutritionDb(env);

    await applyFoodPull(db, [{ table: 'nutrition_entries', id: 'e-1', data: foodRow(100, 1) }], '900', {
        today: DAY,
        waiting: new Set(),
    });
    /* The same page again: the cursor is equal, not behind, and re-reading it is how
       the repair pull reaches a device that never finished a paged read. */
    const same = await applyFoodPull(db, [{ table: 'nutrition_entries', id: 'e-1', data: foodRow(100, 1) }], '900', {
        today: DAY,
        waiting: new Set(),
    });
    assert.equal(same.entries, 1, 'a page at the stored cursor was refused');

    const ahead = await applyFoodPull(db, [{ table: 'nutrition_entries', id: 'e-1', data: foodRow(150, 2) }], '1200', {
        today: DAY,
        waiting: new Set(),
    });
    assert.equal(ahead.entries, 1);
    const store = createNutritionStore({ indexedDB: fake.factory, keyRange: fake.keyRange });
    const [entry] = await store.listByDate(DAY);
    assert.deepEqual(entry.quantity, { amount: 150, unit: 'g' });
    assert.equal(await readFoodCursor(db), '1200');
});

test('a workout page older than the cursor already stored writes nothing', async () => {
    const db = await openLocalDb(new IDBFactory(), 'test', 'acct-a');
    const session = (name: string): Row => ({ table: 'workout_sessions', id: 's-1', data: { id: 's-1', name } });

    await applyPull(db, [session('renamed on the other device')], '1200');
    await applyPull(db, [session('the name before that')], '900');

    assert.equal((await getRow(db, 'workout_sessions', 's-1'))?.data.name, 'renamed on the other device', 'the older page overwrote the newer session');
    assert.equal(await readCursor(db), '1200', 'the older page moved the cursor backwards');
});
