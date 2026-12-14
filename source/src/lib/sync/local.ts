/* The local database (contract §5).
 *
 * One IndexedDB per account and environment, so a pending operation can never be
 * sent under another account: the outbox lives inside the account's own
 * database. The outbox is in the same database and the same transaction boundary
 * as the write it belongs to, so a change and the operation that carries it land
 * together or not at all. A failed operation keeps its op id, so retrying it
 * cannot apply twice.
 *
 * This module owns only that: the rows, the outbox, and the two ways an
 * operation ends. What a conflict means on screen, and which records sync in the
 * first delivery, are decided elsewhere.
 */

import { DB_SUFFIX } from '../features';

export const SCHEMA_VERSION = 1;

export const STORES = { records: 'records', outbox: 'outbox', meta: 'meta' } as const;

export type OpKind = 'insert' | 'update' | 'delete';
export type OpState = 'pending' | 'failed';

export type Row = { table: string; id: string; data: Record<string, unknown> };

export type OutboxOp = {
    op_id: string;
    kind: OpKind;
    table: string;
    row_id: string;
    payload: Record<string, unknown>;
    base_rev: number | null;
    created_at: number;
    /** Where the operation sits in the queue, stamped when it is written. Two operations
     *  made in the same millisecond still have an order, and the drain follows it. */
    seq?: number;
    attempts: number;
    state: OpState;
    last_error: string | null;
};

/** What one user action writes: the rows it changes, the rows it takes away, and the
 *  operations that carry them. `drop` exists for the one action that removes local
 *  rows on purpose, erasing the training log: a row left behind is a session the next
 *  pull puts back on the screen. */
export type Unit = { rows?: Row[]; ops?: OutboxOp[]; drop?: { table: string; id: string }[] };

/** `load-<env>-<accountId>`, as §5 names it. */
export function localDbName(env: string, accountId: string): string {
    return `load-${env}-${accountId}${DB_SUFFIX}`;
}

export function openLocalDb(factory: IDBFactory, env: string, accountId: string): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
        const req = factory.open(localDbName(env, accountId), SCHEMA_VERSION);
        req.onupgradeneeded = () => {
            const db = req.result;
            if (!db.objectStoreNames.contains(STORES.records)) {
                db.createObjectStore(STORES.records, { keyPath: ['table', 'id'] });
            }
            if (!db.objectStoreNames.contains(STORES.outbox)) {
                const outbox = db.createObjectStore(STORES.outbox, { keyPath: 'op_id' });
                outbox.createIndex('state', 'state');
            }
            if (!db.objectStoreNames.contains(STORES.meta)) {
                db.createObjectStore(STORES.meta);
            }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error || new Error('local-open-failed'));
        req.onblocked = () => reject(new Error('local-open-blocked'));
    });
}

/**
 * Writes the rows and the operations in one transaction. Either both land or
 * neither does: a rejected promise means the database is unchanged.
 */
export function commitUnit(db: IDBDatabase, unit: Unit): Promise<void> {
    return new Promise((resolve, reject) => {
        const tx = db.transaction([STORES.records, STORES.outbox, STORES.meta], 'readwrite');
        let failure: Error | null = null;
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(failure || tx.error || new Error('local-write-failed'));
        tx.onabort = () => reject(failure || tx.error || new Error('local-write-aborted'));
        try {
            const records = tx.objectStore(STORES.records);
            for (const row of unit.rows || []) records.put(row);
            for (const gone of unit.drop || []) records.delete([gone.table, gone.id]);

            /* The queue's own order: a counter in the same transaction, so two operations
               written in the same millisecond still know which came first. */
            const outbox = tx.objectStore(STORES.outbox);
            const meta = tx.objectStore(STORES.meta);
            const ops = unit.ops || [];
            const counter = meta.get(SEQ_KEY);
            counter.onsuccess = () => {
                let next = Number(counter.result) || 0;
                for (const op of ops) {
                    next += 1;
                    outbox.put({ ...op, seq: op.seq ?? next });
                }
                if (ops.length) meta.put(next, SEQ_KEY);
            };
        } catch (err) {
            failure = err instanceof Error ? err : new Error(String(err));
            tx.abort();
        }
    });
}

/**
 * The operation landed on the server: drop it from the outbox and record what
 * the server made of the row, in one transaction.
 */
export function settle(db: IDBDatabase, op: OutboxOp, rev: number | null = null): Promise<void> {
    return new Promise((resolve, reject) => {
        const tx = db.transaction([STORES.records, STORES.outbox], 'readwrite');
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error || new Error('local-settle-failed'));
        tx.onabort = () => reject(tx.error || new Error('local-settle-aborted'));
        tx.objectStore(STORES.outbox).delete(op.op_id);
        const records = tx.objectStore(STORES.records);
        const req = records.get([op.table, op.row_id]);
        req.onsuccess = () => {
            const row = req.result as Row | undefined;
            if (!row) return;
            const data: Record<string, unknown> = { ...row.data, synced_at: Date.now() };
            /* The write functions do not return the new revision, so a settle that
               has no revision to record must not blank the one already stored: the
               next pull brings it. */
            if (typeof rev === 'number') data.rev = rev;
            records.put({ ...row, data });
        };
    });
}

