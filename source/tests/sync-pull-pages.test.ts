/* A pull reads every page below its watermark, and a device that pulled before
 * pages existed reads again from zero once (13 December 2026).
 *
 * The defect these pin: the pull asked each table once and took whatever came
 * back. A server answers at most its own `max-rows`, so every row past that cap
 * was never asked for - and the cursor moved to the watermark anyway. Those rows
 * were not late, they were gone, and nothing on the device could tell. The first
 * test fails on that build because the fifth row never arrives; the second fails
 * because a device with a cursor starts from it and never sees the rows it
 * skipped.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { postgrestTransport } from '../src/lib/sync/postgrest';
import { FoodSync } from '../src/lib/sync/food';
import type { SyncConfig } from '../src/lib/sync/app';
import { createFakeIndexedDb } from './fake-idb';
import { createNutritionStore } from '../src/features/nutrition/storage/index';
import { FOOD_CURSOR_KEY, META_STORE, openNutritionDb, runTransaction } from '../src/features/nutrition/storage/db';
import { localDateKey, resolveQuantity } from '../src/features/nutrition/contracts/log';
import type { FoodLogEntry } from '../src/features/nutrition/contracts/log';
import { REFERENCE_FOOD, snapshotOf } from '../src/features/nutrition/contracts/fixtures';

const OWNER = '11111111-1111-1111-1111-111111111111';
const DAY = '2026-12-11';

function configFor(): SyncConfig {
    return { url: 'http://sync.test', anonKey: 'anon', token: OWNER, userId: OWNER, env: 'test' };
}

/** One `nutrition_entries` row as the server returns it. */
function serverEntry(id: string, xid: number): Record<string, unknown> {
    const entry: FoodLogEntry = {
        id,
        date: DAY,
        createdAt: '2026-12-11T21:30:00.000Z',
        meal: 'dinner',
        foodId: REFERENCE_FOOD.foodId,
        foodRevision: REFERENCE_FOOD.revision,
        quantity: { amount: 150, unit: 'g' },
        resolved: resolveQuantity(REFERENCE_FOOD, { amount: 150, unit: 'g' }),
        snapshot: snapshotOf(REFERENCE_FOOD),
    };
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
        sync_xid: xid,
    };
}

/**
 * A server that answers like PostgREST with its own row cap: it never returns
 * more than `cap` rows for one request, whatever `limit` asks for, and it honours
 * `offset`. `report` adds the `Content-Range` header PostgREST sends back.
 */
function cappedServer(rows: Record<string, Record<string, unknown>[]>, cap: number, report = true) {
    const calls: URL[] = [];
    const fetchImpl = (async (input: unknown) => {
        const url = new URL(String(input));
        calls.push(url);
        const json = (body: unknown, headers: Record<string, string> = {}) =>
            new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json', ...headers } });
        if (url.pathname.endsWith('/rpc/pull_watermark')) return json(1200);
        const table = url.pathname.split('/').pop() as string;
        const [gte, lt] = url.searchParams.getAll('sync_xid');
        const from = Number(String(gte).replace('gte.', ''));
        const to = Number(String(lt).replace('lt.', ''));
        const all = (rows[table] ?? []).filter((row) => {
            const xid = Number(row.sync_xid);
            return xid >= from && xid < to;
        });
        const offset = Number(url.searchParams.get('offset') ?? '0');
        const page = all.slice(offset, offset + cap);
        const range = page.length ? `${offset}-${offset + page.length - 1}/${all.length}` : `*/${all.length}`;
        return json(page, report ? { 'content-range': range } : {});
    }) as unknown as typeof fetch;
    return { fetchImpl, calls };
}

test('a pull reads every page the server has, in a total order, before it moves the cursor', async () => {
    const rows = [1, 2, 3, 4, 5].map((n) => serverEntry(`e-${n}`, 100 + n));
    /* The cap is below the page size asked for: exactly the case where a single
       request returns a page that looks complete and is not. */
    const { fetchImpl, calls } = cappedServer({ nutrition_entries: rows }, 2);
    const transport = postgrestTransport({ url: 'http://sync.test', anonKey: 'anon', accessToken: 'token', fetchImpl });

    const page = await transport.pull('0', ['nutrition_entries']);

    assert.deepEqual(page.rows.map((row) => row.id), ['e-1', 'e-2', 'e-3', 'e-4', 'e-5'], 'a row past the server cap was lost');
    assert.equal(page.cursor, '1200');
    const reads = calls.filter((url) => url.pathname.endsWith('/nutrition_entries'));
    assert.deepEqual(reads.map((url) => url.searchParams.get('offset')), ['0', '2', '4'], 'the pull did not page through the table');
    assert.equal(reads[0].searchParams.get('order'), 'sync_xid.asc,id.asc', 'the page order is not total, so paging can repeat or skip a row');
});

