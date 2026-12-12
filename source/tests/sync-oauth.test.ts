/* Signing in with Google: the secret, the address the code comes back to, and the
 * judgement of the way back.
 *
 * The PKCE arithmetic is checked against the vector in RFC 7636 Appendix B, so the
 * challenge is the one the spec says it is rather than one this code happens to
 * agree with itself about. Everything the Auth server answers is scripted, and the
 * real server is exercised in scripts/e2e-oauth.mjs, which this suite does not
 * replace.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
    base64url, callbackUrl, callbackFromLocation, challengeFor, clearPending, completeSignIn,
    createVerifier, exchangeCode, GOOGLE, isStaleCode, PENDING_KEY, pendingRefusal, readCallback,
    readPending, startSignIn, withoutCallback,
} from '../src/lib/sync/oauth';
import { AuthError, readEndpoint, sessionFromTokenResponse, writeEndpoint } from '../src/lib/sync/auth';
import type { AuthEndpoint, SyncSession } from '../src/lib/sync/auth';
import { syncConfigFromSession } from '../src/lib/sync/app';

const USER = '11111111-1111-1111-1111-111111111111';
const endpoint: AuthEndpoint = { url: 'https://project.supabase.co', anonKey: 'sb_publishable_test', env: 'prod' };

function memoryStorage(seed: Record<string, string> = {}) {
    const map = new Map(Object.entries(seed));
    return {
        map,
        getItem: (k: string) => map.get(k) ?? null,
        setItem: (k: string, v: string) => { map.set(k, v); },
        removeItem: (k: string) => { map.delete(k); },
    };
}

const preview = { origin: 'https://radi454.github.io', pathname: '/load-fitness-preview/17aa4d4/' };
const previewUrl = 'https://radi454.github.io/load-fitness-preview/17aa4d4/';

function tokenBody(overrides: Record<string, unknown> = {}) {
    return {
        access_token: 'access-token',
        token_type: 'bearer',
        expires_in: 3600,
        expires_at: 1_800_000_000,
        refresh_token: 'refresh-token',
        user: { id: USER, email: 'person@example.test' },
        ...overrides,
    };
}

/** A fetch that answers once, and records what it was asked. */
function answering(status: number, body: unknown) {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
        calls.push({ url: String(url), init: init ?? {} });
        return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
    }) as unknown as typeof fetch;
    return { calls, fetchImpl };
}

/* ---------------- the secret ---------------- */

