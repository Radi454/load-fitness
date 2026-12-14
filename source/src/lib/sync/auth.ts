/* Supabase Auth, for the sync client.
 *
 * The sync client needs one thing from the server before it can push: a token
 * that says which account this device is. Until now that token was written into
 * local storage by whoever set the device up, which meant it expired an hour
 * later and nothing could renew it. This module is the real thing: it signs in
 * against the project's Auth server (GoTrue), keeps the session, renews it
 * before it expires, and says plainly when it cannot.
 *
 * Three decisions live here:
 *
 * - The session is the device's identity. It is one JSON object in local storage
 *   (`load.sync.session`): the access token, the refresh token, the moment the
 *   access token stops being valid, and the account it belongs to. A reload reads
 *   it back and the app is signed in again without a password. The account id in
 *   it is also the name of the local database, so two accounts never share an
 *   outbox.
 * - Renewal happens before the deadline, not after a failure. A token with less
 *   than a minute left is renewed before it is used, so a sync that starts at
 *   minute 59 does not fail at minute 60. Renewals are single-flight: five
 *   callers arriving at once renew once, because a refresh token is spent when it
 *   is used and two parallel renewals would make the second one fail.
 * - Only the server can end a session. A renewal refused by the Auth server
 *   (the refresh token is spent, revoked, or the session was signed out
 *   elsewhere) clears the session and says `expired`. A network that is not there
 *   does not: the session stays, the operations stay queued, and the next attempt
 *   renews. Being offline for an hour must not sign anybody out.
 *
 * No service key is used or needed. The client carries the publishable (anon)
 * key, which is public by design, and the signed-in user's own token; row level
 * security is the boundary between accounts (supabase/migrations).
 */
import { DB_SUFFIX } from '../features';
import { DEFAULT_ENDPOINT } from './defaults';

/** Where the project is. Written once per device; not a secret. */
export type AuthEndpoint = {
    /** The project URL, for example http://127.0.0.1:54321 for the local stack. */
    url: string;
    /** The publishable (anon) key. Public by design; never a service key. */
    anonKey: string;
    /** Which environment this device is set up for: `local`, `staging`, `prod`. */
    env: string;
    /**
     * The OAuth provider id this project's Auth server has configured, for the
     * Google button. `google` unless a stack names its provider differently; it is
     * a property of the server, not a choice the person makes.
     */
    provider?: string;
};

/** The session, as this app keeps it. Tokens are the server's; the shape is ours. */
export type SyncSession = {
    accessToken: string;
    refreshToken: string;
    /** When the access token stops being accepted, in milliseconds since the epoch. */
    expiresAt: number;
    /** The account this session is for. Also the name of the local database. */
    userId: string;
    email: string | null;
};

export const ENDPOINT_KEY = 'load.sync.endpoint' + DB_SUFFIX;
export const SESSION_KEY = 'load.sync.session' + DB_SUFFIX;

/** How long before the deadline a token is renewed. */
export const REFRESH_SKEW_MS = 60_000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Storage = {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
    removeItem(key: string): void;
};

/** A refusal from the Auth server, with its own words kept for the log. */
export class AuthError extends Error {
    constructor(
        /** 0 when the server was never reached: that is a network failure, not a verdict. */
        readonly status: number,
        readonly code: string | null,
        message: string,
    ) {
        super(message);
        this.name = 'AuthError';
    }

    /** True when no answer came back at all, so the session is still good. */
    get offline(): boolean {
        return this.status === 0;
    }
}

/** The session is gone: either this device never had one, or the server ended it. */
export class SessionExpiredError extends AuthError {
    constructor(readonly reason: 'signed-out' | 'expired') {
        super(401, reason, reason === 'expired' ? 'the session expired; sign in again' : 'this device is not signed in');
        this.name = 'SessionExpiredError';
    }
}

/* ---------------- what the device keeps ---------------- */

function parse(raw: string | null): Record<string, unknown> | null {
    if (!raw) return null;
    try {
        const parsed = JSON.parse(raw) as unknown;
        return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
    } catch {
        return null;
    }
}

/**
 * The project this device syncs with.
 *
 * A device that has never been set up gets the distribution's default (defaults.ts),
 * which is how a new person reaches the Google button without pasting anything. A
 * device with its own record always wins, and the default is never written to
 * storage: an existing device's address and its records are left exactly as they are.
 */