test('a server that reports no total still ends the pull, and one that ignores offset does not loop', async () => {
    const rows = [1, 2, 3].map((n) => serverEntry(`e-${n}`, 100 + n));
    const blind = cappedServer({ nutrition_entries: rows }, 2, false);
    const transport = postgrestTransport({ url: 'http://sync.test', anonKey: 'anon', accessToken: 'token', fetchImpl: blind.fetchImpl });

    const page = await transport.pull('0', ['nutrition_entries']);
    assert.deepEqual(page.rows.map((row) => row.id), ['e-1', 'e-2', 'e-3']);

    /* A server that answers the same page to every request is a server this loop
       must not believe forever: no new row ends it. */
    const stuck = (async (input: unknown) => {
        const url = new URL(String(input));
        const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
        if (url.pathname.endsWith('/rpc/pull_watermark')) return json(1200);
        return json([serverEntry('e-1', 101)]);
    }) as unknown as typeof fetch;
    const stubborn = postgrestTransport({ url: 'http://sync.test', anonKey: 'anon', accessToken: 'token', fetchImpl: stuck });
    const once = await stubborn.pull('0', ['nutrition_entries']);
    assert.deepEqual(once.rows.map((row) => row.id), ['e-1'], 'the same page was counted twice');
});

test('a device whose cursor ran ahead of the rows it never read starts again from zero, once', async () => {
    const fake = createFakeIndexedDb();
    const env = { indexedDB: fake.factory, keyRange: fake.keyRange };
    /* The state the old pull left behind: a cursor at the watermark, and no
       marker saying the range below it was read to the end. */
    const db = await openNutritionDb(env);
    await runTransaction(db, [META_STORE], 'readwrite', (tx) => {
        tx.objectStore(META_STORE).put('1000', FOOD_CURSOR_KEY);
    });

    const rows = { nutrition_entries: [serverEntry('e-skipped', 500), serverEntry('e-new', 1100)], nutrition_targets: [] };
    const first = cappedServer(rows, 200);
    const food = new FoodSync(configFor(), env, first.fetchImpl);

    const applied = await food.pull();
    const reads = first.calls.filter((url) => url.pathname.endsWith('/nutrition_entries'));
    assert.equal(reads[0].searchParams.getAll('sync_xid')[0], 'gte.0', 'the repair read started from the cursor that skipped the rows');
    assert.equal(applied.entries, 2, 'the row below the old cursor never arrived');

    const store = createNutritionStore({ indexedDB: fake.factory, keyRange: fake.keyRange });
    const day = await store.listByDate(DAY);
    assert.deepEqual(day.map((entry) => entry.id).sort(), ['e-new', 'e-skipped']);

    /* The repair is one read: the next pass resumes from the watermark it wrote. */
    const second = cappedServer({ nutrition_entries: [], nutrition_targets: [] }, 200);
    const again = new FoodSync(configFor(), env, second.fetchImpl);
    await again.pull();
    const resumed = second.calls.filter((url) => url.pathname.endsWith('/nutrition_entries'));
    assert.equal(resumed[0].searchParams.getAll('sync_xid')[0], 'gte.1200', 'the device re-read its whole range on every pass');
});

test('a device that finished a paged pull resumes from its cursor', async () => {
    const fake = createFakeIndexedDb();
    const env = { indexedDB: fake.factory, keyRange: fake.keyRange };
    const first = cappedServer({ nutrition_entries: [serverEntry('e-1', 500)], nutrition_targets: [] }, 200);
    await new FoodSync(configFor(), env, first.fetchImpl).pull();

    const second = cappedServer({ nutrition_entries: [], nutrition_targets: [] }, 200);
    await new FoodSync(configFor(), env, second.fetchImpl).pull();
    const reads = second.calls.filter((url) => url.pathname.endsWith('/nutrition_entries'));
    assert.equal(reads[0].searchParams.getAll('sync_xid')[0], 'gte.1200');
    assert.equal(localDateKey(new Date('2026-12-11T21:30:00.000Z')), DAY);
});
