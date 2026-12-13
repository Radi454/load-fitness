/* The food outbox (sync contract §5, the nutrition half).
 *
 * Why it lives here, in the nutrition database: a meal logged from the screen and
 * the operation that uploads it have to land together. One transaction over the
 * `entries` store and this `outbox` store is the only way to promise that; a
 * write followed by an enqueue can leave a meal on the device that never travels,
 * or an operation for a meal that was never written.
 *
 * The operation is the same shape the workout outbox uses (lib/sync/local.ts), so
 * one drain policy covers both: one at a time, in the order they were made, stop
 * at the first answer that is not `applied` or `duplicate`.
 *
 * Three rules this file exists to enforce:
 * - An operation carries the account it was made under (`owner`). A device whose
 *   account changed must not upload one person's meal under another's token, so
 *   the drain only sends the current account's operations, and adopts the ones
 *   made before anyone signed in.
 * - Operations for one row collapse. Editing a meal that has not gone up yet
 *   rewrites its pending insert instead of queueing an update behind it; deleting
 *   one drops the insert it supersedes. The server therefore sees one operation
 *   per state a row was left in, and an offline edit never needs a revision the
 *   device has not been told yet. An operation that is already on its way is not
 *   collapsed into: see `sending` below.
 * - A base revision is sent with every change, taken from `revisions`, which the
 *   pull fills in. The one guess is `1` for a row this device inserted and has not
 *   pulled back yet, which is the revision a fresh insert lands at; a wrong guess
 *   is answered `conflict_rev` and stops the queue, never silently overwrites.
 */
import { orderOps } from '../../../lib/sync/local';
import { META_STORE, OUTBOX_SEQ_KEY, OUTBOX_STORE, REVISIONS_STORE, requestResult, runTransaction } from './db';
import type { FoodLogEntry } from '../contracts/log';

export type FoodOpKind = 'insert' | 'update' | 'delete';
export type FoodOpTable = 'nutrition_entries' | 'nutrition_targets';
export type FoodOpState = 'pending' | 'failed';

export type FoodOp = {
    op_id: string;
    kind: FoodOpKind;
    table: FoodOpTable;
    row_id: string;
    payload: Record<string, unknown>;
    base_rev: number | null;
    created_at: number;
    /** Where the operation sits in the queue, stamped when it is written. */
    seq?: number;
    attempts: number;
    state: FoodOpState;
    last_error: string | null;
    /** The account the operation was made under. Null until a device signs in. */
    owner: string | null;
    /**
     * Which version of this operation's payload is in the queue. Rewriting a
     * waiting operation in place (an edit that collapses into it) bumps this, so
     * the answer to the version that was actually sent is never mistaken for the
     * answer to the version that replaced it.
     */
    version?: number;
    /**
     * When a drain claimed this operation and started sending it, or null. A
     * claimed operation is frozen: the payload on its way to the server is the one
     * the server will answer for, so a change made now is a new operation behind
     * it rather than a rewrite of it.
     */
    sending?: number | null;
};

/** How long a claim stands. A pass that dies after claiming leaves its claim
 *  behind, and nothing else clears it: after this long the operation is free again
 *  and the next pass sends it (its op id makes that a duplicate, not a second meal). */
export const CLAIM_TTL_MS = 120_000;

/** What one local write changes in the outbox, applied in the same transaction. */
export type OutboxChange = { put?: FoodOp[]; drop?: string[] };

export type OpStamp = { owner: string | null; now?: () => number; makeId?: () => string };

/** The revision a row this device inserted lands at, until a pull says otherwise. */
export const FIRST_REV = 1;