export function readEndpoint(storage: Storage | null | undefined): AuthEndpoint | null {
    if (!storage) return DEFAULT_ENDPOINT;
    const parsed = parse(storage.getItem(ENDPOINT_KEY));
    if (!parsed) return DEFAULT_ENDPOINT;
    if (typeof parsed.url !== 'string' || !parsed.url) return null;
    const endpoint: AuthEndpoint = {
        url: parsed.url.replace(/\/+$/, ''),
        anonKey: typeof parsed.anonKey === 'string' ? parsed.anonKey : '',
        env: typeof parsed.env === 'string' && parsed.env ? parsed.env : 'local',
    };
    /* Named only when the record names it, so a device set up by hand reads back
       exactly what it was given. */
    if (typeof parsed.provider === 'string' && parsed.provider) endpoint.provider = parsed.provider;
    return endpoint;
}

export function writeEndpoint(storage: Storage, endpoint: AuthEndpoint): void {
    const record: Record<string, unknown> = { ...endpoint, url: endpoint.url.replace(/\/+$/, '') };
    /* An absent provider is `google`, which is what the app asks for; it is not
       written out, so a device set up by hand holds exactly what the person typed. */
    if (!endpoint.provider) delete record.provider;
    storage.setItem(ENDPOINT_KEY, JSON.stringify(record));
}

export function readSession(storage: Storage | null | undefined, endpointUrl = readEndpoint(storage)?.url): SyncSession | null {
    if (!storage) return null;
    const parsed = parse(storage.getItem(SESSION_KEY));
    if (!parsed) return null;
    /* Existing sessions had no endpoint field. New sign-ins and refreshes bind
       their credentials to the server that issued them. */
    if (parsed.endpointUrl !== undefined && parsed.endpointUrl !== endpointUrl) return null;
    const { accessToken, refreshToken, expiresAt, userId, email } = parsed;
    if (typeof accessToken !== 'string' || !accessToken) return null;
    if (typeof refreshToken !== 'string' || !refreshToken) return null;
    if (typeof expiresAt !== 'number' || !Number.isFinite(expiresAt)) return null;
    if (typeof userId !== 'string' || !UUID.test(userId)) return null;
    return { accessToken, refreshToken, expiresAt, userId, email: typeof email === 'string' ? email : null };
}

export function writeSession(storage: Storage, session: SyncSession, endpointUrl?: string): void {
    storage.setItem(SESSION_KEY, JSON.stringify({ ...session, endpointUrl }));
}

export function clearSession(storage: Storage): void {
    storage.removeItem(SESSION_KEY);
}

/* ---------------- the Auth server ---------------- */

const asString = (value: unknown): string | null => (typeof value === 'string' && value ? value : null);

/**
 * The answer to a successful grant, as the Auth server sends it: the token, when
 * it stops being valid (`expires_at` in seconds), the refresh token, and the user.
 * Returns null when the answer does not carry a session at all, which is what a
 * sign-up with e-mail confirmation switched on looks like.
 */
export function sessionFromTokenResponse(body: unknown, now = Date.now()): SyncSession | null {
    if (!body || typeof body !== 'object') return null;
    const b = body as Record<string, unknown>;
    const accessToken = asString(b.access_token);
    const refreshToken = asString(b.refresh_token);
    const user = b.user && typeof b.user === 'object' ? (b.user as Record<string, unknown>) : null;
    const userId = user ? asString(user.id) : null;
    if (!accessToken || !refreshToken || !userId) return null;
    const expiresIn = typeof b.expires_in === 'number' && Number.isFinite(b.expires_in) ? b.expires_in : 3600;
    const expiresAt = typeof b.expires_at === 'number' && Number.isFinite(b.expires_at)
        ? b.expires_at * 1000
        : now + expiresIn * 1000;
    return { accessToken, refreshToken, expiresAt, userId, email: user ? asString(user.email) : null };
}

function authError(status: number, text: string): AuthError {
    let code: string | null = null;
    let message = text.slice(0, 200);
    try {
        const body = JSON.parse(text) as Record<string, unknown>;
        code = asString(body.error_code) ?? asString(body.error);
        const msg = asString(body.msg) ?? asString(body.error_description) ?? asString(body.message);
        if (msg) message = msg;
    } catch {
        /* Not JSON: the body itself is the message. */
    }
    return new AuthError(status, code, `${status} ${message}`);
}

