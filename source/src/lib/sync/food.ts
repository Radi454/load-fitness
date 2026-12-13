/* The nutrition half of sync: what a logged meal does on its way to the server,
 * and what the server's copy does to this device (sync contract §5, §6).
 *
 * Three decisions live here:
 *
 * - Which rows travel, and through which function: `nutrition_entries` through
 *   `apply_food_op`, `nutrition_targets` through `apply_target_op`. Both take one
 *   operation with an op id, recorded on the server in the same transaction as
 *   the change, so a retry after a lost answer is a `duplicate` and never a second
 *   meal. `postgrest.ts` owns that mapping; this file owns what goes in it.
 * - Which operations may be sent as this account: only the ones stamped with the
 *   account this device is signed in as, and nothing else. A record with no owner
 *   is not this account's to send: a meal logged before anyone signed in stays in
 *   the signed-out scope and never uploads on its own. It moves only by an
 *   explicit transfer, which is not built yet.
 * - What a pull is worth to the screen: rows are added or replaced, tombstones
 *   remove, and the goal on screen follows the newest effective day. A row this
 *   device still has an operation for is left alone until that operation lands.
 *
 * The drain itself is the app's one policy (`drainQueue` in engine.ts), so the
 * food queue and the workout queue order and stop the same way.
 */
import { localDateKey } from '../../features/nutrition/contracts/log';
import { defaultIdbEnv, openNutritionDb } from '../../features/nutrition/storage/db';
import type { IdbEnv } from '../../features/nutrition/storage/db';
import { claimOp, failOp, isSending, keepPendingOp, readOps, releaseClaims, requeueFailedOps, settleOp } from '../../features/nutrition/storage/outbox';
import type { FoodOp } from '../../features/nutrition/storage/outbox';
import { applyFoodPull, readFoodPullState } from '../../features/nutrition/storage/pull';
import type { PullApplied } from '../../features/nutrition/storage/pull';
import type { SyncConfig } from './app';
import { SessionExpiredError } from './auth';
import type { TokenSource } from './auth';
import { drainQueue } from './engine';
import type { OutboxQueue, Transport } from './engine';
import { HttpError, postgrestTransport } from './postgrest';

/** The tables the food pull reads. The order does not matter; the id of each row does. */
export const FOOD_TABLES = ['nutrition_entries', 'nutrition_targets'];

export type FoodDrain = {
    /** Operations the server took. */
    pushed: number;
    /** Operations still waiting, including any that could not be sent. */
    pending: number;
    /** Operations the server refused outright and no pass will send again until a
     *  retry is asked for (retryFailed). They are not in `pending`. */
    failed: number;
    /** The device could not reach the server: nothing was pulled. */
    unreachable: boolean;
    /**
     * Whether the pass had a session to run on. `expired` and `signed-out` are not
     * refusals of the work: the queue kept its place and the screen asks the person
     * to sign in instead of saying sync is broken.
     */
    auth: FoodAuth;
    /** True when the queue stopped on an answer worth trying again: a lost
     *  connection, a server that is not ready, or a token the server would not take.
     *  The operations stay pending and the next pass sends them. */
    transient: boolean;
    /** The reason the queue stopped, when the server refused an operation. */
    error: string | null;
};

export type FoodAuth = 'ok' | 'signed-out' | 'expired';

export type FoodOutcome = FoodDrain & PullApplied & {
    /** Set when the pass did not run, or did not get as far as a pull. */
    skipped: 'offline' | 'unreachable' | 'signed-out' | null;
};

/** An answer that says "not now" rather than "not this": worth trying again. */
function temporary(status: number): boolean {
    return status === 408 || status === 425 || status === 429 || status >= 500;
}

export class FoodSync {
    private db: IDBDatabase | null = null;
    private readonly transport: Transport;
    /** The session both sync loops share, when this device has one. */
    private readonly tokens: TokenSource | null;

