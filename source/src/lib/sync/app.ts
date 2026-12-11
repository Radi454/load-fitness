/* Wiring the sync engine into the app (contract §5, §6, §7).
 *
 * Three decisions live here, and none of them is about how any of this looks on
 * screen:
 *
 * - What goes up: a finished session, as one operation carrying its entries and
 *   the sets that were actually logged (decision 1: the open session and its timer
 *   stay on the device). The ids are the ones migrate.ts derives, so the same
 *   session has the same id on every device and uploading it twice is a duplicate
 *   rather than a second copy.
 * - What a pull does to the snapshot on screen: rows this account does not have yet
 *   are added. A session that is already here is left alone, because a difference
 *   between two copies needs the person's decision and that is not this module's
 *   call.
 * - When an operation is worth retrying: one that never reached the server (no
 *   network, a dropped connection) keeps its place in the outbox, so reconnecting
 *   drains it. One the server refused keeps its op id, its reason and stops there,
 *   so it is not retried forever.
 *
 * What is not wired, and why: templates, body, check-ins, cardio and settings have
 * no table in the first delivery, and deleting a session has a tombstone column but
 * no function that writes one. Both are listed in the pull request rather than
 * guessed at here.
 */

import { emptySnapshot } from '../storage';
import type { Session, Snapshot } from '../types';
import { SessionExpiredError } from './auth';
import type { AuthEndpoint, SyncSession, TokenSource } from './auth';
import { drainOutbox, pullOnce, requeueFailed } from './engine';
import type { Transport } from './engine';
import { commitUnit, openLocalDb, readMeta, readOutbox, readRows, writeMeta } from './local';
import type { OutboxOp, Row } from './local';
import { migrateSnapshot, sessionRowId } from './migrate';
import { HttpError, postgrestTransport } from './postgrest';

/** Where the app finds its server. Written by whoever signs the device in; absent means local only. */
export const SYNC_CONFIG_KEY = 'load.sync.config';

/** The tables the app pulls. The order does not matter; the id of each row does. */
export const PULL_TABLES = ['workout_sessions', 'workout_entries', 'workout_sets'];

const BOOTSTRAP_KEY = 'bootstrap_at';
const DEFAULT_ENV = 'local';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type SyncConfig = {
    /** The project URL, for example http://127.0.0.1:54321 for a local stack. */
    url: string;
    anonKey: string;
    /** The signed-in user's access token. */
    token: string;
    /** The account the local database belongs to, so two accounts never share an outbox. */
    userId: string;
    /** Which environment this device is set up for: `local`, `staging`, `prod`. */
    env: string;
};

/**
 * The sync settings for a signed-in device: where the server is, and which account
 * the local database belongs to. The token in it is the one the session carries
 * now; the client renews through `tokens`, so a long session does not depend on
 * this value still being valid when the next request goes out.
 */
export function syncConfigFromSession(endpoint: AuthEndpoint, session: SyncSession): SyncConfig {
    return {
        url: endpoint.url,
        anonKey: endpoint.anonKey,
        token: session.accessToken,
        userId: session.userId,
        env: endpoint.env,
    };
}

/** Reads the server settings, or null when this device has not been set up to sync. */
export function readSyncConfig(storage: { getItem(key: string): string | null } | null | undefined): SyncConfig | null {
    if (!storage) return null;
    const raw = storage.getItem(SYNC_CONFIG_KEY);
    if (!raw) return null;
    try {
        const parsed = JSON.parse(raw) as Partial<SyncConfig>;
        if (!parsed || typeof parsed !== 'object') return null;
        if (typeof parsed.url !== 'string' || !parsed.url) return null;
        if (typeof parsed.token !== 'string' || !parsed.token) return null;
        if (typeof parsed.userId !== 'string' || !UUID.test(parsed.userId)) return null;
        return {
            url: parsed.url,
            anonKey: typeof parsed.anonKey === 'string' ? parsed.anonKey : '',
            token: parsed.token,
            userId: parsed.userId,
            env: typeof parsed.env === 'string' && parsed.env ? parsed.env : DEFAULT_ENV,
        };
    } catch {
        return null;
    }
}

