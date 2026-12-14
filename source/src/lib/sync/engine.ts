/* The two loops that move data: drain the outbox up to the server, and pull pages
 * down into the local database.
 *
 * What this file decides, and nothing more:
 * - the outbox is drained in the order the operations were made, one at a time,
 *   and the drain stops at the first answer that is not `applied` or `duplicate`.
 *   A later operation may depend on the one before it, so it must not overtake it,
 *   and an operation that hit a conflict needs the person's decision, not a retry.
 * - a pull page and the cursor that follows it are written together, so a crash
 *   cannot leave the cursor ahead of rows that were never stored.
 *
 * What it does not decide: which records sync, what a conflict looks like on
 * screen, and how a session goes up. Those live in the contract and the UI.
 */

import { applyPull, fail, keepPending, orderOps, readCursor, readOutbox, readPullState, settle } from './local';
import type { Ordered, OutboxOp, Row } from './local';

export type OpResult = 'applied' | 'duplicate' | 'conflict_rev' | 'conflict_deleted';

/** The server, as the engine needs it. Everything above this line is testable without one. */
export type Transport = {
    push(op: OutboxOp): Promise<OpResult>;
    pull(cursor: string, tables: string[]): Promise<{ rows: Row[]; cursor: string }>;
    /**
     * The revision the server saved for one operation, when the server records it
     * (`op_revision(op_id)`). Null when it has none: an operation it refused, or one
     * recorded before the server started keeping the revision. A device that is told
     * nothing falls back to its own arithmetic and then to the pull.
     */
    revision?(opId: string): Promise<number | null>;
};

export type DrainReport<Op = OutboxOp> = {
    sent: number;
    remaining: number;
    stopped: null | { op: Op; result: OpResult | 'error'; error: string | null };
};

/**
 * What to do with an operation the server never answered. The default is to fail
 * it, which is right for a caller that has no way to tell a lost connection from a
 * refused request. The app passes a test: an operation that did not reach the
 * server keeps its place in the queue, so reconnecting drains it.
 */
export type DrainOptions = { retryable?: (err: unknown) => boolean };

/**
 * Puts the operations a server refused back in line, keeping their op ids and their
 * attempt count. A 4xx is not a transient failure: the drain marks the operation
 * failed and stops, and `readOutbox('pending')` no longer returns it, so nothing
 * retries it by itself. That is the right default for a refusal that needs a person
 * (a wrong publishable key, a JWT secret that does not match between Auth and
 * PostgREST, a policy that refuses the row), and the wrong place to leave a device:
 * the fix is to change the setting and ask again. This is that ask.
 */
export async function requeueFailed(db: IDBDatabase): Promise<number> {
    const failed = await readOutbox(db, 'failed');
    for (const op of failed) await keepPending(db, op, op.last_error ?? 'retried by hand');
    return failed.length;
}

/** A queue of operations waiting for the server, wherever it lives: the workout
 *  outbox in the account's database, or the food outbox in the nutrition one. */
export type OutboxQueue<Op> = {
    /** The operations to send, oldest first. */
    pending(): Promise<Op[]>;
    /** Claims one operation for this drain before it is sent, when the queue keeps
     *  a claim: a write that lands while it is in the air must not rewrite it. */
    claim?(op: Op): Promise<void>;
    /** The server took it: drop it, and record what that means for the row. `rev` is
     *  the revision the server saved for it, when it says. */
    settle(op: Op, result: 'applied' | 'duplicate', rev?: number | null): Promise<void>;
    /** It never reached the server: keep it, with the reason. */
    keepPending(op: Op, error: string): Promise<void>;
    /** The server refused it: keep it as failed, with the reason. */
    fail(op: Op, error: string): Promise<void>;
    /** How many are still waiting. */
    count(): Promise<number>;
};

/**
 * Pushes what is pending, in order, and stops at the first thing a person has to
 * look at. One policy for every outbox in the app: an operation never overtakes
 * one made before it (a delete can depend on an insert), and a conflict is not
 * retried, because it needs the person's decision.
 */
export async function drainQueue<Op extends Ordered>(
    queue: OutboxQueue<Op>,
    transport: Transport,
    options: DrainOptions = {},
): Promise<DrainReport<Op>> {
    /* The order is not decided here. `orderOps` (local.ts) is its one definition, and
       every queue in the app sorts with it: the workout outbox on its read and on this
       drain, and the food outbox the same way. A second copy of the comparator is how
       this function lost the kind rank once already. */
    const pending = (await queue.pending()).sort(orderOps);
    let sent = 0;

    for (const op of pending) {
        /* Claimed before it is sent, so a write that lands while it is in the air
           sees it as frozen and queues its own change behind it instead of
           rewriting the payload the server is about to answer for. */
        if (queue.claim) await queue.claim(op);
        let result: OpResult;
        try {
            result = await transport.push(op as unknown as OutboxOp);
        } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            if (options.retryable && options.retryable(err)) await queue.keepPending(op, message);
            else await queue.fail(op, message);
            return { sent, remaining: await queue.count(), stopped: { op, result: 'error', error: message } };
        }

        if (result === 'applied' || result === 'duplicate') {
            await queue.settle(op, result);
            sent += 1;
            continue;
        }

        await queue.fail(op, result);
        return { sent, remaining: await queue.count(), stopped: { op, result, error: null } };
    }

    /* Asked, not assumed: a write that landed while this drain was sending has
       queued an operation behind it, and a report that says nothing is waiting is
       the reason the newer edit looked like it had gone up. */
    return { sent, remaining: await queue.count(), stopped: null };
}

/** The workout outbox, as the drain needs it. */
export function workoutQueue(db: IDBDatabase): OutboxQueue<OutboxOp> {
    return {
        pending: () => readOutbox(db, 'pending'),
        settle: (op) => settle(db, op),
        keepPending: (op, error) => keepPending(db, op, error),
        fail: (op, error) => fail(db, op, error),
        count: async () => (await readOutbox(db, 'pending')).length,
    };
}

/** Pushes what is pending, in order, and stops at the first thing a person has to look at. */
export async function drainOutbox(db: IDBDatabase, transport: Transport, options: DrainOptions = {}): Promise<DrainReport> {
    return drainQueue(workoutQueue(db), transport, options);
}

export type PullReport = { from: string; to: string; rows: number };

/** One pull pass down: every page below the watermark, and the cursor it belongs to. */
export async function pullOnce(db: IDBDatabase, transport: Transport, tables: string[]): Promise<PullReport> {
    /* A device that pulled before pages existed has a cursor that may have run
       past rows the server never sent, and nothing on the device can tell. It
       reads from zero once, and every pull after it resumes from the cursor. */
    const state = await readPullState(db);
    const from = state.complete ? state.cursor : '0';
    const page = await transport.pull(from, tables);
    if (BigInt(page.cursor) < BigInt(state.cursor)) {
        throw new Error(`pull cursor went backwards: ${state.cursor} then ${page.cursor}`);
    }
    const applied = await applyPull(db, page.rows, page.cursor);
    return { from, to: applied ? page.cursor : state.cursor, rows: applied ? page.rows.length : 0 };
}