    constructor(
        readonly config: SyncConfig,
        private readonly env?: IdbEnv,
        fetchImpl?: typeof fetch,
        tokens?: TokenSource,
    ) {
        /* The account-bound token source the workout client was built with, so both
           loops carry a token that is valid now, renew it once after a 401, and
           never renew in parallel over one refresh token. A device that was set up
           before this has no source: it keeps the static token, and a 401 from it
           leaves the queue waiting instead of failing it (see `drain`). */
        const source = config.tokens ?? tokens ?? null;
        this.tokens = source;
        this.transport = postgrestTransport({
            url: config.url,
            anonKey: config.anonKey,
            accessToken: source ? () => source.accessToken() : config.token,
            refreshAccessToken: source ? () => source.refresh() : undefined,
            fetchImpl,
        });
    }

    async open(): Promise<void> {
        if (!this.db) this.db = await openNutritionDb(this.env ?? defaultIdbEnv());
    }

    /** Let go of the database this client opened. Called when the account behind it
     *  changes, so the previous account's database is not held open by a client that
     *  no longer speaks for it. */
    async close(): Promise<void> {
        const db = this.db;
        this.db = null;
        try { db?.close(); } catch { /* already closed */ }
    }

    private need(): IDBDatabase {
        if (!this.db) throw new Error('food sync is not open');
        return this.db;
    }

    /** The food outbox, seen as the account this device is signed in as. */
    private queue(): OutboxQueue<FoodOp> {
        const db = this.need();
        const owner = this.config.userId;
        /* Exactly this account's, never "or nobody's": a record with no owner must
           not go up under whichever account signs in first. */
        const mine = (op: FoodOp) => op.owner === owner;
        return {
            pending: async () => {
                const now = Date.now();
                const ops = (await readOps(db, 'pending')).filter(mine);
                /* An operation another pass has claimed is being sent by it: this
                   pass neither sends it again nor reads it as free. A claim older
                   than the claim window is a pass that died, and its operations are
                   released here so the next pass sends them. */
                const abandoned = ops.filter((op) => typeof op.sending === 'number' && !isSending(op, now));
                if (abandoned.length) await releaseClaims(db, abandoned);
                return ops.filter((op) => !isSending(op, now));
            },
            claim: (op) => claimOp(db, op),
            settle: async (op, result) => {
                /* The revision the server saved for this operation, when it says. A
                   lookup that fails changes nothing: the settlement still happens,
                   on the device's own arithmetic, and the next pull fills the rest in. */
                let rev: number | null = null;
                if (result === 'applied' && this.transport.revision) {
                    try {
                        rev = await this.transport.revision(op.op_id);
                    } catch {
                        rev = null;
                    }
                }
                return settleOp(db, op, result, rev);
            },
            keepPending: (op, error) => keepPendingOp(db, op, error),
            fail: (op, error) => failOp(db, op, error),
            count: async () => (await readOps(db, 'pending')).filter(mine).length,
        };
    }

    /** Sends what is waiting, in the order it was made. */
    async drain(): Promise<FoodDrain> {
        await this.open();
        let unreachable = false;
        let transient = false;
        let auth: FoodAuth = 'ok';
        const report = await drainQueue(this.queue(), this.transport, {
            retryable: (err) => {
                /* A session the server ended, or a token it will not take even after
                   the one renewal the transport does, is not the operation's fault:
                   the queue keeps its place and the pass says so. Failing the
                   operation here is what used to leave a meal refused forever with
                   no way back to the queue. */
                if (err instanceof SessionExpiredError) {
                    auth = err.reason;
                    transient = true;
                    return true;
                }
                if (err instanceof HttpError) {
                    if (err.status === 401) {
                        auth = 'expired';
                        transient = true;
                        return true;
                    }
                    if (temporary(err.status)) {
                        transient = true;
                        return true;
                    }
                    return false;
                }
                /* No answer at all: the device is not on the network. */
                unreachable = true;
                transient = true;
                return true;
            },
        });
        /* What the screen is told: a refusal (the operation is now failed and waits
           for a retry), or nothing at all when the answer was temporary and the
           operation is still queued. */
        const stopped = report.stopped;
        const error = !stopped
            ? null
            : stopped.result !== 'error'
                ? String(stopped.result)
                : transient
                    ? null
                    : stopped.error;
        return {
            pushed: report.sent,
            pending: report.remaining,
            failed: await this.failedCount(),
            unreachable,
            auth,
            transient,
            error,
        };
    }

