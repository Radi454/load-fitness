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
import { claimOp, failOp, isSending, keepPendingOp, readOps, releaseClaims, settleOp } from '../../features/nutrition/storage/outbox';
import type { FoodOp } from '../../features/nutrition/storage/outbox';
import { applyFoodPull, readFoodPullState } from '../../features/nutrition/storage/pull';
import type { PullApplied } from '../../features/nutrition/storage/pull';
import type { SyncConfig } from './app';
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
    /** The device could not reach the server: nothing was pulled. */
    unreachable: boolean;
    /** The reason the queue stopped, when the server refused an operation. */
    error: string | null;
};

export type FoodOutcome = FoodDrain & PullApplied & {
    /** Set when the pass did not run: no network, or no server. */
    skipped: 'offline' | 'unreachable' | null;
};

export class FoodSync {
    private db: IDBDatabase | null = null;
    private readonly transport: Transport;

    constructor(
        readonly config: SyncConfig,
        private readonly env?: IdbEnv,
        fetchImpl?: typeof fetch,
    ) {
        this.transport = postgrestTransport({
            url: config.url,
            anonKey: config.anonKey,
            accessToken: config.token,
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
            settle: (op, result) => settleOp(db, op, result),
            keepPending: (op, error) => keepPendingOp(db, op, error),
            fail: (op, error) => failOp(db, op, error),
            count: async () => (await readOps(db, 'pending')).filter(mine).length,
        };
    }

    /** Sends what is waiting, in the order it was made. */
    async drain(): Promise<FoodDrain> {
        await this.open();
        let unreachable = false;
        const report = await drainQueue(this.queue(), this.transport, {
            retryable: (err) => {
                const retry = !(err instanceof HttpError);
                if (retry) unreachable = true;
                return retry;
            },
        });
        const error = report.stopped
            ? report.stopped.result === 'error'
                ? report.stopped.error
                : String(report.stopped.result)
            : null;
        return { pushed: report.sent, pending: report.remaining, unreachable, error };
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
            return { pushed: 0, pending, unreachable: false, error: null, ...empty, skipped: 'offline' };
        }
        const drained = await this.drain();
        if (drained.unreachable) return { ...drained, ...empty, skipped: 'unreachable' };
        const applied = await this.pull();
        return { ...drained, ...applied, skipped: null };
    }
}