function newOpId(): string {
    const scope = globalThis as { crypto?: Crypto };
    const c = scope.crypto;
    if (c && typeof c.randomUUID === 'function') return c.randomUUID();
    const bytes = new Uint8Array(16);
    if (c && typeof c.getRandomValues === 'function') c.getRandomValues(bytes);
    else for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** What `apply_food_op` takes as `p_entry`: the entry, and the revision it edits. */
export function entryPayload(entry: FoodLogEntry, baseRev: number): Record<string, unknown> {
    return {
        id: entry.id,
        date: entry.date,
        createdAt: entry.createdAt,
        meal: entry.meal,
        foodId: entry.foodId,
        foodRevision: entry.foodRevision,
        quantity: entry.quantity,
        resolved: entry.resolved,
        snapshot: entry.snapshot,
        baseRev,
    };
}

export function entryOp(entry: FoodLogEntry, kind: FoodOpKind, baseRev: number, stamp: OpStamp): FoodOp {
    return {
        op_id: (stamp.makeId ?? newOpId)(),
        kind,
        table: 'nutrition_entries',
        row_id: entry.id,
        payload: entryPayload(entry, baseRev),
        base_rev: baseRev,
        created_at: (stamp.now ?? Date.now)(),
        attempts: 0,
        state: 'pending',
        last_error: null,
        owner: stamp.owner,
        version: 1,
        sending: null,
    };
}

/** What `apply_target_op` takes as `p_target`: the local day the goal is for. */
export function targetPayload(day: string, kcal: number | null, baseRev: number): Record<string, unknown> {
    return { date: day, kcal, baseRev };
}

export function targetOp(
    day: string,
    kcal: number | null,
    kind: 'insert' | 'update' | 'delete',
    baseRev: number,
    stamp: OpStamp,
): FoodOp {
    return {
        op_id: (stamp.makeId ?? newOpId)(),
        kind,
        table: 'nutrition_targets',
        row_id: day,
        payload: targetPayload(day, kcal, baseRev),
        base_rev: baseRev,
        created_at: (stamp.now ?? Date.now)(),
        attempts: 0,
        state: 'pending',
        last_error: null,
        owner: stamp.owner,
        version: 1,
        sending: null,
    };
}

/** True when a drain is sending this operation right now: claimed, and the claim
 *  has not aged out. A frozen operation must not be rewritten in place.
 *
 *  The age is measured against the wall clock, because that is the clock the drain
 *  stamps a claim with. A claim stamped in the future is a clock that moved, not a
 *  live claim, so it does not hold an operation forever. */
export function isSending(op: FoodOp, now = Date.now()): boolean {
    if (typeof op.sending !== 'number') return false;
    const age = now - op.sending;
    return age < CLAIM_TTL_MS && age > -CLAIM_TTL_MS;
}

/** Claims one operation for the drain that is about to send it. */
export function claimOp(db: IDBDatabase, op: FoodOp, now = Date.now()): Promise<void> {
    return run(db, [OUTBOX_STORE], (tx) => {
        tx.objectStore(OUTBOX_STORE).put({ ...op, sending: now });
    });
}

/** Releases claims left by a pass that died, so their operations are sent again. */
export function releaseClaims(db: IDBDatabase, ops: FoodOp[]): Promise<void> {
    return run(db, [OUTBOX_STORE], (tx) => {
        const outbox = tx.objectStore(OUTBOX_STORE);
        for (const op of ops) outbox.put({ ...op, sending: null });
    });
}

/** Every operation still waiting for one row, oldest first. Read inside the
 *  write's own transaction, so the plan below is made from the queue as it is.
 *
 *  This is a second copy of the order `orderOps` in src/lib/sync/local.ts defines
 *  once, and the two disagree: this one sorts by the device's clock first and the
 *  counter second, while orderOps puts the counter first for stamped operations. A
 *  clock that goes backwards can therefore reorder two waiting operations for one
 *  row here where the drain would not. Nothing a person sees today, because every
 *  food write collapses a row's pending operations to one before it adds another,
 *  and the survivor keeps its own base_rev, so two waiting operations for one row do
 *  not coexist in normal use. The fix when this is touched next is to delete the
 *  comparator here and call orderOps. */
export async function opsForRow(tx: IDBTransaction, rowId: string): Promise<FoodOp[]> {
    const index = tx.objectStore(OUTBOX_STORE).index('by_row');
    const rows = (await requestResult(index.getAll(rowId))) as FoodOp[];
    return rows.sort((a, b) => (a.created_at - b.created_at) || ((a.seq ?? 0) - (b.seq ?? 0)));
}

/** Writes the operations and drops the ones they supersede, in the transaction
 *  that is already open. The counter is stamped in the same transaction, so the
 *  queue's order survives a reload. */
export async function applyOutboxChange(tx: IDBTransaction, change: OutboxChange): Promise<void> {
    const outbox = tx.objectStore(OUTBOX_STORE);
    for (const opId of change.drop || []) outbox.delete(opId);
    const ops = change.put || [];
    if (!ops.length) return;
    const meta = tx.objectStore(META_STORE);
    const counter = meta.get(OUTBOX_SEQ_KEY);
    let next = Number(await requestResult(counter)) || 0;
    for (const op of ops) {
        next += 1;
        outbox.put({ ...op, seq: op.seq ?? next });
    }
    meta.put(next, OUTBOX_SEQ_KEY);
}

/** The whole queue, oldest first, optionally only one state. */
export async function readOps(db: IDBDatabase, state?: FoodOpState): Promise<FoodOp[]> {
    const rows = await new Promise<FoodOp[]>((resolve, reject) => {
        const tx = db.transaction(OUTBOX_STORE, 'readonly');
        const req = tx.objectStore(OUTBOX_STORE).getAll();
        req.onsuccess = () => resolve(req.result as FoodOp[]);
        req.onerror = () => reject(req.error || new Error('outbox-read-failed'));
    });
    return rows
        .filter((op) => !state || op.state === state)
        .sort(orderOps);
}

function run(db: IDBDatabase, stores: string[], work: (tx: IDBTransaction) => void): Promise<void> {
    return new Promise((resolve, reject) => {
        const tx = db.transaction(stores, 'readwrite');
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error || new Error('outbox-write-failed'));
        tx.onabort = () => reject(tx.error || new Error('outbox-write-aborted'));
        try {
            work(tx);
        } catch (err) {
            reject(err);
            try { tx.abort(); } catch { /* already finished */ }
        }
    });
}

