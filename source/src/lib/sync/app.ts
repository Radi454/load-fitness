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
import type { IntervalRound, SetLog, Session, Snapshot } from '../types';
import { SessionExpiredError } from './auth';
import type { AuthEndpoint, SyncSession, TokenSource } from './auth';
import { drainOutbox, pullOnce, requeueFailed } from './engine';
import type { Transport } from './engine';
import { commitUnit, openLocalDb, readOutbox, readRows } from './local';
import type { OutboxOp, Row } from './local';
import { migrateSnapshot, sessionRowId } from './migrate';
import { HttpError, postgrestTransport } from './postgrest';

/** The tables the app pulls. The order does not matter; the id of each row does. */
export const PULL_TABLES = ['workout_sessions', 'workout_entries', 'workout_sets', 'workout_rounds'];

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
    /**
     * The session, when this device has one. Both sync loops take it from here, and
     * it is the same instance the workout client was built with: a refresh token is
     * spent when it is used, so two loops renewing in parallel would make the second
     * renewal fail and sign the device out. With it, a request carries a token that
     * is valid at that moment and a 401 is renewed and retried once.
     */
    tokens?: TokenSource;
};

/**
 * The sync settings for a signed-in device: where the server is, and which account
 * the local database belongs to. The token in it is the one the session carries
 * now; the client renews through `tokens`, so a long session does not depend on
 * this value still being valid when the next request goes out.
 */