function newOpId(): string {
    const c = globalThis.crypto;
    if (c && typeof c.randomUUID === 'function') return c.randomUUID();
    const bytes = new Uint8Array(16);
    c.getRandomValues(bytes);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** What one finished session uploads: the operation, and the local rows it carries. */
export type SessionUnit = { op: OutboxOp; rows: Row[] };

/**
 * A finished session as one operation. Null when there is nothing to send: a
 * session still open, or one with no set actually logged, is not history.
 */
export function sessionUnit(session: Session, now = Date.now()): SessionUnit | null {
    const migration = migrateSnapshot({ ...emptySnapshot(), sessions: [session] });
    const row = migration.sessions[0];
    if (!row) return null;
    const entries = migration.entries.filter((e) => e.session_id === row.id);
    if (!entries.length) return null;

    const payload = {
        id: row.id,
        name: row.name,
        startedAt: row.started_at,
        endedAt: row.ended_at,
        planId: row.plan_id,
        planDay: row.plan_day,
        entries: entries.map((e) => ({
            id: e.id,
            exerciseId: e.exercise_id,
            position: e.position,
            targetLow: e.target_low,
            targetHigh: e.target_high,
            rest: e.rest,
            active: e.active,
            sets: migration.sets
                .filter((s) => s.entry_id === e.id)
                .map((s) => ({
                    id: s.id,
                    position: s.position,
                    reps: s.reps,
                    weight: s.weight,
                    rir: s.rir,
                    kind: s.kind,
                    done: true,
                    loggedAt: s.logged_at,
                })),
        })),
    };

    const rows: Row[] = [
        { table: 'workout_sessions', id: row.id, data: { ...row } },
        ...entries.map((e): Row => ({ table: 'workout_entries', id: e.id, data: { ...e } })),
        ...migration.sets.map((s): Row => ({ table: 'workout_sets', id: s.id, data: { ...s } })),
    ];

    return {
        op: {
            op_id: newOpId(),
            kind: 'insert',
            table: 'workout_sessions',
            row_id: row.id,
            payload,
            base_rev: null,
            created_at: now,
            attempts: 0,
            state: 'pending',
            last_error: null,
        },
        rows,
    };
}

/**
 * Deleting a finished session, as one operation (decided 10 December 2026: a delete
 * is an operation like the upload, not a client-side removal). The server keeps the
 * row and stamps `deleted_at`, so a device that was offline learns the session is
 * gone instead of pulling it back. No rows travel with it: the tombstone is the whole
 * change, and the entries and sets stay where they are.
 *
 * A delete is queued even for a session this device has not uploaded yet. The outbox
 * drains in order, so the upload goes first and the delete lands on the row it made;
 * if the session never reached the server, the server answers `duplicate` and nothing
 * was there to delete.
 */
export function deleteUnit(sessionId: string, now = Date.now()): SessionUnit {
    const id = sessionRowId(sessionId);
    return {
        op: {
            op_id: newOpId(),
            kind: 'delete',
            table: 'workout_sessions',
            row_id: id,
            payload: { id },
            base_rev: null,
            created_at: now,
            attempts: 0,
            state: 'pending',
            last_error: null,
        },
        rows: [],
    };
}

const num = (value: unknown, fallback = 0): number => {
    const n = typeof value === 'number' ? value : Number(value);
    return Number.isFinite(n) ? n : fallback;
};

/**
 * Turns pulled rows into sessions the app can show. Rows this account already has
 * are left as they are: two copies of the same session are a decision for the
 * person, not something a merge may settle silently.
 *
 * The one thing a pull settles is a delete: a tombstoned session row means the
 * session is gone, so the local copy goes too. Without this a device would keep
 * showing a workout the account deleted, because the row it already has is never
 * touched by the merge (decided 10 December 2026).
 */
export function mergePulled(
    snapshot: Snapshot,
    rows: Row[],
): { next: Snapshot; added: number; removed: number; changed: number } {
    const sessions = new Map<string, Record<string, unknown>>();
    const entries = new Map<string, Record<string, unknown>>();
    const sets = new Map<string, Record<string, unknown>>();
    const deleted = new Set<string>();
    for (const row of rows) {
        if (row.data.deleted_at) {
            if (row.table === 'workout_sessions') deleted.add(row.id);
            continue;
        }
        if (row.table === 'workout_sessions') sessions.set(row.id, row.data);
        else if (row.table === 'workout_entries') entries.set(row.id, row.data);
        else if (row.table === 'workout_sets') sets.set(row.id, row.data);
    }

    /* A session this device uploaded is stored under the app's own id, so a
       tombstone for either spelling has to match it. */
    const kept = deleted.size
        ? snapshot.sessions.filter((s) => !deleted.has(s.id) && !deleted.has(sessionRowId(s.id)))
        : snapshot.sessions;
    const removed = snapshot.sessions.length - kept.length;

    /* A session this device uploaded comes back under its server id, which is
       derived from the app's own id: both spellings mean "already here". */
    const known = new Set(snapshot.sessions.flatMap((s) => [s.id, sessionRowId(s.id)]));
    const added: Session[] = [];
    for (const [id, data] of sessions) {
        if (known.has(id)) continue;
        const own = [...entries.values()]
            .filter((e) => String(e.session_id) === id)
            .sort((a, b) => num(a.position) - num(b.position));
        const session: Session = {
            id,
            name: typeof data.name === 'string' ? data.name : '',
            at: num(data.started_at),
            entries: own.map((e) => ({
                exId: String(e.exercise_id),
                target: [num(e.target_low), num(e.target_high)] as [number, number],
                rest: num(e.rest),
                active: num(e.active),
                sets: [...sets.values()]
                    .filter((s) => String(s.entry_id) === String(e.id))
                    .sort((a, b) => num(a.position) - num(b.position))
                    .map((s) => ({
                        reps: num(s.reps),
                        weight: num(s.weight),
                        rir: num(s.rir),
                        at: num(s.logged_at),
                        done: true,
                        kind: s.kind === 'warmup' ? ('warmup' as const) : ('work' as const),
                    })),
            })),
        };
        if (typeof data.ended_at === 'number') session.end = data.ended_at;
        if (typeof data.plan_id === 'string') session.planId = data.plan_id;
        if (typeof data.plan_day === 'number') session.planDay = data.plan_day;
        /* A session row with no entry carrying a logged set is not history: skip it
           rather than showing an empty workout. */
        if (!session.entries.some((e) => e.sets.length)) continue;
        added.push(session);
    }

    /* A session this device already has can still be renamed elsewhere: the pulled
       row is the newer word for it, so the local copy takes that name. A rename is
       neither an add nor a remove, and the store applies a pull only when something
       changed, so it is counted here or the screen keeps the old name. */
    let changed = 0;
    const renamed = kept.map((session) => {
        const row = sessions.get(session.id) ?? sessions.get(sessionRowId(session.id));
        const name = row && typeof row.name === 'string' ? row.name : null;
        if (name === null || name === session.name) return session;
        changed += 1;
        return { ...session, name };
    });

    if (!added.length && !removed && !changed) return { next: snapshot, added: 0, removed: 0, changed: 0 };
    return {
        next: { ...snapshot, sessions: [...renamed, ...added].sort((a, b) => b.at - a.at) },
        added: added.length,
        removed,
        changed,
    };
}

/** What a sync pass could say about the session it ran on. */
export type SyncAuth = 'ok' | 'signed-out' | 'expired';

export type SyncErrorKind = 'auth' | 'policy' | 'data' | 'other';

/** A status the card can explain, from the status the server answered with. */
export function refusalKind(err: unknown): SyncErrorKind {
    const status = err instanceof HttpError ? err.status : 0;
    if (status === 401) return 'auth';
    if (status === 403) return 'policy';
    if (status === 400 || status === 409 || status === 422) return 'data';
    return 'other';
}

export type SyncOutcome = {
    /** Operations the server took. */
    pushed: number;
    /** Operations still waiting, including any that could not be sent. */
    pending: number;
    /**
     * Operations the server refused outright and that no pass will send again.
     * They are not in `pending`: a person has to change something and ask for them
     * to be retried. Reported so the screen can say so instead of showing a queue
     * that looks finished.
     */
    failed: number;
    /**
     * Why the server refused, in as much detail as the card is allowed to use. The
     * wire text itself goes to the console: a person reading the card needs a
     * sentence, and whoever is debugging needs the body.
     */
    errorKind?: SyncErrorKind;
    /** Every row this account has locally, ready for `mergePulled`. */
    rows: Row[];
    /** The reason the last operation stopped, when it was the server that refused it. */
    error: string | null;
    /**
     * Whether the pass had a session to run on. `expired` and `signed-out` are not
     * errors: nothing was sent, the queue kept its place, and the app asks the
     * person to sign in rather than telling them sync is broken.
     */
    auth: SyncAuth;
};

/**
 * One device's sync. It owns the account's local database, so nothing it does can
 * be sent under another account: the outbox lives inside that database (§5).
 */
export class SyncClient {
    private db: IDBDatabase | null = null;
    private readonly transport: Transport;

    /**
     * `tokens` is the session, when there is one. With it, every request carries a
     * token that is valid at that moment, a token that expired between two passes
     * is renewed and the request retried once, and a session the server ended stops
     * the pass instead of failing every operation in the queue.
     */
    constructor(
        readonly config: SyncConfig,
        private readonly factory: IDBFactory,
        fetchImpl?: typeof fetch,
        private readonly tokens?: TokenSource,
    ) {
        this.transport = postgrestTransport({
            url: config.url,
            anonKey: config.anonKey,
            accessToken: tokens ? () => tokens.accessToken() : config.token,
            refreshAccessToken: tokens ? () => tokens.refresh() : undefined,
            fetchImpl,
        });
    }

    /** The session this client is signed in with, for the screen that shows it. */
    session(): SyncSession | null {
        return this.tokens ? this.tokens.peek() : null;
    }

    async open(): Promise<void> {
        if (!this.db) this.db = await openLocalDb(this.factory, this.config.env, this.config.userId);
    }

    /**
     * Puts every operation the server refused back in the queue, so the next pass
     * sends it again under the same op id. Nothing else moves: what the server
     * already took stays settled, and an operation that is still pending is left
     * where it is.
     */
    async retryFailed(): Promise<number> {
        await this.open();
        return requeueFailed(this.need());
    }

    private need(): IDBDatabase {
        if (!this.db) throw new Error('sync client is not open');
        return this.db;
    }

    /**
     * The first delivery (§6): every finished session already on this device goes
     * up once. A marker keeps a reload from queueing them all again.
     */
    async bootstrap(snapshot: Snapshot): Promise<number> {
        await this.open();
        const db = this.need();
        if (await readMeta<number>(db, BOOTSTRAP_KEY)) return 0;
        const units = snapshot.sessions
            .map((s) => sessionUnit(s))
            .filter((u): u is SessionUnit => !!u);
        if (units.length) {
            await commitUnit(db, { rows: units.flatMap((u) => u.rows), ops: units.map((u) => u.op) });
        }
        await writeMeta(db, BOOTSTRAP_KEY, Date.now());
        return units.length;
    }

    /** A session the person just finished: on the queue before the UI says it is saved. */
    async enqueueSession(session: Session): Promise<boolean> {
        await this.open();
        const unit = sessionUnit(session);
        if (!unit) return false;
        await commitUnit(this.need(), { rows: unit.rows, ops: [unit.op] });
        return true;
    }

    /**
     * A session the person deleted: the tombstone is on the queue before the UI
     * stops showing it, so the other device learns about it on its next pull.
     */
    async deleteSession(sessionId: string): Promise<string> {
        await this.open();
        const unit = deleteUnit(sessionId);
        await commitUnit(this.need(), { rows: unit.rows, ops: [unit.op] });
        return unit.op.op_id;
    }

    /**
     * Drain the outbox, then pull one page. Offline, it does neither and says so:
     * the operations stay pending and the next attempt sends them in order.
     */
    async syncNow(): Promise<SyncOutcome> {
        await this.open();
        const db = this.need();
        const pendingNow = async () => (await readOutbox(db, 'pending')).length;
        const failedNow = async () => (await readOutbox(db, 'failed')).length;
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
            return { pushed: 0, pending: await pendingNow(), failed: await failedNow(), rows: [], error: null, auth: 'ok' };
        }
        if (this.tokens && !this.tokens.peek()) {
            /* Nothing to send under: the queue keeps its place until someone signs in. */
            return { pushed: 0, pending: await pendingNow(), failed: await failedNow(), rows: [], error: null, auth: 'signed-out' };
        }

        /* An operation the server never answered means the network is not there:
           the queue keeps it, and asking for a page would only fail the same way. */
        let unreachable = false;
        /* The refusal itself, kept so the card can say what kind it was rather than
           print the response body at a person. */
        let refusal: unknown = null;
        /* A session the server ended mid-drain: the operation stays queued, and the
           pass reports the session rather than a broken device. */
        let sessionGone: SyncAuth | null = null;
        const drained = await drainOutbox(db, this.transport, {
            retryable: (err) => {
                if (err instanceof SessionExpiredError) {
                    sessionGone = err.reason;
                    return true;
                }
                const retry = !(err instanceof HttpError);
                if (retry) unreachable = true;
                else refusal = err;
                return retry;
            },
        });
        const error = drained.stopped && drained.stopped.result === 'error' ? drained.stopped.error : null;
        const pending = await pendingNow();
        if (sessionGone) return { pushed: drained.sent, pending, failed: await failedNow(), rows: [], error: null, auth: sessionGone };
        if (unreachable) return { pushed: drained.sent, pending, failed: await failedNow(), rows: [], error: null, auth: 'ok' };
        /* The server refused an operation outright. Asking it for a page would be
           answered the same way, and the pass has something to report: the reason,
           and how many operations are now waiting on a person rather than on the
           network. Returning here is what keeps a wrong key from looking like a
           crash and losing the count. */
        if (error) {
            /* The body stays available, out of the way of the card. */
            if (typeof console !== 'undefined') console.warn('[sync] the server refused an operation:', error);
            return { pushed: drained.sent, pending, failed: await failedNow(), rows: [], error, errorKind: refusalKind(refusal), auth: 'ok' };
        }

        try {
            await pullOnce(db, this.transport, PULL_TABLES);
        } catch (err) {
            /* A session the server ended is not a broken device: say so, keep the
               queue, and let the next pass run after the person signs in again. */
            if (err instanceof SessionExpiredError) {
                return { pushed: drained.sent, pending, failed: await failedNow(), rows: [], error: null, auth: err.reason };
            }
            throw err;
        }
        const rows = [
            ...(await readRows(db, 'workout_sessions')),
            ...(await readRows(db, 'workout_entries')),
            ...(await readRows(db, 'workout_sets')),
        ];
        return { pushed: drained.sent, pending, failed: await failedNow(), rows, error, auth: 'ok' };
    }
}
