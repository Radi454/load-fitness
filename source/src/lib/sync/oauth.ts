/* Signing in with Google, on a site that moves to a new address with every build.
 *
 * The flow is Supabase's OAuth with PKCE, which means three things have to line up
 * and nothing else:
 *
 * - The browser keeps a secret (the code verifier) and sends only its SHA-256 (the
 *   challenge) through the Auth server to Google. The code that comes back is worth
 *   nothing without the secret, so a code that leaks out of a URL cannot be traded
 *   for a session by anyone else.
 * - The browser comes back to a URL the project has approved. On GitHub Pages the
 *   app lives in a different directory for every commit, so the redirect is the
 *   directory the person is standing in (see callbackUrl below) and the project
 *   approves that directory with one wildcard entry, not one per build.
 * - The code is spent on the way back, in the same page, and the URL is cleaned
 *   before anything else runs so a reload cannot replay it.
 *
 * Nothing here decides who is signed in: it produces a session, and the store puts
 * it through the same door a password sign-in uses (store.tsx, adoptSession).
 *
 * No secret of any kind is in this file. The client id and secret live in the
 * project's provider configuration, which the person who owns the project sets.
 */
import { DB_SUFFIX } from '../features';
import { AuthError, sessionFromTokenResponse } from './auth';
import type { AuthEndpoint, SyncSession } from './auth';

/** Where the verifier and the URL it was made for wait between the two legs. */
export const PENDING_KEY = 'load.sync.oauth.pending' + DB_SUFFIX;

/** A callback older than this is not this sign-in: the Auth server's own flow state
 *  expires long before, and a tab restored from a week-old session is not a sign-in
 *  the person just made. */
export const CALLBACK_MAX_AGE_MS = 10 * 60_000;

/** The provider id the app asks for. A device pointed at a stack that names its
 *  provider something else records that name with the endpoint (auth.ts). */
export const GOOGLE = 'google';

/** What the browser keeps between the two legs. */
export type OAuthPending = {
    /** The secret whose hash went to the Auth server. Never leaves this browser. */
    verifier: string;
    /** The provider id this started with, so a callback cannot land on another one. */
    provider: string;
    /** The URL the code was asked to come back to. The code is only spent here. */
    redirectTo: string;
    /** When the first leg started, in milliseconds since the epoch. */
    startedAt: number;
};

/** The callback as the URL carries it, before anything is exchanged. */
export type OAuthCallback =
    | { kind: 'code'; code: string }
    | { kind: 'cancelled'; reason: string }
    | { kind: 'refused'; reason: string };

/** What a finished callback amounts to. */
export type OAuthResult =
    | { kind: 'session'; session: SyncSession }
    | { kind: 'cancelled' }
    | { kind: 'stale'; reason: string }
    | { kind: 'refused'; error: AuthError };

type Storage = {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
    removeItem(key: string): void;
};

/* ---------------- the secret and its hash ---------------- */

const B64URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/** base64url without padding, the only encoding RFC 7636 allows for a verifier. */
export function base64url(bytes: Uint8Array): string {
    let out = '';
    let i = 0;
    for (; i + 2 < bytes.length; i += 3) {
        const n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
        out += B64URL[(n >> 18) & 63] + B64URL[(n >> 12) & 63] + B64URL[(n >> 6) & 63] + B64URL[n & 63];
    }
    const left = bytes.length - i;
    if (left === 1) {
        const n = bytes[i] << 16;
        out += B64URL[(n >> 18) & 63] + B64URL[(n >> 12) & 63];
    } else if (left === 2) {
        const n = (bytes[i] << 16) | (bytes[i + 1] << 8);
        out += B64URL[(n >> 18) & 63] + B64URL[(n >> 12) & 63] + B64URL[(n >> 6) & 63];
    }
    return out;
}

/** 32 random bytes as base64url: 43 characters, the length RFC 7636 asks for. */
export function createVerifier(random: (n: number) => Uint8Array = randomBytes): string {
    return base64url(random(32));
}

function randomBytes(n: number): Uint8Array {
    const bytes = new Uint8Array(n);
    globalThis.crypto.getRandomValues(bytes);
    return bytes;
}

/** S256: the challenge is the SHA-256 of the verifier, base64url encoded. */
export async function challengeFor(verifier: string): Promise<string> {
    const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
    return base64url(new Uint8Array(digest));
}

/* ---------------- where the code comes back to ---------------- */