async function request(
    endpoint: AuthEndpoint,
    path: string,
    init: { method: string; body?: unknown; token?: string },
    fetchImpl: typeof fetch,
): Promise<Response> {
    const headers: Record<string, string> = {
        apikey: endpoint.anonKey,
        'Content-Type': 'application/json',
    };
    if (init.token) headers.Authorization = `Bearer ${init.token}`;
    try {
        return await fetchImpl(`${endpoint.url}/auth/v1/${path}`, {
            method: init.method,
            headers,
            body: init.body === undefined ? undefined : JSON.stringify(init.body),
        });
    } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        throw new AuthError(0, 'network', `could not reach the Auth server: ${message}`);
    }
}

async function grant(
    endpoint: AuthEndpoint,
    path: string,
    body: Record<string, unknown>,
    fetchImpl: typeof fetch,
    now: () => number,
): Promise<SyncSession> {
    const res = await request(endpoint, path, { method: 'POST', body }, fetchImpl);
    const text = await res.text();
    if (!res.ok) throw authError(res.status, text);
    let parsed: unknown = null;
    try {
        parsed = JSON.parse(text);
    } catch {
        throw new AuthError(res.status, 'not-json', 'the Auth server answered with something that is not JSON');
    }
    const session = sessionFromTokenResponse(parsed, now());
    if (!session) throw new AuthError(res.status, 'no-session', 'the Auth server accepted the request but returned no session');
    return session;
}

/** Email and password. Throws `AuthError` with the server's own reason when refused. */
export async function signIn(
    endpoint: AuthEndpoint,
    credentials: { email: string; password: string },
    fetchImpl: typeof fetch = fetch,
    now: () => number = Date.now,
): Promise<SyncSession> {
    return grant(endpoint, 'token?grant_type=password', { email: credentials.email, password: credentials.password }, fetchImpl, now);
}

/**
 * Creating an account. With e-mail confirmation switched on there is no session
 * yet, and the caller is told so instead of being handed a fake one.
 */
export async function signUp(
    endpoint: AuthEndpoint,
    credentials: { email: string; password: string },
    fetchImpl: typeof fetch = fetch,
    now: () => number = Date.now,
): Promise<{ session: SyncSession } | { needsConfirmation: true }> {
    const res = await request(endpoint, 'signup', { method: 'POST', body: credentials }, fetchImpl);
    const text = await res.text();
    if (!res.ok) throw authError(res.status, text);
    let parsed: unknown = null;
    try {
        parsed = JSON.parse(text);
    } catch {
        throw new AuthError(res.status, 'not-json', 'the Auth server answered with something that is not JSON');
    }
    const session = sessionFromTokenResponse(parsed, now());
    return session ? { session } : { needsConfirmation: true };
}

/** A fresh access token for an existing session. The refresh token is spent here. */
export async function refreshSession(
    endpoint: AuthEndpoint,
    session: SyncSession,
    fetchImpl: typeof fetch = fetch,
    now: () => number = Date.now,
): Promise<SyncSession> {
    return grant(endpoint, 'token?grant_type=refresh_token', { refresh_token: session.refreshToken }, fetchImpl, now);
}

/**
 * Ending the session on the server. Best effort by design: the device clears its
 * own copy whether or not this reaches the server, because a user who asked to
 * sign out must not stay signed in on the strength of a failed request.
 */
export async function signOut(
    endpoint: AuthEndpoint,
    session: SyncSession | null,
    fetchImpl: typeof fetch = fetch,
): Promise<void> {
    if (!session) return;
    try {
        await request(endpoint, 'logout', { method: 'POST', token: session.accessToken }, fetchImpl);
    } catch {
        /* Offline, or the token was already revoked: the local copy is what matters. */
    }
}

/** The session in storage is for a different account than the one this client was
 *  built for. Not a sign-out and not an expiry: another window signed out and signed
 *  in while this client was mid-flight, and the queue in hand belongs to the account
 *  that is no longer there. The session in storage is left exactly as it is: it is
 *  the other window's, and this one has no business clearing or overwriting it. */
export class SessionSwitchedError extends AuthError {
    constructor(readonly expectedUserId: string, readonly foundUserId: string) {
        super(401, 'switched', 'another account signed in on this device; this client stopped');
        this.name = 'SessionSwitchedError';
    }
}

/* ---------------- what the sync client asks for ---------------- */

export type TokenSource = {
    /** A token that is valid now, renewing first when it is close to expiring. */
    accessToken(): Promise<string>;
    /** A new token after the server refused the current one (401). */
    refresh(): Promise<string>;
    /** The session as it stands, without touching the network. */
    peek(): SyncSession | null;
};