/**
 * The operation did not reach the server (no network, a dropped connection). It
 * stays pending, so the next drain sends it again; the op id is unchanged, so a
 * retry after a lost answer is still a duplicate and not a second copy.
 */
export function keepPending(db: IDBDatabase, op: OutboxOp, error: string): Promise<void> {
    return new Promise((resolve, reject) => {
        const tx = db.transaction(STORES.outbox, 'readwrite');
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error || new Error('local-keep-failed'));
        tx.onabort = () => reject(tx.error || new Error('local-keep-aborted'));
        tx.objectStore(STORES.outbox).put({ ...op, state: 'pending', attempts: op.attempts + 1, last_error: error });
    });
}

/** The operation failed: it keeps its op id, gains an attempt and the reason. */
export function fail(db: IDBDatabase, op: OutboxOp, error: string): Promise<void> {
    return new Promise((resolve, reject) => {
        const tx = db.transaction(STORES.outbox, 'readwrite');
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error || new Error('local-fail-failed'));
        tx.onabort = () => reject(tx.error || new Error('local-fail-aborted'));
        tx.objectStore(STORES.outbox).put({ ...op, state: 'failed', attempts: op.attempts + 1, last_error: error });
    });
}

function readAll<T>(db: IDBDatabase, store: string): Promise<T[]> {
    return new Promise((resolve, reject) => {
        const tx = db.transaction(store, 'readonly');
        const req = tx.objectStore(store).getAll();
        req.onsuccess = () => resolve(req.result as T[]);
        req.onerror = () => reject(req.error || new Error('local-read-failed'));
    });
}

/** The outbox in the order the operations were made, optionally only one state. */
/** Which of two operations in the same millisecond comes first when neither carries a
 *  counter: a row is created before it is changed and changed before it is removed, the
 *  only order that cannot send a delete for a row the server does not have.
 *  A legacy pair that deletes a row and then re-creates that same row id inside the same
 *  millisecond would resolve create first, so the delete would win. The app cannot produce
 *  that pair: a re-log derives a new row id from its started_at, so it is unreachable
 *  rather than rare. */
const KIND_RANK: Record<OpKind, number> = { insert: 0, update: 1, delete: 2 };

/** The shape every queue's operations share, so one comparator can order them all. */
export type Ordered = { op_id: string; created_at: number; seq?: number; kind: OpKind };

/**
 * The order operations go out in, and the only place that order is defined: a queue is
 * keyed by op id, so reading it back gives key order, which is random. Every queue's read
 * and its drain sort with this, so a caller that reads a queue directly sees the same
 * order the server receives.
 *
 * Three cases, in this order of precedence:
 *
 * 1. Both operations carry a counter: the counter decides, and nothing else. It is the
 *    only stamp that follows the order the operations were made in when the device clock
 *    does not. A clock that went backwards between two writes gives the later operation an
 *    earlier `created_at`, and sorting on the clock there sends the later one first: an
 *    insert stamped seq 1 at 2000, then a delete stamped seq 2 at 1000 after the clock
 *    moved, went out delete first, the server refused it for a row that was not there yet,
 *    and the set came back.
 * 2. Neither carries one, a queue written before the counter existed: the clock, then the
 *    kind (insert before update before delete), then the op id.
 * 3. Exactly one carries one: the one without goes first. On a device that upgraded, every
 *    operation written before the counter existed was made before every operation written
 *    after it, so that is program order there. The case it does not cover: a device that
 *    downgrades after upgrading writes unstamped operations after stamped ones, and those
 *    sort ahead of genuinely older stamped work. The mixed order is defined rather than
 *    left to fall through, and that is the limit written down rather than a claim that it
 *    is right in every world.
 *
 * `seq` is per queue and per database, never global: the workout queue counts in the sync
 * database's meta store and the food queue counts in its own, and both stamp every
 * operation they write. A queue is drained one database at a time, so two counters are
 * never compared, and rule 1 governs both queues rather than only the workout one.
 *
 * Two operations in one queue never share a counter, so the tie-break after it only keeps
 * the order total rather than deciding anything.
 */
export function orderOps<T extends Ordered>(a: T, b: T): number {
    const tie = (): number =>
        a.created_at - b.created_at ||
        KIND_RANK[a.kind] - KIND_RANK[b.kind] ||
        (a.op_id < b.op_id ? -1 : a.op_id > b.op_id ? 1 : 0);
    const aSeq = a.seq ?? null;
    const bSeq = b.seq ?? null;
    if (aSeq !== null && bSeq !== null) return aSeq - bSeq || tie();
    if (aSeq === null && bSeq === null) return tie();
    return aSeq === null ? -1 : 1;
}

export async function readOutbox(db: IDBDatabase, state?: OpState): Promise<OutboxOp[]> {
    const all = await readAll<OutboxOp>(db, STORES.outbox);
    return all.filter((op) => !state || op.state === state).sort(orderOps);
}