/**
 * The directory the app is being served from, which is where a code may land.
 *
 * GitHub Pages gives every build its own directory: `/load-fitness-preview/<sha>/`
 * for a preview and `/load-fitness/` for the release. The directory is the unit the
 * project approves (one wildcard entry covers every preview), and it is also the
 * only place the verifier this browser holds is available: storage belongs to the
 * origin, but the build that started the sign-in is the build that must finish it,
 * because that is the code that knows how to keep a session.
 *
 * Everything after the path is dropped: the query is what carried the last code, and
 * the fragment is never sent to a server.
 */
export function callbackUrl(pathname: string): string {
    let path = pathname || '/';
    if (path.endsWith('/index.html')) path = path.slice(0, -'index.html'.length);
    if (!path.endsWith('/')) path = `${path}/`;
    return path;
}

/** The absolute address a code may come back to, for this page. */
export function callbackFromLocation(location: { origin: string; pathname: string }): string {
    return `${location.origin}${callbackUrl(location.pathname)}`;
}

/* ---------------- the first leg ---------------- */

/**
 * The URL that starts the sign-in, and the record that will judge the way back.
 *
 * The record is written before the browser leaves. Without it the callback cannot
 * tell a code it asked for from one that arrived from somewhere else, and there is
 * no verifier to spend the code with.
 */
export async function startSignIn(options: {
    endpoint: AuthEndpoint;
    storage: Storage;
    location: { origin: string; pathname: string };
    provider?: string;
    now?: () => number;
    random?: (n: number) => Uint8Array;
}): Promise<{ url: string; pending: OAuthPending }> {
    const provider = options.provider ?? options.endpoint.provider ?? GOOGLE;
    const redirectTo = callbackFromLocation(options.location);
    const verifier = createVerifier(options.random);
    const challenge = await challengeFor(verifier);
    const pending: OAuthPending = {
        verifier,
        provider,
        redirectTo,
        startedAt: (options.now ?? Date.now)(),
    };
    options.storage.setItem(PENDING_KEY, JSON.stringify(pending));
    const query = new URLSearchParams({
        provider,
        redirect_to: redirectTo,
        code_challenge: challenge,
        code_challenge_method: 's256',
    });
    return { url: `${options.endpoint.url}/auth/v1/authorize?${query.toString()}`, pending };
}

/* ---------------- the way back ---------------- */

const OAUTH_PARAMS = ['code', 'state', 'error', 'error_code', 'error_description'];

/** The callback the URL carries, or null when this is an ordinary page load. */
export function readCallback(search: string): OAuthCallback | null {
    const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
    const code = params.get('code');
    const error = params.get('error');
    if (code) return { kind: 'code', code };
    if (error) {
        const description = params.get('error_description') ?? params.get('error_code') ?? '';
        /* Google's own word for "the person closed the window or pressed cancel". */
        if (error === 'access_denied') return { kind: 'cancelled', reason: description || error };
        return { kind: 'refused', reason: description ? `${error}: ${description}` : error };
    }
    return null;
}

/**
 * The same URL with the OAuth parameters taken out, so a reload of this page is an
 * ordinary load: a code is spent once, and a page that still carries it invites a
 * second attempt that can only fail.
 */
export function withoutCallback(href: string): string {
    const url = new URL(href);
    for (const name of OAUTH_PARAMS) url.searchParams.delete(name);
    return `${url.pathname}${url.search}${url.hash}`;
}

export function readPending(storage: Storage | null | undefined): OAuthPending | null {
    if (!storage) return null;
    let raw: string | null = null;
    try {
        raw = storage.getItem(PENDING_KEY);
    } catch {
        return null;
    }
    if (!raw) return null;
    try {
        const parsed = JSON.parse(raw) as Record<string, unknown>;
        const { verifier, provider, redirectTo, startedAt } = parsed;
        if (typeof verifier !== 'string' || !verifier) return null;
        if (typeof provider !== 'string' || !provider) return null;
        if (typeof redirectTo !== 'string' || !redirectTo) return null;
        if (typeof startedAt !== 'number' || !Number.isFinite(startedAt)) return null;
        return { verifier, provider, redirectTo, startedAt };
    } catch {
        return null;
    }
}

export function clearPending(storage: Storage): void {
    storage.removeItem(PENDING_KEY);
}

