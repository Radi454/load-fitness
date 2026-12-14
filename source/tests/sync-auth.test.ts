/* Supabase Auth, as the sync client uses it: the session that survives a reload,
 * the renewal that happens before the deadline, the session the server ends, and
 * the token that rides on every request.
 *
 * Everything here answers with a scripted fetch, so the shapes are the ones the
 * Auth server and PostgREST actually send (an access token, `expires_at` in
 * seconds, a refresh token, and a user) and the failures are the ones they
 * actually return (400 invalid_grant when a refresh token is spent, 401 JWT
 * expired from PostgREST). The real servers are exercised end to end in
 * scripts/auth-stack-test.mjs, which this suite does not replace.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { IDBFactory } from 'fake-indexeddb';
import {
    AuthError, clearSession, createTokenSource, ENDPOINT_KEY, readEndpoint, readSession,
    SessionExpiredError, SessionSwitchedError, sessionFromTokenResponse, SESSION_KEY, signIn, signOut, signUp,
    writeEndpoint, writeSession,
} from '../src/lib/sync/auth';
import type { AuthEndpoint, SyncSession } from '../src/lib/sync/auth';
import { DEFAULT_ENDPOINT } from '../src/lib/sync/defaults';
import { refusalKind, SyncClient } from '../src/lib/sync/app';
import { openLocalDb, readOutbox } from '../src/lib/sync/local';
import { HttpError, postgrestTransport } from '../src/lib/sync/postgrest';
import { emptySnapshot } from '../src/lib/storage';
import { tr } from '../src/i18n';
import type { Session } from '../src/lib/types';

const USER = '11111111-1111-1111-1111-111111111111';
const OTHER_USER = '22222222-2222-2222-2222-222222222222';
const endpoint: AuthEndpoint = { url: 'http://127.0.0.1:54321', anonKey: 'publishable-key', env: 'local' };

/** A storage that behaves like local storage: it survives between two "loads" of the app. */
function memoryStorage(seed: Record<string, string> = {}) {
    const map = new Map(Object.entries(seed));
    return {
        map,
        getItem: (k: string) => map.get(k) ?? null,
        setItem: (k: string, v: string) => { map.set(k, v); },
        removeItem: (k: string) => { map.delete(k); },
    };
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/** The grant answer, exactly as the Auth server sends it: `expires_at` in seconds. */
const grant = (over: Record<string, unknown> = {}) => ({
    access_token: 'access-1',
    token_type: 'bearer',
    expires_in: 3600,
    expires_at: 1_800_000_000,
    refresh_token: 'refresh-1',
    user: { id: USER, email: 'load-test-a@example.test', role: 'authenticated', aud: 'authenticated' },
    ...over,
});

function fakeFetch(answers: (Response | Error)[]) {
    const calls: { url: string; init: RequestInit }[] = [];
    const impl = (async (url: string | URL | Request, init?: RequestInit) => {
        calls.push({ url: String(url), init: init || {} });
        const answer = answers.shift();
        if (!answer) throw new Error('no answer left in the script');
        if (answer instanceof Error) throw answer;
        return answer;
    }) as unknown as typeof fetch;
    return { impl, calls };
}

const finished = (): Session => ({
    id: 'aaaaaaaa-0000-4000-8000-000000000001',
    at: 1_765_400_000_000,
    end: 1_765_403_600_000,
    name: 'Push',
    entries: [{
        exId: 'bench-press',
        target: [8, 12],
        rest: 120,
        active: 40,
        sets: [{ reps: 8, weight: 60, rir: 2, at: 1_765_400_100_000, done: true, kind: 'work' }],
    }],
});

/* ---------------- what the server sends ---------------- */

test('a grant becomes a session: the token, when it stops being valid, and whose it is', () => {
    const session = sessionFromTokenResponse(grant());
    assert.ok(session);
    assert.equal(session.accessToken, 'access-1');
    assert.equal(session.refreshToken, 'refresh-1');
    assert.equal(session.userId, USER);
    assert.equal(session.email, 'load-test-a@example.test');
    assert.equal(session.expiresAt, 1_800_000_000_000, 'expires_at is seconds and is kept in milliseconds');
});

test('a grant without expires_at falls back to expires_in, and an answer with no session is not a session', () => {
    const fallback = sessionFromTokenResponse(grant({ expires_at: undefined }), 1_000_000);
    assert.equal(fallback?.expiresAt, 1_000_000 + 3_600_000);
    assert.equal(sessionFromTokenResponse({ id: USER, email: 'x@example.test' }), null, 'sign-up awaiting confirmation');
    assert.equal(sessionFromTokenResponse({ access_token: 'a', refresh_token: 'r' }), null, 'no user');
});

/* ---------------- the session on the device ---------------- */

test('a session belongs to the server that issued it', async () => {
    const storage = memoryStorage();
    const session = sessionFromTokenResponse(grant()) as SyncSession;
    writeEndpoint(storage, endpoint);
    writeSession(storage, session, endpoint.url);
    assert.deepEqual(readSession(storage), session);

    const nextEndpoint = { ...endpoint, url: 'http://127.0.0.1:54322' };
    writeEndpoint(storage, nextEndpoint);
    assert.equal(readSession(storage), null);
    const { impl, calls } = fakeFetch([]);
    const tokens = createTokenSource({ endpoint: nextEndpoint, storage, userId: USER, fetchImpl: impl });
    await assert.rejects(tokens.refresh(), SessionExpiredError);
    assert.deepEqual(calls, []);
    assert.deepEqual(readSession(storage, endpoint.url), session);
});

test('a session written at sign-in is read back on the next load, with the same account', () => {
    const storage = memoryStorage();
    const session = sessionFromTokenResponse(grant()) as SyncSession;
    writeSession(storage, session);

    /* A reload is a new read of the same storage: nothing else is carried over. */
    const reloaded = readSession(storage);
    assert.deepEqual(reloaded, session);
    assert.equal(reloaded?.userId, USER, 'the account id is what names the local database');
});

test('a session that is missing a piece, or whose account is not an id, is not a session', () => {
    const good = { accessToken: 'a', refreshToken: 'r', expiresAt: 1, userId: USER, email: null };
    const withJunk = (over: Record<string, unknown>) =>
        memoryStorage({ [SESSION_KEY]: JSON.stringify({ ...good, ...over }) });
    assert.equal(readSession(memoryStorage()), null, 'nothing stored');
    assert.equal(readSession(withJunk({ accessToken: '' })), null);
    assert.equal(readSession(withJunk({ refreshToken: '' })), null);
    assert.equal(readSession(withJunk({ expiresAt: 'soon' })), null);
    assert.equal(readSession(withJunk({ userId: 'not-a-uuid' })), null);
    assert.equal(readSession(memoryStorage({ [SESSION_KEY]: '{' })), null, 'not JSON');
    assert.equal(clearSession(memoryStorage({ [SESSION_KEY]: JSON.stringify(good) })), undefined);
});

test('the project settings are kept separately from the session, and are not a secret', () => {
    const storage = memoryStorage();
    /* A device that has never been set up reads the distribution's default, and
       reading it writes nothing: an existing device's own record is never touched,
       and a fresh one is not silently given a setting it did not choose. */
    assert.deepEqual(readEndpoint(storage), DEFAULT_ENDPOINT, 'a fresh device gets the default');
    assert.equal(storage.map.has(ENDPOINT_KEY), false, 'reading the default stores nothing');

    writeEndpoint(storage, { ...endpoint, url: 'http://127.0.0.1:54321/' });
    assert.deepEqual(readEndpoint(storage), endpoint, 'the trailing slash is normalised away');
    assert.ok(storage.map.has(ENDPOINT_KEY));
    assert.notDeepEqual(readEndpoint(storage), DEFAULT_ENDPOINT, 'a device with its own record keeps it');
});

/* ---------------- signing in ---------------- */

test('sign-in posts the password grant with the publishable key and keeps nothing but the session', async () => {
    const { impl, calls } = fakeFetch([json(grant())]);
    const session = await signIn(endpoint, { email: 'load-test-a@example.test', password: 'pw' }, impl);

    assert.equal(calls[0].url, 'http://127.0.0.1:54321/auth/v1/token?grant_type=password');
    assert.equal(calls[0].init.method, 'POST');
    const headers = calls[0].init.headers as Record<string, string>;
    assert.equal(headers.apikey, 'publishable-key');
    assert.equal(headers.Authorization, undefined, 'a password grant carries no bearer token');
    assert.deepEqual(JSON.parse(String(calls[0].init.body)), { email: 'load-test-a@example.test', password: 'pw' });
    assert.equal(session.userId, USER);
});

test('a refused sign-in is the server\'s reason, not a generic failure', async () => {
    const { impl } = fakeFetch([json({ code: 400, error_code: 'invalid_credentials', msg: 'Invalid login credentials' }, 400)]);
    await assert.rejects(
        () => signIn(endpoint, { email: 'x@example.test', password: 'wrong' }, impl),
        (err: unknown) => err instanceof AuthError && err.status === 400 && err.code === 'invalid_credentials' && /Invalid login credentials/.test(err.message),
    );
});

test('an Auth server that cannot be reached is an offline error, not a refused password', async () => {
    const { impl } = fakeFetch([new Error('fetch failed')]);
    await assert.rejects(
        () => signIn(endpoint, { email: 'x@example.test', password: 'pw' }, impl),
        (err: unknown) => err instanceof AuthError && err.offline && /could not reach/.test(err.message),
    );
});

test('a sign-up that needs e-mail confirmation says so instead of pretending to be signed in', async () => {
    const { impl } = fakeFetch([json({ id: USER, email: 'load-test-a@example.test' })]);
    assert.deepEqual(await signUp(endpoint, { email: 'load-test-a@example.test', password: 'pw' }, impl), { needsConfirmation: true });
});

test('signing out tells the server with the session token, and a failure there does not keep the device signed in', async () => {
    const session = sessionFromTokenResponse(grant()) as SyncSession;
    const ok = fakeFetch([json({})]);
    await signOut(endpoint, session, ok.impl);
    assert.equal(ok.calls[0].url, 'http://127.0.0.1:54321/auth/v1/logout');
    assert.equal((ok.calls[0].init.headers as Record<string, string>).Authorization, 'Bearer access-1');

    const offline = fakeFetch([new Error('fetch failed')]);
    await signOut(endpoint, session, offline.impl);
    await signOut(endpoint, null, offline.impl);
});

/* ---------------- the token the client uses ---------------- */

test('a session that belongs to another account is refused, and that session is left untouched', async () => {
    const storage = memoryStorage();
    const other = { ...(sessionFromTokenResponse(grant()) as SyncSession), userId: OTHER_USER, expiresAt: 2_000_000 };
    writeSession(storage, other);
    const { impl, calls } = fakeFetch([]);
    const tokens = createTokenSource({ endpoint, storage, userId: USER, fetchImpl: impl, now: () => 1_000_000 });

    await assert.rejects(() => tokens.accessToken(), (err: unknown) => err instanceof SessionSwitchedError);
    assert.equal(tokens.peek(), null, 'a peek must not hand another account to this client');
    assert.deepEqual(readSession(storage), other, 'the other account session must be left exactly as it was');
    assert.equal(calls.length, 0, 'nothing may be asked of the server on behalf of the wrong account');
});

test('a renewal that lands after another account signed in does not write over that session', async () => {
    const storage = memoryStorage();
    writeSession(storage, { ...(sessionFromTokenResponse(grant()) as SyncSession), expiresAt: 1_000_030 });
    const other = { ...(sessionFromTokenResponse(grant()) as SyncSession), userId: OTHER_USER, accessToken: 'other-access', expiresAt: 2_000_000 };

    /* A refresh that has not answered yet, so the other window can sign in inside it. */
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const slow = (async () => {
        await gate;
        return json(grant({ access_token: 'access-2', refresh_token: 'refresh-2', expires_at: 1_800_003_600 }));
    }) as unknown as typeof fetch;
    const tokens = createTokenSource({ endpoint, storage, userId: USER, fetchImpl: slow, now: () => 1_000_000 });

    const pending = tokens.accessToken();
    writeSession(storage, other);
    release();

    await assert.rejects(() => pending, (err: unknown) => err instanceof SessionSwitchedError);
    assert.deepEqual(readSession(storage), other, 'the renewed token must not be written over the other account');
});

test('a token with time left is used as it is: no network, no renewal', async () => {
    const storage = memoryStorage();
    writeSession(storage, { ...(sessionFromTokenResponse(grant()) as SyncSession), expiresAt: 2_000_000 });
    const { impl, calls } = fakeFetch([]);
    const tokens = createTokenSource({ endpoint, storage, userId: USER, fetchImpl: impl, now: () => 1_000_000 });

    assert.equal(await tokens.accessToken(), 'access-1');
    assert.equal(calls.length, 0);
});

test('a token inside the last minute is renewed before it is used, and the renewal is stored', async () => {
    const storage = memoryStorage();
    writeEndpoint(storage, endpoint);
    writeSession(storage, { ...(sessionFromTokenResponse(grant()) as SyncSession), expiresAt: 1_000_030 }, endpoint.url);
    const { impl, calls } = fakeFetch([json(grant({ access_token: 'access-2', refresh_token: 'refresh-2', expires_at: 1_800_003_600 }))]);
    const tokens = createTokenSource({ endpoint, storage, userId: USER, fetchImpl: impl, now: () => 1_000_000 });

    assert.equal(await tokens.accessToken(), 'access-2');
    assert.equal(calls[0].url, 'http://127.0.0.1:54321/auth/v1/token?grant_type=refresh_token');
    assert.deepEqual(JSON.parse(String(calls[0].init.body)), { refresh_token: 'refresh-1' });
    assert.equal(readSession(storage)?.refreshToken, 'refresh-2', 'the spent refresh token was replaced');
});

test('five callers arriving at once renew once, because a refresh token is spent when it is used', async () => {
    const storage = memoryStorage();
    writeSession(storage, { ...(sessionFromTokenResponse(grant()) as SyncSession), expiresAt: 1_000_001 });
    const { impl, calls } = fakeFetch([json(grant({ access_token: 'access-2' }))]);
    const tokens = createTokenSource({ endpoint, storage, userId: USER, fetchImpl: impl, now: () => 1_000_000 });

    const answers = await Promise.all([tokens.accessToken(), tokens.accessToken(), tokens.refresh(), tokens.accessToken(), tokens.accessToken()]);
    assert.deepEqual(answers, ['access-2', 'access-2', 'access-2', 'access-2', 'access-2']);
    assert.equal(calls.length, 1, 'more than one renewal went out');
});

test('a renewal the server refuses ends the session, and the device is signed out', async () => {
    const storage = memoryStorage();
    writeSession(storage, { ...(sessionFromTokenResponse(grant()) as SyncSession), expiresAt: 1_000_001 });
    const { impl } = fakeFetch([json({ code: 400, error_code: 'refresh_token_not_found', msg: 'Invalid Refresh Token: Refresh Token Not Found' }, 400)]);
    const tokens = createTokenSource({ endpoint, storage, userId: USER, fetchImpl: impl, now: () => 1_000_000 });

    await assert.rejects(() => tokens.accessToken(), (err: unknown) => err instanceof SessionExpiredError && err.reason === 'expired');
    assert.equal(readSession(storage), null, 'the dead session is not left on the device');
});

test('a refused renewal that answers after another account signed in does not sign that account out', async () => {
    const storage = memoryStorage();
    writeSession(storage, { ...(sessionFromTokenResponse(grant()) as SyncSession), expiresAt: 1_000_001 });
    const other = { ...(sessionFromTokenResponse(grant()) as SyncSession), userId: OTHER_USER, accessToken: 'other-access', refreshToken: 'other-refresh', expiresAt: 2_000_000 };

    /* The refusal is on its way while the other window signs in as someone else. */
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const late = (async () => {
        await gate;
        return json({ code: 400, error_code: 'refresh_token_not_found', msg: 'Invalid Refresh Token: Refresh Token Not Found' }, 400);
    }) as unknown as typeof fetch;
    const tokens = createTokenSource({ endpoint, storage, userId: USER, fetchImpl: late, now: () => 1_000_000 });

    const pending = tokens.accessToken();
    writeSession(storage, other);
    release();

    await assert.rejects(() => pending, (err: unknown) => err instanceof SessionSwitchedError);
    /* The whole point of the test: the account that is signed in now is still signed
       in. Clearing here signed out somebody this tab never asked about. */
    assert.deepEqual(readSession(storage), other, 'the refused renewal wiped the session of the account that signed in while it was in the air');
});

test('a refused renewal answers with a newer session for the same account, and clears nothing', async () => {
    const storage = memoryStorage();
    writeSession(storage, { ...(sessionFromTokenResponse(grant()) as SyncSession), expiresAt: 1_000_001 });
    const renewedElsewhere = { ...(sessionFromTokenResponse(grant({ access_token: 'access-9', refresh_token: 'refresh-9' })) as SyncSession), expiresAt: 1_800_000_000 };

    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const late = (async () => {
        await gate;
        return json({ code: 400, error_code: 'refresh_token_not_found', msg: 'Invalid Refresh Token: Refresh Token Not Found' }, 400);
    }) as unknown as typeof fetch;
    const tokens = createTokenSource({ endpoint, storage, userId: USER, fetchImpl: late, now: () => 1_000_000 });

    const pending = tokens.accessToken();
    writeSession(storage, renewedElsewhere);
    release();

    /* Not a switch: the same account, with tokens another tab obtained. The call
       answers with that newer session, because the tokens the server refused are not
       the ones now in storage, and nothing is cleared. */
    assert.equal(await pending, renewedElsewhere.accessToken);
    assert.deepEqual(readSession(storage), renewedElsewhere, 'the newer session for the same account was cleared by an answer about the older one');
});

test('a network that is not there does not sign anybody out; the next attempt renews', async () => {
    const storage = memoryStorage();
    writeSession(storage, { ...(sessionFromTokenResponse(grant()) as SyncSession), expiresAt: 1_000_001 });
    const offline = fakeFetch([new Error('fetch failed')]);
    const tokens = createTokenSource({ endpoint, storage, userId: USER, fetchImpl: offline.impl, now: () => 1_000_000 });

    await assert.rejects(() => tokens.accessToken(), (err: unknown) => err instanceof AuthError && err.offline);
    assert.ok(readSession(storage), 'the session was kept for the next attempt');

    const back = fakeFetch([json(grant({ access_token: 'access-2' }))]);
    const again = createTokenSource({ endpoint, storage, userId: USER, fetchImpl: back.impl, now: () => 1_000_000 });
    assert.equal(await again.accessToken(), 'access-2');
});

test('a device with no session says so, in the one way the app distinguishes from expired', async () => {
    const tokens = createTokenSource({ endpoint, storage: memoryStorage(), userId: USER, fetchImpl: fakeFetch([]).impl });
    await assert.rejects(() => tokens.accessToken(), (err: unknown) => err instanceof SessionExpiredError && err.reason === 'signed-out');
});

/* ---------------- the token on the wire ---------------- */

test('a request refused with 401 is retried once with a renewed token, and only once', async () => {
    const { impl, calls } = fakeFetch([json({ message: 'JWT expired' }, 401), json('applied'), json({ message: 'JWT expired' }, 401), json({ message: 'JWT expired' }, 401)]);
    let renewals = 0;
    const transport = postgrestTransport({
        url: 'http://127.0.0.1:54321',
        anonKey: 'publishable-key',
        accessToken: async () => 'stale-token',
        refreshAccessToken: async () => { renewals += 1; return 'fresh-token'; },
        fetchImpl: impl,
    });

    assert.equal(await transport.push({ op_id: 'op-1', kind: 'insert', table: 'nutrition_entries', row_id: 'e1', payload: { id: 'e1' }, base_rev: null, created_at: 1, attempts: 0, state: 'pending', last_error: null }), 'applied');
    assert.equal((calls[1].init.headers as Record<string, string>).Authorization, 'Bearer fresh-token');
    assert.equal(renewals, 1);

    await assert.rejects(
        () => transport.push({ op_id: 'op-2', kind: 'insert', table: 'nutrition_entries', row_id: 'e2', payload: { id: 'e2' }, base_rev: null, created_at: 2, attempts: 0, state: 'pending', last_error: null }),
        /401/,
    );
    assert.equal(renewals, 2, 'the second 401 is the server\'s verdict and is reported');
});

/* ---------------- the client, under a session ---------------- */

test('a signed-out device sends nothing and keeps its queue', async () => {
    const factory = new IDBFactory();
    const tokens = {
        peek: () => null,
        accessToken: async () => { throw new SessionExpiredError('signed-out'); },
        refresh: async () => { throw new SessionExpiredError('signed-out'); },
    };
    const client = new SyncClient(
        { url: 'http://127.0.0.1:54321', anonKey: 'k', token: 'stale', userId: USER, env: 'local' },
        factory,
        fakeFetch([]).impl,
        tokens,
    );
    const out = await client.syncNow();
    assert.equal(out.auth, 'signed-out');
    assert.equal(out.pushed, 0);
    assert.equal(client.session(), null);
});

test('a session the server ends mid-drain leaves the operation queued and is reported as expired', async () => {
    const factory = new IDBFactory();
    const session = sessionFromTokenResponse(grant()) as SyncSession;
    const tokens = {
        peek: () => session,
        accessToken: async () => { throw new SessionExpiredError('expired'); },
        refresh: async () => { throw new SessionExpiredError('expired'); },
    };
    const client = new SyncClient(
        { url: 'http://127.0.0.1:54321', anonKey: 'k', token: session.accessToken, userId: USER, env: 'local' },
        factory,
        fakeFetch([]).impl,
        tokens,
    );
    await client.open();
    await client.enqueueSession(finished());
    const out = await client.syncNow();
    assert.equal(out.auth, 'expired');
    assert.equal(out.pending, 1, 'the finished session is still on the device, waiting for a session');
    assert.equal(out.error, null, 'an expired session is not reported as a broken sync');
});

test('a refused operation leaves the queue, is counted, and one retry puts it back', async () => {
    /* The first-setup failure: the publishable key is wrong, or the project Auth
       server and PostgREST do not share a JWT secret. The push answers 401, the
       transport renews and retries once, the second 401 is the server verdict, and
       the drain marks the operation failed and stops. Nothing retries it after that,
       so a person has to be told and given the ask again. */
    const factory = new IDBFactory();
    const session = sessionFromTokenResponse(grant()) as SyncSession;
    const tokens = { peek: () => session, accessToken: async () => 'token-1', refresh: async () => 'token-2' };
    const { impl } = fakeFetch([
        json({ message: 'JWSError JWSInvalidSignature' }, 401),
        json({ message: 'JWSError JWSInvalidSignature' }, 401),
        json(0), json([]), json([]), json([]),
    ]);
    const client = new SyncClient(
        { url: 'http://127.0.0.1:54321', anonKey: 'wrong-key', token: session.accessToken, userId: USER, env: 'local' },
        factory,
        impl,
        tokens,
    );
    await client.open();
    await client.enqueueSession(finished());
    const db = await openLocalDb(factory, 'local', USER);
    const [queued] = await readOutbox(db, 'pending');

    const out = await client.syncNow();
    assert.equal(out.failed, 1, 'the refused operation is counted as failed');
    assert.equal(out.pending, 0, 'and it is out of the pending queue, which is why nothing retries it');
    assert.ok(out.error && out.error.includes('401'), 'the card is given the reason');

    const refused = await readOutbox(db, 'failed');
    assert.deepEqual(refused.map((o) => o.op_id), [queued.op_id], 'the operation is kept, not dropped');

    assert.equal(await client.retryFailed(), 1, 'the retry requeues it');
    const back = await readOutbox(db, 'pending');
    assert.deepEqual(back.map((o) => o.op_id), [queued.op_id], 'under the same op id, so a retry cannot apply twice');
    assert.equal((await readOutbox(db, 'failed')).length, 0);
});

test('no source file reaches for a service key', async () => {
    const { readdir, readFile } = await import('node:fs/promises');
    const { join } = await import('node:path');
    /* The tests run from a bundled copy in .tmp/tests, so the source is found
       from the working directory the runner was started in. */
    const dir = join(process.cwd(), 'src');
    const offenders: string[] = [];
    const walk = async (at: string): Promise<void> => {
        for (const entry of await readdir(at, { withFileTypes: true })) {
            const path = join(at, entry.name);
            if (entry.isDirectory()) { await walk(path); continue; }
            if (!/\.(ts|tsx)$/.test(entry.name)) continue;
            const text = await readFile(path, 'utf8');
            if (/service_role|SERVICE_ROLE|serviceRole|SUPABASE_SERVICE/i.test(text)) offenders.push(path);
        }
    };
    await walk(dir);
    assert.deepEqual(offenders, [], 'a service key in the client bundle would bypass every row level security policy');
});

test('a refusal is explained by its status, and the wire text is not the explanation', () => {
    /* The card shows a sentence; the body it was built from goes to the console.
       These are the statuses PostgREST actually answers with: 401 PGRST303 for a
       token it will not take, 403 for a policy that says no, 400 for a payload the
       function rejects, 409 for a revision that moved. */
    assert.equal(refusalKind(new HttpError(401, 'apply_session_op: 401 {"code":"PGRST303","message":"JWT expired"}')), 'auth');
    assert.equal(refusalKind(new HttpError(403, 'apply_food_op: 403 {"code":"42501","message":"new row violates row-level security policy"}')), 'policy');
    assert.equal(refusalKind(new HttpError(400, 'apply_food_op: 400 {"code":"22P02","message":"invalid input syntax for type uuid"}')), 'data');
    assert.equal(refusalKind(new HttpError(409, 'apply_food_op: 409 conflict_rev')), 'data');
    assert.equal(refusalKind(new HttpError(503, 'apply_food_op: 503 upstream')), 'other');
    /* A network failure never reaches this: it is not an HttpError, and the pass
       keeps the operation queued instead of calling it refused. */
    assert.equal(refusalKind(new Error('Failed to fetch')), 'other');
    for (const kind of ['auth', 'policy', 'data', 'other']) {
        const en = tr('en', `syncWhy_${kind}`);
        const ar = tr('ar', `syncWhy_${kind}`);
        assert.ok(en !== `syncWhy_${kind}` && en.length > 20, `syncWhy_${kind} is a sentence in English`);
        assert.ok(ar !== `syncWhy_${kind}` && ar.length > 20, `syncWhy_${kind} is a sentence in Arabic`);
    }
});