export async function readRows(db: IDBDatabase, table: string): Promise<Row[]> {
    const all = await readAll<Row>(db, STORES.records);
    return all.filter((row) => row.table === table);
}

export async function getRow(db: IDBDatabase, table: string, id: string): Promise<Row | null> {
    return new Promise((resolve, reject) => {
        const tx = db.transaction(STORES.records, 'readonly');
        const req = tx.objectStore(STORES.records).get([table, id]);
        req.onsuccess = () => resolve((req.result as Row | undefined) || null);
        req.onerror = () => reject(req.error || new Error('local-read-failed'));
    });
}

/** Where the next pull starts. Stored with the rows it came with, never before them. */
export const CURSOR_KEY = 'pull_cursor';

/**
 * Set once a pull has read every page below its watermark. A device that pulled
 * before pages existed has a cursor and no marker, and its cursor may have moved
 * past rows the server never sent (one page per table, capped by the server). It
 * reads again from zero once; the rows it already has are written again as they
 * are, and the ones it never saw arrive.
 */
export const PULL_COMPLETE_KEY = 'pull_complete';

/** The queue's counter: which operation was written before which. */
export const SEQ_KEY = 'outbox_seq';

/**
 * A page is older than what this device already has when its watermark is behind
 * the stored cursor: every row in it was covered by the page that moved the cursor
 * past it, so it is a late answer to a pull that has already been overtaken (two
 * tabs, two passes, the slower one answering last). Writing it would put older rows
 * over newer ones and move the cursor backwards, so it writes nothing at all.
 *
 * Dropping the whole page loses nothing: the page that moved the cursor had a
 * higher watermark and read the same range, so it carried every row this one does.
 */
export function isStalePage(stored: string | null, incoming: string): boolean {
    if (!stored) return false;
    try {
        return BigInt(incoming) < BigInt(stored);
    } catch {
        return false;
    }
}

/**
 * Writes a page of the pull and the cursor that follows it in one transaction, so
 * a crash cannot leave the cursor ahead of rows that were never stored. Answers
 * false, having written nothing, when the page is older than the cursor already
 * stored: see `isStalePage`.
 */
export function applyPull(db: IDBDatabase, rows: Row[], cursor: string): Promise<boolean> {
    return new Promise((resolve, reject) => {
        const tx = db.transaction([STORES.records, STORES.meta], 'readwrite');
        let failure: Error | null = null;
        let applied = false;
        tx.oncomplete = () => resolve(applied);
        tx.onerror = () => reject(failure || tx.error || new Error('pull-write-failed'));
        tx.onabort = () => reject(failure || tx.error || new Error('pull-write-aborted'));
        try {
            const records = tx.objectStore(STORES.records);
            const meta = tx.objectStore(STORES.meta);
            /* The cursor is read inside the write's own transaction, so the
               comparison is made against the cursor as it is now, not as it was
               when the page was requested. */
            const current = meta.get(CURSOR_KEY);
            current.onsuccess = () => {
                const stored = typeof current.result === 'string' ? current.result : null;
                if (isStalePage(stored, cursor)) return;
                for (const row of rows) records.put(row);
                meta.put(cursor, CURSOR_KEY);
                /* The cursor is only worth trusting once a pull read every page below
                   its watermark; readPullState reads this before resuming from it. */
                meta.put(true, PULL_COMPLETE_KEY);
                applied = true;
            };
        } catch (err) {
            failure = err instanceof Error ? err : new Error(String(err));
            tx.abort();
        }
    });
}

export function readCursor(db: IDBDatabase): Promise<string | null> {
    return readMeta<string>(db, CURSOR_KEY);
}

/**
 * Where the next pull starts, and whether the cursor behind it can be trusted.
 *
 * `complete` is false on a device that has a cursor but never finished a paged
 * pull: the cursor may have run past rows the server capped away, and nothing on
 * the device can tell. Reading from zero once repairs it.
 */
export async function readPullState(db: IDBDatabase): Promise<{ cursor: string; complete: boolean }> {
    const cursor = await readMeta<string>(db, CURSOR_KEY);
    const complete = await readMeta<boolean>(db, PULL_COMPLETE_KEY);
    return { cursor: cursor ?? '0', complete: complete === true };
}

export function readMeta<T>(db: IDBDatabase, key: string): Promise<T | null> {
    return new Promise((resolve, reject) => {
        const tx = db.transaction(STORES.meta, 'readonly');
        const req = tx.objectStore(STORES.meta).get(key);
        req.onsuccess = () => resolve((req.result as T | undefined) ?? null);
        req.onerror = () => reject(req.error || new Error('local-read-failed'));
    });
}

export function writeMeta(db: IDBDatabase, key: string, value: unknown): Promise<void> {
    return new Promise((resolve, reject) => {
        const tx = db.transaction(STORES.meta, 'readwrite');
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error || new Error('local-meta-failed'));
        tx.onabort = () => reject(tx.error || new Error('local-meta-aborted'));
        tx.objectStore(STORES.meta).put(value, key);
    });
}