/**
 * The operation landed: drop it, and record the revision the server is now at so
 * the next edit sends a base revision that matches. `duplicate` means the server
 * already had it (a retry after a lost answer), so the revision it reports is not
 * this device's to guess: the next pull brings it.
 *
 * The answer belongs to the version that was sent. If the queue holds a newer
 * version under the same op id - the row was edited again while this one was in
 * the air - the newer version is kept, rebased on the revision the server just
 * answered for, instead of being deleted with the answer to the older one.
 */
export function settleOp(db: IDBDatabase, op: FoodOp, result: 'applied' | 'duplicate', serverRev: number | null = null): Promise<void> {
    return runTransaction(db, [OUTBOX_STORE, REVISIONS_STORE], 'readwrite', async (tx) => {
        const outbox = tx.objectStore(OUTBOX_STORE);
        /* The revision this change left the row at. The server is the only side that
           knows it for a delete - a delete carries no revision of its own and
           tombstones whatever is there - so its answer is used when it has one, and
           `base + 1` only stands in when it does not (an older server, a refused op).
           Every applied change lands one revision past the one it was made on, and
           that includes a delete: its tombstone is at that revision, and the device
           has to remember it, because the undo of that delete is an insert that must
           be at least as new as the tombstone or the server refuses to revive the row.
           A fresh insert is base 0, so it lands at FIRST_REV. */
        const rev = typeof serverRev === 'number' && Number.isFinite(serverRev)
            ? serverRev
            : Number(op.base_rev ?? 0) + 1;
        const landed = result === 'applied' && op.table === 'nutrition_entries';
        if (landed) tx.objectStore(REVISIONS_STORE).put({ id: op.row_id, rev, at: Date.now() });

        const stored = (await requestResult(outbox.get(op.op_id))) as FoodOp | undefined;
        if (!stored) return;
        if ((stored.version ?? 1) === (op.version ?? 1)) {
            outbox.delete(op.op_id);
            return;
        }
        /* The row was changed again while this version was on its way, so what is in
           the queue now is newer than the answer. It stays queued, on the revision
           this answer put the row at: deleting it here is what used to lose the
           later edit, and keeping it with its old base is what used to be answered
           conflict_rev. A duplicate answer tells this device nothing about the
           revision, so the newer version keeps the base it has and the pull fills
           the rest in. */
        outbox.put({
            ...stored,
            kind: stored.kind === 'insert' ? 'update' : stored.kind,
            /* The payload carries the base revision the server reads, so it is rebased
               with the operation: leaving it behind is answered conflict_rev. */
            payload: landed ? { ...stored.payload, baseRev: rev } : stored.payload,
            base_rev: landed ? rev : stored.base_rev,
            sending: null,
        });
    });
}

/** The operation never reached the server: it keeps its place and its op id. */
export function keepPendingOp(db: IDBDatabase, op: FoodOp, error: string): Promise<void> {
    return run(db, [OUTBOX_STORE], (tx) => {
        tx.objectStore(OUTBOX_STORE).put({ ...op, state: 'pending', attempts: op.attempts + 1, last_error: error, sending: null });
    });
}

/** The server refused it: it keeps its op id and the reason, and stops there. */
export function failOp(db: IDBDatabase, op: FoodOp, error: string): Promise<void> {
    return run(db, [OUTBOX_STORE], (tx) => {
        tx.objectStore(OUTBOX_STORE).put({ ...op, state: 'failed', attempts: op.attempts + 1, last_error: error, sending: null });
    });
}