export function syncConfigFromSession(endpoint: AuthEndpoint, session: SyncSession, tokens?: TokenSource): SyncConfig {
    return {
        url: endpoint.url,
        anonKey: endpoint.anonKey,
        token: session.accessToken,
        userId: session.userId,
        env: endpoint.env,
        ...(tokens ? { tokens } : {}),
    };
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
 * session still open, or one that recorded neither a logged set nor an interval
 * round, is not history.
 *
 * An interval session has no logged set by design: a round carries no weight and no
 * reps, so its rounds are what it uploads. Before they travelled, a Tabata session
 * reached the account as a session with nothing in it, and the second device could
 * not show a single round.
 */
export function sessionUnit(session: Session, now = Date.now()): SessionUnit | null {
    const migration = migrateSnapshot({ ...emptySnapshot(), sessions: [session] });
    const row = migration.sessions[0];
    if (!row) return null;
    const entries = migration.entries.filter((e) => e.session_id === row.id);
    const rounds = migration.rounds.filter((r) => r.session_id === row.id);
    if (!entries.length && !rounds.length) return null;

    const payload = {
        id: row.id,
        name: row.name,
        startedAt: row.started_at,
        endedAt: row.ended_at,
        planId: row.plan_id,
        planDay: row.plan_day,
        mode: row.mode,
        workSec: row.work_sec,
        restSec: row.rest_sec,
        roundsPlanned: row.rounds_planned,
        roundTemplate: row.round_template,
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
                    startedAt: s.started_at,
                    finishedAt: s.finished_at,
                    restMs: s.rest_ms,
                })),
        })),
        rounds: rounds.map((r) => ({
            id: r.id,
            n: r.n,
            startedAt: r.started_at,
            finishedAt: r.finished_at,
            restMs: r.rest_ms,
            skipped: r.skipped,
        })),
    };

    const rows: Row[] = [
        { table: 'workout_sessions', id: row.id, data: { ...row } },
        ...entries.map((e): Row => ({ table: 'workout_entries', id: e.id, data: { ...e } })),
        ...migration.sets.map((s): Row => ({ table: 'workout_sets', id: s.id, data: { ...s } })),
        ...rounds.map((r): Row => ({ table: 'workout_rounds', id: r.id, data: { ...r } })),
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
 *
 * `gone` carries the row ids this device has already asked the server to delete and
 * that are still queued. A page that still holds the live row - pulled before the
 * delete drained, or after a delete the server refused - is not a reason to put the
 * session back on the screen: the person erased it, and the erase is what stands.
 */
export function mergePulled(
    snapshot: Snapshot,
    rows: Row[],
    gone: readonly string[] = [],
): { next: Snapshot; added: number; removed: number; changed: number } {
    const sessions = new Map<string, Record<string, unknown>>();
    const entries = new Map<string, Record<string, unknown>>();
    const sets = new Map<string, Record<string, unknown>>();
    const rounds = new Map<string, Record<string, unknown>>();
    /* `gone` is the rows this device already asked the server to delete: the erase
       stands, and a live row pulled before it drained does not put the session back. */
    const deleted = new Set<string>(gone);
    for (const row of rows) {
        if (row.data.deleted_at) {
            if (row.table === 'workout_sessions') deleted.add(row.id);
            continue;
        }
        if (row.table === 'workout_sessions') sessions.set(row.id, row.data);
        else if (row.table === 'workout_entries') entries.set(row.id, row.data);
        else if (row.table === 'workout_sets') sets.set(row.id, row.data);
        else if (row.table === 'workout_rounds') rounds.set(row.id, row.data);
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
        if (deleted.has(id) || known.has(id)) continue;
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
                    .map((s) => {
                        const set: SetLog = {
                            reps: num(s.reps),
                            weight: num(s.weight),
                            rir: num(s.rir),
                            at: num(s.logged_at),
                            done: true,
                            kind: s.kind === 'warmup' ? ('warmup' as const) : ('work' as const),
                        };
                        /* Only a set that was measured carries a duration: a null on the
                           server is the fast path saying so, not a zero. */
                        if (typeof s.started_at === 'number') set.startedAt = s.started_at;
                        if (typeof s.finished_at === 'number') set.finishedAt = s.finished_at;
                        if (typeof s.rest_ms === 'number') set.restMs = s.rest_ms;
                        return set;
                    }),
            })),
        };
        /* An interval session comes back with the rounds it ran and the plan it ran
           them against, and without them the second device had a workout with
           nothing in it. */
        const own_rounds = [...rounds.values()]
            .filter((r) => String(r.session_id) === id)
            .sort((a, b) => num(a.n) - num(b.n));
        if (data.mode === 'interval') {
            session.mode = 'interval';
            session.rounds = {
                workSec: num(data.work_sec),
                restSec: num(data.rest_sec),
                rounds: num(data.rounds_planned, own_rounds.length),
                ...(typeof data.round_template === 'string' ? { template: data.round_template as 'tabata' } : {}),
            };
            session.intervalLog = own_rounds.map((r) => {
                const round: IntervalRound = {
                    n: num(r.n),
                    startedAt: num(r.started_at),
                    finishedAt: num(r.finished_at),
                };
                if (typeof r.rest_ms === 'number') round.restMs = r.rest_ms;
                if (r.skipped === true) round.skipped = true;
                return round;
            });
        }
        if (typeof data.ended_at === 'number') session.end = data.ended_at;
        if (typeof data.plan_id === 'string') session.planId = data.plan_id;
        if (typeof data.plan_day === 'number') session.planDay = data.plan_day;
        /* A session row with neither a logged set nor a round is not history: skip it
           rather than showing an empty workout. */
        if (!session.entries.some((e) => e.sets.length) && !session.intervalLog?.length) continue;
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
    /**
     * Session rows this account has asked the server to delete and that are still
     * waiting (queued, or refused). A pull is merged with these so a row that has not
     * been deleted yet cannot bring a session the person erased back on the screen.
     */
    deleting?: string[];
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
        const db = this.need();
        /* A session this device recorded before anyone signed in has no row in the
           account's own store, because it was never uploaded. Queueing a delete for a
           row the account does not hold would be answered conflict_rev, which the
           drain treats as a stop: the queue would sit on it and every later operation
           would wait behind a session the server never had. Nothing to delete here
           means nothing to queue.

           The comparison is against the row id the server uses, which is derived from
           the app's own id: the app names its sessions `s-<time>-<random>`, and the
           row is keyed by a uuid. Comparing the app's id with the row id matched only
           for a session that already carried a uuid, so the delete for every session
           the app named itself was dropped in silence, and the next pull put the
           session back (fixed 13 December 2026). */
        const rowId = sessionRowId(sessionId);
        const rows = await readRows(db, 'workout_sessions');
        if (!rows.some((row) => row.id === rowId)) return '';
        const unit = deleteUnit(sessionId);
        await commitUnit(db, { rows: unit.rows, ops: [unit.op] });
        return unit.op.op_id;
    }

    /**
     * Erasing the training log on a signed-in device. Every session row the account
     * holds is queued as its own tombstone, and the local copies of those rows (the
     * sessions, their entries and their sets) are taken away in the same transaction,
     * so the next pull cannot put back a session this device just erased.
     *
     * A session this device recorded before anyone signed in has no row here: it was
     * never uploaded, and the local erase is the whole story for it.
     */
    async clearSessions(): Promise<{ queued: number; sessions: number }> {
        await this.open();
        const db = this.need();
        const sessions = await readRows(db, 'workout_sessions');
        const entries = await readRows(db, 'workout_entries');
        const sets = await readRows(db, 'workout_sets');
        if (!sessions.length) return { queued: 0, sessions: 0 };
        const now = Date.now();
        /* The rows are already keyed by the id the server uses, so the delete names
           them as they are: the derivation in deleteUnit leaves a uuid alone. */
        const ops = sessions.map((row) => deleteUnit(row.id, now).op);
        const drop = [...sessions, ...entries, ...sets].map((row) => ({ table: row.table, id: row.id }));
        await commitUnit(db, { ops, drop });
        return { queued: ops.length, sessions: sessions.length };
    }

    /**
     * The session rows this account has been asked to delete and the server has not
     * taken yet: queued, or refused and waiting for a person. A pull that still
     * carries one of them must not put the session back on the screen, which is what
     * `mergePulled` does with these ids.
     */
    async deletingRows(): Promise<string[]> {
        await this.open();
        const ops = await readOutbox(this.need());
        return [...new Set(ops.filter((op) => op.kind === 'delete' && op.table === 'workout_sessions').map((op) => op.row_id))];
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
        /* Every table a pull writes, or a row can be on the device and invisible to the
           merge: the rounds were stored and left out of this list, so an interval
           session arrived as a session with nothing in it. */
        const rows = [
            ...(await readRows(db, 'workout_sessions')),
            ...(await readRows(db, 'workout_entries')),
            ...(await readRows(db, 'workout_sets')),
            ...(await readRows(db, 'workout_rounds')),
        ];
        return { pushed: drained.sent, pending, failed: await failedNow(), rows, deleting: await this.deletingRows(), error, auth: 'ok' };
    }
}
