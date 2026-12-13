/* The food log renews the session it shares with the workout, waits out a
 * temporary failure, and offers a retry after a refusal (13 December 2026).
 *
 * The defect these pin: the food client was built with the access token the
 * device had at sign-in, so an hour later every request was answered 401, and a
 * 401 was treated like a refusal - the operation was marked failed, left the
 * pending queue, and nothing in the app ever sent it again. The tests fail on the
 * previous build because the meal ends up failed after one expired token, and
 * because a 5xx fails it the same way.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { createFakeIndexedDb } from './fake-idb';
import { createNutritionStore } from '../src/features/nutrition/storage/index';
import type { NutritionStore } from '../src/features/nutrition/storage/index';
import { FoodSync } from '../src/lib/sync/food';
import type { SyncConfig } from '../src/lib/sync/app';
import type { TokenSource } from '../src/lib/sync/auth';
import { readOps } from '../src/features/nutrition/storage/outbox';
import { openNutritionDb } from '../src/features/nutrition/storage/db';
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

/** A session whose access token has already expired, and a renewal that works. */
function expiredSession(): { source: TokenSource; refreshes: () => number } {
    let token = 'expired-token';
    let refreshes = 0;
    const session = () => ({
        accessToken: token,
        refreshToken: 'refresh-token',
        expiresAt: Date.now() + 3_600_000,
        userId: OWNER,
        email: null,
    });
    return {
        source: {
            accessToken: async () => token,
            refresh: async () => {
                refreshes += 1;
                token = 'fresh-token';
                return token;
            },
            peek: session,
        },
        refreshes: () => refreshes,
    };
}

/** A PostgREST-shaped server that takes exactly one bearer token, or answers `status`. */
function server(options: { accept?: string; status?: number; answer?: string; revision?: number }) {
    const seen: { fn: string; auth: string }[] = [];
    const fetchImpl = (async (input: unknown, init?: { headers?: Record<string, string>; body?: string }) => {
        const url = new URL(String(input));
        const json = (body: unknown, code = 200) =>
            new Response(JSON.stringify(body), { status: code, headers: { 'content-type': 'application/json' } });
        if (url.pathname.startsWith('/rest/v1/rpc/')) {
            const fn = url.pathname.split('/').pop() as string;
            if (fn === 'pull_watermark') return json(1200);
            const auth = String((init?.headers ?? {}).Authorization ?? '');
            seen.push({ fn, auth });
            if (options.status) return json({ message: 'not now' }, options.status);
            if (auth !== `Bearer ${options.accept}`) return json({ message: 'JWT expired' }, 401);
            if (fn === 'op_revision') return json(options.revision ?? null);
            return json(options.answer ?? 'applied');
        }
        return json([]);
    }) as unknown as typeof fetch;
    return { fetchImpl, seen };
}

function configFor(token: string, tokens?: TokenSource): SyncConfig {
    return { url: 'http://sync.test', anonKey: 'anon', token, userId: OWNER, env: 'test', ...(tokens ? { tokens } : {}) };
}

test('an expired token is renewed once and the meal still goes up', async () => {
    const { fake, env, store } = makeStore();
    await store.addEntry(entryOf('e-1'));

    const session = expiredSession();
    const api = server({ accept: 'fresh-token' });
    const food = new FoodSync(configFor('expired-token', session.source), env, api.fetchImpl);

    const out = await food.syncNow();

    const writes = api.seen.filter((call) => call.fn === 'apply_food_op').map((call) => call.auth);
    assert.deepEqual(writes, ['Bearer expired-token', 'Bearer fresh-token'], 'the request was not retried with a renewed token');
    assert.equal(session.refreshes(), 1);
    assert.equal(out.pushed, 1);
    assert.equal(out.failed, 0, 'the meal was marked refused because the token had expired');
    assert.equal(out.auth, 'ok');
    assert.deepEqual(await store.pendingOps(), []);

    const db = await openNutritionDb(env);
    assert.deepEqual(await readOps(db, 'failed'), [], 'an expired token left an operation the app never sends again');
});

test('a 401 with no session behind it leaves the operation waiting instead of failing it', async () => {
    const { env, store } = makeStore();
    await store.addEntry(entryOf('e-1'));

    /* A device set up with a static token: there is nothing to renew with. */
    const api = server({ accept: 'nothing-matches' });
    const food = new FoodSync(configFor('expired-token'), env, api.fetchImpl);

    const out = await food.syncNow();

    assert.equal(out.pushed, 0);
    assert.equal(out.failed, 0, 'a refused token was recorded as a refusal of the meal');
    assert.equal(out.auth, 'expired', 'the pass did not say the session is the problem');
    assert.equal(out.error, null, 'an expired token was reported as a broken operation');
    const ops = await store.pendingOps();
    assert.equal(ops.length, 1, 'the meal left the queue over a token');
    assert.equal(ops[0].state, 'pending');
});

test('a server that is not ready yet is waited out, not recorded as a refusal', async () => {
    const { env, store } = makeStore();
    await store.addEntry(entryOf('e-1'));

    const api = server({ status: 503 });
    const food = new FoodSync(configFor('expired-token'), env, api.fetchImpl);

    const out = await food.syncNow();

    assert.equal(out.failed, 0, 'a 503 was recorded as a refusal of the meal');
    assert.equal(out.transient, true);
    assert.equal(out.auth, 'ok');
    assert.equal((await store.pendingOps()).length, 1, 'the meal left the queue over a 503');
});

test('a refusal can be retried, and the retry sends the same operation', async () => {
    const { env, store } = makeStore();
    await store.addEntry(entryOf('e-1'));

    const refused = server({ status: 400 });
    const first = new FoodSync(configFor('token'), env, refused.fetchImpl);
    const out = await first.syncNow();
    assert.equal(out.failed, 1, 'a refusal was not recorded as one');
    assert.equal(out.error !== null, true);

    const db = await openNutritionDb(env);
    const queued = await readOps(db, 'failed');
    assert.equal(queued.length, 1);

    /* The screen's retry: the same op id goes back in the queue. */
    assert.equal(await first.retryFailed(), 1);
    const back = await store.pendingOps();
    assert.equal(back.length, 1);
    assert.equal(back[0].op_id, queued[0].op_id, 'the retry sent a new operation instead of the refused one');

    const accepted = server({ accept: 'token' });
    const second = new FoodSync(configFor('token'), env, accepted.fetchImpl);
    const done = await second.syncNow();
    assert.equal(done.pushed, 1);
    assert.deepEqual(await store.pendingOps(), []);
});