test('the challenge is the SHA-256 of the verifier, base64url: the vector in RFC 7636 B', async () => {
    const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
    assert.equal(await challengeFor(verifier), 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
});

test('a verifier is 43 base64url characters: the length the spec asks for, and nothing else', () => {
    const verifier = createVerifier();
    assert.equal(verifier.length, 43);
    assert.match(verifier, /^[A-Za-z0-9_-]+$/);
    assert.notEqual(verifier, createVerifier());
});

test('base64url never emits padding or the two characters a URL would eat', () => {
    for (let n = 1; n <= 8; n += 1) {
        const out = base64url(new Uint8Array(n).fill(0xff));
        assert.doesNotMatch(out, /[+/=]/);
    }
    assert.equal(base64url(new Uint8Array([0xff, 0xff])), '__8', 'two bytes are three characters, unpadded');
});

/* ---------------- the address the code comes back to ---------------- */

test('the callback is the directory the build is served from, not a path the build does not have', () => {
    /* A GitHub Pages preview lives one directory per commit; the release lives in
       its own. Both are the whole path, and both end in a slash. */
    assert.equal(callbackUrl('/load-fitness-preview/17aa4d4/'), '/load-fitness-preview/17aa4d4/');
    assert.equal(callbackUrl('/load-fitness-preview/17aa4d4'), '/load-fitness-preview/17aa4d4/');
    assert.equal(callbackUrl('/load-fitness/'), '/load-fitness/');
    assert.equal(callbackUrl('/load-fitness/index.html'), '/load-fitness/');
    assert.equal(callbackUrl('/'), '/');
    assert.equal(callbackUrl(''), '/');
    assert.equal(
        callbackFromLocation({ origin: 'https://radi454.github.io', pathname: '/load-fitness-preview/17aa4d4/' }),
        previewUrl,
    );
});

test('the callback never carries the query that held the last code', async () => {
    const storage = memoryStorage();
    const { url } = await startSignIn({
        endpoint,
        storage,
        location: { origin: 'https://radi454.github.io', pathname: '/load-fitness-preview/17aa4d4/' },
    });
    const asked = new URL(url);
    assert.equal(asked.searchParams.get('redirect_to'), previewUrl);
    assert.equal(asked.searchParams.get('provider'), 'google');
    assert.equal(asked.searchParams.get('code_challenge_method'), 's256');
    assert.equal(asked.searchParams.get('state'), null, 'the Auth server owns state; a client one is stripped');
});

test('the first leg writes the verifier, and the challenge it sent is that verifier', async () => {
    const storage = memoryStorage();
    const { url, pending } = await startSignIn({ endpoint, storage, location: preview, now: () => 1_000 });
    assert.equal(readPending(storage)?.verifier, pending.verifier);
    assert.equal(readPending(storage)?.redirectTo, previewUrl);
    assert.equal(readPending(storage)?.provider, GOOGLE);
    assert.equal(readPending(storage)?.startedAt, 1000);
    const sent = new URL(url).searchParams.get('code_challenge');
    assert.equal(sent, await challengeFor(pending.verifier));
});

test('a device set up for a stack that names its provider differently asks for that one', async () => {
    const storage = memoryStorage();
    const { url } = await startSignIn({
        endpoint: { ...endpoint, provider: 'keycloak' },
        storage,
        location: preview,
    });
    assert.equal(new URL(url).searchParams.get('provider'), 'keycloak');
    assert.equal(readPending(storage)?.provider, 'keycloak');
});

test('the endpoint record keeps the provider only when a stack names one', () => {
    const plain = memoryStorage();
    writeEndpoint(plain, { url: 'https://project.supabase.co/', anonKey: 'k', env: 'prod' });
    assert.deepEqual(JSON.parse(plain.map.get('load.sync.endpoint') as string), {
        url: 'https://project.supabase.co', anonKey: 'k', env: 'prod',
    });
    assert.equal(readEndpoint(plain)?.provider, undefined);

    const named = memoryStorage();
    writeEndpoint(named, { url: 'http://127.0.0.1:54321', anonKey: 'k', env: 'local', provider: 'keycloak' });
    assert.equal(readEndpoint(named)?.provider, 'keycloak');
});

/* ---------------- the way back ---------------- */

test('the URL after the callback is an ordinary URL: the code is spent once', () => {
    assert.equal(
        withoutCallback('https://radi454.github.io/load-fitness-preview/17aa4d4/?code=abc&state=xyz'),
        '/load-fitness-preview/17aa4d4/',
    );
    assert.equal(
        withoutCallback('https://radi454.github.io/load-fitness/?frame=1&code=abc&error=access_denied'),
        '/load-fitness/?frame=1',
    );
    assert.equal(
        withoutCallback('https://radi454.github.io/load-fitness/#today'),
        '/load-fitness/#today',
    );
});

test('the callback is read for what it is: a code, a cancellation, or a refusal', () => {
    assert.deepEqual(readCallback('?code=abc&state=s'), { kind: 'code', code: 'abc' });
    assert.deepEqual(readCallback('?error=access_denied&error_description=User+denied'), { kind: 'cancelled', reason: 'User denied' });
    assert.equal(readCallback('?error=server_error')?.kind, 'refused');
    assert.equal(readCallback(''), null);
    assert.equal(readCallback('?frame=1'), null);
});

test('a successful way back spends the code with the verifier this browser kept, and clears the record', async () => {
    const storage = memoryStorage();
    const { pending } = await startSignIn({ endpoint, storage, location: preview, now: () => 1_000 });
    const { calls, fetchImpl } = answering(200, tokenBody());

    const result = await completeSignIn({
        endpoint, storage, search: '?code=auth-code', location: preview, fetchImpl, now: () => 2_000,
    });

    assert.equal(result?.kind, 'session');
    if (result?.kind !== 'session') return;
    assert.equal(result.session.userId, USER);
    assert.equal(result.session.email, 'person@example.test');
    assert.equal(calls.length, 1, 'one request: the code is not offered twice');
    assert.equal(calls[0].url, 'https://project.supabase.co/auth/v1/token?grant_type=pkce');
    assert.deepEqual(JSON.parse(String(calls[0].init.body)), {
        auth_code: 'auth-code',
        code_verifier: pending.verifier,
    });
    assert.equal(readPending(storage), null);
});

test('cancelling at Google is not an error: nothing is sent and nothing changes', async () => {
    const storage = memoryStorage();
    await startSignIn({ endpoint, storage, location: preview });
    const { calls, fetchImpl } = answering(200, tokenBody());

    const result = await completeSignIn({
        endpoint, storage, search: '?error=access_denied&error_description=User+denied', location: preview, fetchImpl,
    });

    assert.equal(result?.kind, 'cancelled');
    assert.equal(calls.length, 0, 'a cancellation never reaches the token endpoint');
    assert.equal(readPending(storage), null, 'the record of a cancelled attempt is not left behind');
});

test('a page with no code is an ordinary load, and leaves a waiting sign-in alone', async () => {
    const storage = memoryStorage();
    await startSignIn({ endpoint, storage, location: preview });
    const { calls, fetchImpl } = answering(200, tokenBody());

    const result = await completeSignIn({ endpoint, storage, search: '', location: preview, fetchImpl });

    assert.equal(result, null);
    assert.equal(calls.length, 0);
    assert.notEqual(readPending(storage), null, 'another tab may still be in the middle of its own sign-in');
});

test('a code with no record in this browser is stale, and is never offered to the server', async () => {
    const storage = memoryStorage();
    const { calls, fetchImpl } = answering(200, tokenBody());

    const result = await completeSignIn({
        endpoint, storage, search: '?code=auth-code', location: preview, fetchImpl,
    });

    assert.equal(result?.kind, 'stale');
    assert.equal(calls.length, 0);
});

test('a code that comes back to another address than the one it was asked for is stale', async () => {
    const storage = memoryStorage();
    await startSignIn({ endpoint, storage, location: preview });
    const { calls, fetchImpl } = answering(200, tokenBody());

    const result = await completeSignIn({
        endpoint, storage,
        search: '?code=auth-code',
        location: { origin: 'https://radi454.github.io', pathname: '/load-fitness/' },
        fetchImpl,
    });

    assert.equal(result?.kind, 'stale');
    assert.equal(calls.length, 0);
});

test('a sign-in older than this app will spend is stale', async () => {
    const storage = memoryStorage();
    await startSignIn({ endpoint, storage, location: preview, now: () => 1_000 });
    const { calls, fetchImpl } = answering(200, tokenBody());

    const result = await completeSignIn({
        endpoint, storage, search: '?code=auth-code', location: preview, fetchImpl, now: () => 1_000 + 10 * 60_000 + 1,
    });

    assert.equal(result?.kind, 'stale');
    assert.equal(calls.length, 0);
});

test('a code the server has already spent is stale, and the record goes with it', async () => {
    const storage = memoryStorage();
    await startSignIn({ endpoint, storage, location: preview });
    const { fetchImpl } = answering(404, { code: 404, error_code: 'flow_state_not_found', msg: 'invalid flow state, no valid flow state found' });

    const result = await completeSignIn({
        endpoint, storage, search: '?code=auth-code', location: preview, fetchImpl,
    });

    assert.equal(result?.kind, 'stale');
    assert.equal(readPending(storage), null);
});

test('a server that cannot be reached is a refusal to retry, not an expired code', async () => {
    const storage = memoryStorage();
    await startSignIn({ endpoint, storage, location: preview });
    const fetchImpl = (async () => { throw new TypeError('Failed to fetch'); }) as unknown as typeof fetch;

    const result = await completeSignIn({
        endpoint, storage, search: '?code=auth-code', location: preview, fetchImpl,
    });

    assert.equal(result?.kind, 'refused');
    if (result?.kind !== 'refused') return;
    assert.equal(result.error.offline, true);
    assert.notEqual(readPending(storage), null, 'a network that was not there is not a verdict on the code');
});

test('the two refusal codes GoTrue uses for a spent code are the ones read as stale', () => {
    assert.equal(isStaleCode(new AuthError(404, 'flow_state_not_found', 'x')), true);
    assert.equal(isStaleCode(new AuthError(422, 'flow_state_expired', 'x')), true);
    assert.equal(isStaleCode(new AuthError(400, 'invalid_grant', 'x')), false);
    assert.equal(isStaleCode(new AuthError(0, 'network', 'x')), false);
});

test('the record is judged on the address, the provider and its age', () => {
    const pending = { verifier: 'v', provider: 'google', redirectTo: previewUrl, startedAt: 1_000 };
    assert.equal(pendingRefusal(pending, { redirectTo: previewUrl, now: () => 2_000 }), null);
    assert.match(String(pendingRefusal(null, { redirectTo: previewUrl })), /no sign-in/);
    assert.match(String(pendingRefusal(pending, { redirectTo: 'https://radi454.github.io/load-fitness/', now: () => 2_000 })), /different address/);
    assert.match(String(pendingRefusal(pending, { redirectTo: previewUrl, provider: 'keycloak', now: () => 2_000 })), /different provider/);
    assert.match(String(pendingRefusal(pending, { redirectTo: previewUrl, now: () => 1_000 + 11 * 60_000 })), /older/);
});

test('a record that is not a record is not used', () => {
    assert.equal(readPending(memoryStorage({ [PENDING_KEY]: 'not json' })), null);
    assert.equal(readPending(memoryStorage({ [PENDING_KEY]: JSON.stringify({ verifier: 'v' }) })), null);
    assert.equal(readPending(null), null);
});

/* ---------------- the session is the same session ---------------- */

test('a session from Google and a session from a password are the same thing to the sync client', async () => {
    const storage = memoryStorage();
    await startSignIn({ endpoint, storage, location: preview });
    const { fetchImpl } = answering(200, tokenBody());
    const result = await completeSignIn({ endpoint, storage, search: '?code=auth-code', location: preview, fetchImpl });
    assert.equal(result?.kind, 'session');
    if (result?.kind !== 'session') return;

    /* What a password grant answers, for the same account. */
    const password: SyncSession = sessionFromTokenResponse(tokenBody(), 0)!;

    assert.deepEqual(result.session, password);
    /* The account id is the name of the local database and the outbox's owner: the
       same account must reach the same rows whichever door it came through. */
    assert.deepEqual(syncConfigFromSession(endpoint, result.session), syncConfigFromSession(endpoint, password));
});

test('the code exchange refuses a 200 that carries no session', async () => {
    const { fetchImpl } = answering(200, { ok: true });
    await assert.rejects(
        () => exchangeCode(endpoint, { code: 'c', verifier: 'v' }, fetchImpl),
        (err: unknown) => err instanceof AuthError && err.code === 'no-session',
    );
});

test('a refused code keeps the server\'s own reason, so the screen can tell it apart', async () => {
    const { fetchImpl } = answering(400, { error: 'invalid_grant', error_code: 'invalid_grant', msg: 'invalid flow state' });
    const err = await exchangeCode(endpoint, { code: 'c', verifier: 'v' }, fetchImpl).catch((e: unknown) => e);
    assert.ok(err instanceof AuthError);
    if (!(err instanceof AuthError)) return;
    assert.equal(err.status, 400);
    assert.equal(err.code, 'invalid_grant');
    assert.equal(isStaleCode(err), false);
});

test('clearing the record is all a finished attempt leaves behind', () => {
    const storage = memoryStorage();
    clearPending(storage);
    assert.equal(readPending(storage), null);
});
