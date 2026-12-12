/* Where food sync gets its account from (11 December 2026).
 *
 * This pins the fix for a defect that the browser tests could not see: food sync
 * used to read a legacy storage key that only the tests wrote, so in a real
 * signed-in session it found no config, built no client, and left the food outbox
 * with no drain. The tests passed because they wrote the key.
 *
 * What is checked here, without a browser:
 *
 *   1. with no session there is no config, so nothing is opened and no pass runs;
 *   2. the config the store builds from a session is the config food sync uses,
 *      and the owner it hands the nutrition store is that session's user;
 *   3. the client is built for that server and sends that session's token;
 *   4. another account is another queue: the client is rebuilt, not reused;
 *   5. taking the config away stops food sync instead of falling back to anything.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { createFakeIndexedDb } from './fake-idb';
import { setSyncConfig } from '../src/lib/sync/config';
import type { SyncConfig } from '../src/lib/sync/app';
import { foodSyncOwner, kickFoodSync, lastFoodSync, startFoodSync } from '../src/lib/food-sync';

const USER_A = '11111111-1111-1111-1111-111111111111';
const USER_B = '22222222-2222-2222-2222-222222222222';
const ENDPOINT = 'http://sync.test';

/* The browser bits food-sync.ts needs, and nothing more. `indexedDB` is a getter
   on purpose: it counts the reads, so "no client was built" is something the test
   can see rather than something it assumes. */
const fake = createFakeIndexedDb({});
let idbReads = 0;
const g = globalThis as unknown as Record<string, unknown>;
g.window = {
    addEventListener() { /* the online listener is not what these tests drive */ },
    setInterval() { return 0; },
    dispatchEvent() { return true; },
    get indexedDB() { idbReads += 1; return fake.factory; },
    IDBKeyRange: fake.keyRange,
};
g.document = { visibilityState: 'visible' };

/** What the store builds from a session: the endpoint it is pointed at, and the
 *  token and user id the session carries. On the merged tree this is
 *  syncConfigFromSession; here the shape is written out so the test needs no
 *  session object. */
function configFromSession(endpoint: string, session: { accessToken: string; userId: string }): SyncConfig {
    return { url: endpoint, anonKey: 'anon-key', token: session.accessToken, userId: session.userId, env: 'local' };
}

type Sent = { url: string; authorization: string };
const sent: Sent[] = [];
g.fetch = async (input: unknown, init?: { headers?: Record<string, string> }) => {
    sent.push({
        url: String(input),
        authorization: String(init?.headers?.authorization ?? init?.headers?.Authorization ?? ''),
    });
    return new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } });
};

/** Let a pass run to its end. */
async function settle(): Promise<void> {
    for (let i = 0; i < 20; i += 1) await new Promise((resolve) => setTimeout(resolve, 5));
}

test('with no session there is no config: no client is built and no pass runs', async () => {
    startFoodSync();
    await settle();

    assert.equal(foodSyncOwner(), null, 'no session, no owner: a record written now is written alone');
    assert.equal(idbReads, 0, 'no config means the food database is never opened');

    kickFoodSync();
    await settle();
    assert.equal(idbReads, 0, 'a kick with no config builds nothing');
    assert.equal(sent.length, 0, 'and sends nothing');
    assert.equal(lastFoodSync(), null, 'no pass ran, so there is nothing to report');
});

test('the config the store builds is the one food sync uses, and the owner is that session\'s user', async () => {
    const config = configFromSession(ENDPOINT, { accessToken: 'token-a', userId: USER_A });
    setSyncConfig(config);

    assert.equal(foodSyncOwner(), USER_A, 'the nutrition store stamps its writes with the session\'s user');

    await settle();
    assert.ok(idbReads > 0, 'a client was built from that config and opened the food database');
    assert.ok(sent.length > 0, 'and it went to the server');
    assert.ok(sent.every((r) => r.url.startsWith(`${ENDPOINT}/rest/v1/`)), `every request went to the session's server: ${sent.map((r) => r.url).join(', ')}`);
    assert.ok(sent.every((r) => r.authorization === 'Bearer token-a'), 'with the session\'s token');
    assert.ok(lastFoodSync() !== null, 'a pass ran');
});

test('another account is another queue: the client is rebuilt, not reused', async () => {
    const before = sent.length;
    setSyncConfig(configFromSession(ENDPOINT, { accessToken: 'token-b', userId: USER_B }));
    assert.equal(foodSyncOwner(), USER_B);

    await settle();
    const after = sent.slice(before);
    assert.ok(after.length > 0, 'the new account syncs on its own');
    assert.ok(after.every((r) => r.authorization === 'Bearer token-b'), 'and sends its own token, never the previous account\'s');
});

test('taking the config away stops food sync instead of falling back', async () => {
    setSyncConfig(null);
    const before = sent.length;
    const opened = idbReads;

    assert.equal(foodSyncOwner(), null);
    kickFoodSync();
    await settle();

    assert.equal(sent.length, before, 'nothing is sent once there is no session');
    assert.equal(idbReads, opened, 'and nothing is opened');
});
