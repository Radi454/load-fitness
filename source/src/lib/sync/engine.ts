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

import { applyPull, fail, keepPending, readCursor, readOutbox, settle } from './local';
import type { OutboxOp, Row } from './local';

export type OpResult = 'applied' | 'duplicate' | 'conflict_rev' | 'conflict_deleted';

/** The server, as the engine needs it. Everything above this line is testable without one. */
export type Transport = {
    push(op: OutboxOp): Promise<OpResult>;
    pull(cursor: string, tables: string[]): Promise<{ rows: Row[]; cursor: string }>;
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

/** A queue of operations waiting for the server, wherever it lives: the workout
 *  outbox in the account's database, or the food outbox in the nutrition one. */
export type OutboxQueue<Op> = {
    /** The operations to send, oldest first. */
    pending(): Promise<Op[]>;
    /** The server took it: drop it, and record what that means for the row. */
    settle(op: Op, result: 'applied' | 'duplicate'): Promise<void>;
    /** It never reached the server: keep it, with the reason. */
    keepPending(op: Op, error: string): Promise<void>;
    /** The server refused it: keep it as failed, with the reason. */
    fail(op: Op, error: string): Promise<void>;
    /** How many are still waiting. */
    count(): Promise<number>;
};

type Ordered = { op_id: string; created_at: number; seq?: number };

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
    /* The store keys the outbox by op id, so reading it back does not give the order the
       operations were made in. `created_at` is when the operation was made; `seq`, stamped
       when it was written, breaks ties between two made in the same millisecond. Sorting
       here is what makes the rule above true: an operation never overtakes one made before
       it. Without it, two operations written in the same millisecond go out in op-id
       order, which is random, and a delete can reach the server before the insert it
       depends on. */
    const pending = (await queue.pending()).sort(
        (a, b) =>
            a.created_at - b.created_at ||
            (a.seq ?? 0) - (b.seq ?? 0) ||
            (a.op_id < b.op_id ? -1 : a.op_id > b.op_id ? 1 : 0),
    );
    let sent = 0;

    for (const op of pending) {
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

    return { sent, remaining: 0, stopped: null };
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

/** One page down. The cursor only moves forward, and only with the rows it belongs to. */
export async function pullOnce(db: IDBDatabase, transport: Transport, tables: string[]): Promise<PullReport> {
    const from = (await readCursor(db)) || '0';
    const page = await transport.pull(from, tables);
    if (BigInt(page.cursor) < BigInt(from)) {
        throw new Error(`pull cursor went backwards: ${from} then ${page.cursor}`);
    }
    await applyPull(db, page.rows, page.cursor);
    return { from, to: page.cursor, rows: page.rows.length };
}