    /** How many operations the server refused and that no pass will send again. */
    private async failedCount(): Promise<number> {
        const owner = this.config.userId;
        return (await readOps(this.need(), 'failed')).filter((op) => op.owner === owner).length;
    }

    /**
     * Puts every operation the server refused back in the queue, keeping its op id,
     * and says how many. This is the retry the screen offers after a refusal (a wrong
     * key, a policy that said no): nothing sends them by itself, by design, because a
     * refusal usually means something has to change first.
     */
    async retryFailed(): Promise<number> {
        await this.open();
        return requeueFailedOps(this.need());
    }

    /** One pull pass: every page below the watermark, written with the cursor they belong to. */
    async pull(): Promise<PullApplied> {
        await this.open();
        const db = this.need();
        /* A device that pulled before pages existed has a cursor that may have run
           past rows the server never sent, and nothing on the device can tell. It
           reads from zero once, and every pull after it resumes from the cursor. */
        const state = await readFoodPullState(db);
        const from = state.complete ? state.cursor : '0';
        const page = await this.transport.pull(from, FOOD_TABLES);
        if (BigInt(page.cursor) < BigInt(state.cursor)) {
            throw new Error(`food pull cursor went backwards: ${state.cursor} then ${page.cursor}`);
        }
        /* Every row this device still has an operation for keeps its local copy:
           the operation is the newer word, and the pull after it lands settles
           both. That includes a failed operation, whose conflict is the person's
           to settle - a pull must not quietly overwrite it. */
        const waiting = new Set((await readOps(db)).map((op) => op.row_id));
        return applyFoodPull(db, page.rows, page.cursor, { today: localDateKey(new Date()), waiting });
    }

    /**
     * Send, then pull. Offline it does neither and says so: the operations stay
     * pending and the next pass sends them in order.
     */
    async syncNow(): Promise<FoodOutcome> {
        const empty: PullApplied = { entries: 0, removed: 0, targets: 0, refused: [], targetChanged: false };
        await this.open();
        const db = this.need();
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
            /* Only this account's own operations: an operation with no owner is not
               a pending upload for this account, it is a write that was never
               queued. Counting it here told a signed-out log it was about to go up. */
            const pending = (await readOps(db, 'pending')).filter(
                (op) => op.owner === this.config.userId,
            ).length;
            return {
                pushed: 0, pending, failed: await this.failedCount(), unreachable: false,
                auth: 'ok', transient: false, error: null, ...empty, skipped: 'offline',
            };
        }
        if (this.tokens && !this.tokens.peek()) {
            /* Nothing to send under: the queue keeps its place until someone signs in. */
            const pending = (await readOps(db, 'pending')).filter(
                (op) => op.owner === this.config.userId,
            ).length;
            return {
                pushed: 0, pending, failed: await this.failedCount(), unreachable: false,
                auth: 'signed-out', transient: false, error: null, ...empty, skipped: 'signed-out',
            };
        }
        const drained = await this.drain();
        if (drained.unreachable) return { ...drained, ...empty, skipped: 'unreachable' };
        /* A refusal, a session that ended, or a server that is not ready: asking for
           a page would be answered the same way, and the next pass sends the queue.
           The operations are still there, which is what the screen reports. */
        if (drained.error || drained.auth !== 'ok' || drained.transient) {
            return { ...drained, ...empty, skipped: null };
        }
        const applied = await this.pull();
        return { ...drained, ...applied, skipped: null };
    }
}