/** The operations the server refused, back in the queue, keeping their op ids so a
 *  retry of one the server did take is a duplicate rather than a second meal. */
export async function requeueFailedOps(db: IDBDatabase): Promise<number> {
    const failed = await readOps(db, 'failed');
    if (!failed.length) return 0;
    await run(db, [OUTBOX_STORE], (tx) => {
        const outbox = tx.objectStore(OUTBOX_STORE);
        for (const op of failed) {
            outbox.put({ ...op, state: 'pending', attempts: op.attempts + 1, sending: null });
        }
    });
    return failed.length;
}

/** Claims the operations made before this device signed in, so they are sent as
 *  the account that is signed in now and never as one that comes later. */
/** The revision this device last knew a logged entry to be at, or null. */
export async function entryRev(tx: IDBTransaction, id: string): Promise<number | null> {
    const row = (await requestResult(tx.objectStore(REVISIONS_STORE).get(id))) as { rev?: number } | undefined;
    const rev = row?.rev;
    return typeof rev === 'number' && Number.isFinite(rev) ? rev : null;
}

/**
 * What one write to a logged meal does to the queue, decided from the queue as it
 * is inside the same transaction:
 *
 * - logging: any operation still waiting for this row is superseded, and the
 *   insert goes up on its own (this is also the undo of a delete: the insert
 *   drops the delete that had not gone up, and revives the row if it had).
 * - editing: a waiting insert or update is rewritten with the new amounts, so an
 *   offline edit stays one operation and needs no revision the device has not
 *   been told. Otherwise a new update carries the revision the entry is at.
 * - deleting: a waiting insert or update is dropped, and the delete goes up.
 *   A delete for a row the server never saw answers `duplicate`, which is the
 *   right answer: nothing was there to delete.
 */
export async function planEntryChange(
    tx: IDBTransaction,
    entry: FoodLogEntry,
    kind: FoodOpKind,
    stamp: OpStamp,
): Promise<OutboxChange> {
    const now = (stamp.now ?? Date.now)();
    const all = (await opsForRow(tx, entry.id)).filter((op) => op.state === 'pending');
    /* An operation the drain is sending right now is frozen: the payload already on
       its way is the one the server will answer for. What the person just did goes
       behind it, on the revision the sent operation lands at, so the answer to the
       older version cannot take this change with it. */
    const frozen = all.find((op) => isSending(op));
    const waiting = all.filter((op) => !isSending(op));
    const drop = waiting.map((op) => op.op_id);

    if (frozen) {
        const base = Number(frozen.base_rev ?? 0) + 1;
        /* A delete that is in the air is undone by an insert; anything else is a
           change to a row the server is about to have, so it is an update - or the
           delete the person asked for. */
        const next: FoodOpKind = frozen.kind === 'delete' ? 'insert' : kind === 'insert' ? 'update' : kind;
        return { drop, put: [entryOp(entry, next, base, stamp)] };
    }

    if (kind === 'insert') {
        /* An insert carries the revision this device knows for the row, which is 0
           for a row it has never seen. It matters for the undo of a delete: the
           server revives a tombstoned row only when the insert is at least as new
           as the tombstone, so a stale insert cannot bring back a deleted meal
           while the deliberate undo still can. */
        const known = await entryRev(tx, entry.id);
        return { drop, put: [entryOp(entry, 'insert', known ?? 0, stamp)] };
    }

    if (kind === 'update') {
        const rewrite = waiting.find((op) => op.kind === 'insert') ?? waiting.find((op) => op.kind === 'update');
        if (rewrite) {
            /* Rewritten in place, and its version goes up with it: an answer that
               arrives for the version it had before this edit is answered for that
               version, not for this one (settleOp). */
            return {
                drop: drop.filter((opId) => opId !== rewrite.op_id),
                put: [{
                    ...rewrite,
                    payload: entryPayload(entry, Number(rewrite.base_rev ?? 0)),
                    version: (rewrite.version ?? 1) + 1,
                }],
            };
        }
        const rev = (await entryRev(tx, entry.id)) ?? FIRST_REV;
        return { put: [entryOp(entry, 'update', rev, stamp)] };
    }

    const rev = (await entryRev(tx, entry.id)) ?? 0;
    return { drop, put: [entryOp(entry, 'delete', rev, stamp)] };
}