/**
 * The token the sync client uses, bound to the account that opened the client.
 *
 * The session lives in one storage key that every window shares, so reading it is
 * ambient: the value under that key can become another account's between two
 * requests, and a client that only asks "is there a session?" will happily carry
 * one account's queue into another account's rows. This source therefore names the
 * account it was created for and refuses anything else, on every read and again
 * after every await, which is what closes the window where a sign-in lands while a
 * refresh is in the air.
 *
 * A different account is not a sign-out and not an expiry: the session is left
 * untouched, nothing is written, and the client is told to stop with
 * SessionSwitchedError.
 */
export function createTokenSource(options: {
    endpoint: AuthEndpoint;
    storage: Storage;
    /** The account this client works for. Every read must find this one. */
    userId: string;
    fetchImpl?: typeof fetch;
    now?: () => number;
    skewMs?: number;
}): TokenSource {
    const now = options.now ?? Date.now;
    const skew = options.skewMs ?? REFRESH_SKEW_MS;
    const doFetch = options.fetchImpl ?? fetch;
    let inflight: Promise<SyncSession> | null = null;

    /** The session for this client's account, or a refusal. Never writes, never clears. */
    const mine = (): SyncSession => {
        const live = readSession(options.storage, options.endpoint.url);
        if (!live) throw new SessionExpiredError('signed-out');
        if (live.userId !== options.userId) throw new SessionSwitchedError(options.userId, live.userId);
        return live;
    };

    const renew = (): Promise<SyncSession> => {
        if (inflight) return inflight;
        const run = (async (): Promise<SyncSession> => {
            const session = mine();
            try {
                const next = await refreshSession(options.endpoint, session, doFetch, now);
                /* The network call took time, and a sign-in can land inside it. Write
                   only if the session this refresh started from is still the one in
                   storage: otherwise the write would put this account's renewed token
                   over the other account's session. */
                const after = readSession(options.storage, options.endpoint.url);
                /* Signed out while the refresh was in the air is a sign-out, not a
                   switch: the person is signed out, and the store says so only for an
                   expired session, so this must not read as another account signing in. */
                if (!after) throw new SessionExpiredError('signed-out');
                if (after.userId !== options.userId) throw new SessionSwitchedError(options.userId, after.userId);
                if (after.accessToken !== session.accessToken) {
                    /* The same account, renewed by another tab while this one waited:
                       ordinary, and not a switch. Its session is newer than anything
                       this call produced, so it is returned as it is and nothing is
                       written over it. */
                    return after;
                }
                writeSession(options.storage, next, options.endpoint.url);
                return next;
            } catch (err) {
                /* A switched session is not this client's to end: the session in
                   storage belongs to the other window now, and clearing it here would
                   sign that account out. It leaves the storage alone and stops. */
                if (err instanceof SessionSwitchedError) throw err;
                /* The server's verdict ends the session; a network that is not there
                   does not, and the caller keeps its queue for the next attempt. */
                if (err instanceof AuthError && !err.offline && (err.status === 400 || err.status === 401 || err.status === 403)) {
                    /* Only the session this refresh started on may be cleared. The
                       answer arrived late and another window may have replaced the
                       stored session while it was in the air: clearing then would sign
                       out an account this tab never asked about. The rule is identity
                       first, then the exact tokens: a stored session for another
                       account stops this client, and a newer session for the same
                       account is kept too, because the tokens the server refused are
                       not the tokens it now holds. */
                    const live = readSession(options.storage, options.endpoint.url);
                    if (!live) throw new SessionExpiredError('signed-out');
                    if (live.userId !== session.userId) {
                        throw new SessionSwitchedError(session.userId, live.userId);
                    }
                    if (live.refreshToken !== session.refreshToken) {
                        /* The same account, with tokens another tab obtained while this
                           answer was in the air. Those are not the tokens the server
                           refused, so nothing is cleared and the live session is used. */
                        return live;
                    }
                    clearSession(options.storage);
                    throw new SessionExpiredError('expired');
                }
                throw err;
            }
        })();
        inflight = run;
        run.then(
            () => { inflight = null; },
            () => { inflight = null; },
        );
        return run;
    };

    return {
        /* Peek is the one read that does not throw: it answers "the session this
           client works for, if it is still here", and null for another account. */
        peek: () => {
            const live = readSession(options.storage, options.endpoint.url);
            return live && live.userId === options.userId ? live : null;
        },
        async accessToken() {
            const session = mine();
            if (session.expiresAt - now() > skew) return session.accessToken;
            return (await renew()).accessToken;
        },
        async refresh() {
            return (await renew()).accessToken;
        },
    };
}