/** Why a callback cannot be spent, or null when it can. */
export function pendingRefusal(
    pending: OAuthPending | null,
    options: { redirectTo: string; provider?: string; now?: () => number },
): string | null {
    if (!pending) return 'no sign-in is waiting in this browser';
    if (pending.redirectTo !== options.redirectTo) return 'the code came back to a different address than the one it was asked for';
    if (options.provider && pending.provider !== options.provider) return 'the code came back for a different provider';
    const age = (options.now ?? Date.now)() - pending.startedAt;
    if (age > CALLBACK_MAX_AGE_MS) return 'the sign-in is older than this app will spend';
    return null;
}

/** Trading the code for a session. The verifier is what makes the code worth
 *  anything, and it is spent here, once. */
export async function exchangeCode(
    endpoint: AuthEndpoint,
    grant: { code: string; verifier: string },
    fetchImpl: typeof fetch = fetch,
    now: () => number = Date.now,
): Promise<SyncSession> {
    let res: Response;
    try {
        res = await fetchImpl(`${endpoint.url}/auth/v1/token?grant_type=pkce`, {
            method: 'POST',
            headers: { apikey: endpoint.anonKey, 'Content-Type': 'application/json' },
            body: JSON.stringify({ auth_code: grant.code, code_verifier: grant.verifier }),
        });
    } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        throw new AuthError(0, 'network', `could not reach the Auth server: ${message}`);
    }
    const text = await res.text();
    if (!res.ok) {
        let code: string | null = null;
        let message = text.slice(0, 200);
        try {
            const body = JSON.parse(text) as Record<string, unknown>;
            const raw = body.error_code ?? body.error;
            code = typeof raw === 'string' ? raw : null;
            const msg = body.msg ?? body.message ?? body.error_description;
            if (typeof msg === 'string' && msg) message = msg;
        } catch {
            /* Not JSON: the body itself is the message. */
        }
        throw new AuthError(res.status, code, `${res.status} ${message}`);
    }
    let parsed: unknown = null;
    try {
        parsed = JSON.parse(text);
    } catch {
        throw new AuthError(res.status, 'not-json', 'the Auth server answered with something that is not JSON');
    }
    const session = sessionFromTokenResponse(parsed, now());
    if (!session) throw new AuthError(res.status, 'no-session', 'the Auth server accepted the code but returned no session');
    return session;
}

/** The two refusal codes the Auth server uses for a code it will not spend. */
const STALE_CODES = ['flow_state_not_found', 'flow_state_expired', 'flow_state_already_used'];

export function isStaleCode(err: AuthError): boolean {
    return err.code !== null && STALE_CODES.includes(err.code);
}

/**
 * The whole way back: the code in the URL, the record this browser kept, and the
 * session the Auth server issues for them.
 *
 * Nothing is written to storage here. The caller hands the session to the store,
 * which puts it through the same door a password sign-in uses, so an account signed
 * in with Google and one signed in with a password cannot end up on two paths.
 */
export async function completeSignIn(options: {
    endpoint: AuthEndpoint;
    storage: Storage;
    search: string;
    location: { origin: string; pathname: string };
    provider?: string;
    fetchImpl?: typeof fetch;
    now?: () => number;
}): Promise<OAuthResult | null> {
    const callback = readCallback(options.search);
    if (!callback) return null;
    const provider = options.provider ?? options.endpoint.provider ?? GOOGLE;
    const pending = readPending(options.storage);
    const redirectTo = callbackFromLocation(options.location);
    if (callback.kind === 'cancelled') {
        clearPending(options.storage);
        return { kind: 'cancelled' };
    }
    if (callback.kind === 'refused') {
        clearPending(options.storage);
        return { kind: 'refused', error: new AuthError(400, 'provider', callback.reason) };
    }
    const refusal = pendingRefusal(pending, { redirectTo, provider, now: options.now });
    if (refusal) {
        /* A code with no record to spend it against is not this browser's sign-in:
           a reload of a spent callback, a link from another device, or a code the
           project redirected somewhere it was not asked for. Nothing is sent, and
           the record (if any) is left for the attempt that owns it. */
        return { kind: 'stale', reason: refusal };
    }
    try {
        const session = await exchangeCode(
            options.endpoint,
            { code: callback.code, verifier: pending!.verifier },
            options.fetchImpl ?? fetch,
            options.now ?? Date.now,
        );
        clearPending(options.storage);
        return { kind: 'session', session };
    } catch (err) {
        if (err instanceof AuthError && isStaleCode(err)) {
            clearPending(options.storage);
            return { kind: 'stale', reason: err.message };
        }
        if (err instanceof AuthError) return { kind: 'refused', error: err };
        throw err;
    }
}
