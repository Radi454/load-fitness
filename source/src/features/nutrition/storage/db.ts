/* IndexedDB plumbing for the nutrition log (plan §5, path B).
 *
 * One database of its own, `load-nutrition`, so the nutrition path never has to
 * change the schema version of the workout database in `src/lib/storage.ts`.
 *
 * The environment is injectable (`indexedDB` + `IDBKeyRange`) so the unit tests
 * can run the real code against an in-memory implementation. In the app nothing
 * is passed and the browser's own IndexedDB is used.
 *
 * Rules this file exists to enforce:
 * - Entries are their own records in a store indexed by date. Nothing rewrites a
 *   whole snapshot when one entry changes.
 * - A transaction is the unit of work: it resolves on `complete` and rejects on
 *   `error` or `abort`, and an abort leaves nothing behind.
 * - A missing IndexedDB is reported as a failure, never swapped for a preview
 *   store that pretends the write worked (the plan's P1 finding). */

export const NUTRITION_DB_NAME = 'load-nutrition';

/* The name the store actually opens. Production leaves it alone; a preview build
   sets a suffix so its database is a different one from the live app's. */
let activeDbName = NUTRITION_DB_NAME;

export function setNutritionDbName(name: string): void {
    activeDbName = name;
}

export function nutritionDbName(): string {
    return activeDbName;
}
/* Version 2 added the `foods` store for foods the person typed in themselves.
   Version 3 added the three stores the sync path needs, in this same database so
   a logged meal and the operation that uploads it can be written in one
   transaction: `outbox` (the operations waiting for the server), `revisions` (the
   server revision each logged entry was last known to be at) and `targets` (the
   calorie goals this account has, one per effective local day).
   The upgrade only creates what is missing, so an older database keeps its log,
   meals, foods and settings. */
export const NUTRITION_DB_VERSION = 3;
export const ENTRIES_STORE = 'entries';
export const MEALS_STORE = 'savedMeals';
export const META_STORE = 'meta';
export const FOODS_STORE = 'foods';
export const OUTBOX_STORE = 'outbox';
export const REVISIONS_STORE = 'revisions';
export const TARGETS_STORE = 'targets';
export const ENTRY_DATE_INDEX = 'by_date';
export const FOOD_ID_INDEX = 'by_foodId';
export const OUTBOX_STATE_INDEX = 'by_state';
export const OUTBOX_ROW_INDEX = 'by_row';

/** The queue's own counter, so two operations written in one millisecond still
 *  have an order. Kept in `meta`, beside the settings, as the workout outbox does. */
export const OUTBOX_SEQ_KEY = 'outbox_seq';

/** Where the next food pull starts. Stored with the rows it came with. */
export const FOOD_CURSOR_KEY = 'food_pull_cursor';

/**
 * Set once a pull has read every page below its watermark. A device that pulled
 * before pages existed has a cursor and no marker, and its cursor may have moved
 * past rows the server never sent (it answered one page per table and stopped at
 * its own row cap). Such a device reads again from zero, once: every row it
 * already has is written again unchanged, and the rows it never saw arrive.
 */
export const FOOD_PULL_COMPLETE_KEY = 'food_pull_complete';

export type IdbKeyRangeCtor = {
    bound(lower: string | number, upper: string | number, lowerOpen?: boolean, upperOpen?: boolean): IDBKeyRange;
    only(value: string | number): IDBKeyRange;
};

export type IdbEnv = { indexedDB: IDBFactory; keyRange: IdbKeyRangeCtor };

export type StorageErrorCode =
    | 'no_indexeddb'
    | 'open_failed'
    | 'blocked'
    | 'transaction_failed'
    | 'transaction_aborted'
    | 'request_failed'
    | 'constraint'
    | 'quota'
    | 'not_found'
    | 'exists'
    | 'bad_date';

export class StorageError extends Error {
    readonly code: StorageErrorCode;

    constructor(code: StorageErrorCode, message: string, options?: { cause?: unknown }) {
        super(message);
        this.name = 'StorageError';
        this.code = code;
        if (options && 'cause' in options) (this as { cause?: unknown }).cause = options.cause;
    }
}

export class StorageUnavailableError extends StorageError {
    constructor(message: string) {
        super('no_indexeddb', message);
        this.name = 'StorageUnavailableError';
    }
}

/** Reads the browser's own IndexedDB, or says plainly that there is none. */
export function defaultIdbEnv(): IdbEnv {
    const scope = globalThis as { indexedDB?: IDBFactory; IDBKeyRange?: IdbKeyRangeCtor };
    if (!scope.indexedDB) {
        throw new StorageUnavailableError('IndexedDB is not available here, so nothing can be saved on this device');
    }
    if (!scope.IDBKeyRange) {
        throw new StorageUnavailableError('IDBKeyRange is not available here, so the log cannot be queried by date');
    }
    return { indexedDB: scope.indexedDB, keyRange: scope.IDBKeyRange };
}

export function toStorageError(error: unknown, fallback: StorageErrorCode): StorageError {
    if (error instanceof StorageError) return error;
    const name = error && typeof error === 'object' ? String((error as { name?: unknown }).name ?? '') : '';
    const message = error instanceof Error ? error.message : String(error);
    if (name === 'ConstraintError') return new StorageError('constraint', message, { cause: error });
    if (name === 'QuotaExceededError') return new StorageError('quota', message, { cause: error });
    if (name === 'NotFoundError') return new StorageError('not_found', message, { cause: error });
    return new StorageError(fallback, message, { cause: error });
}

/* One open connection per factory, remembered with the database name it belongs to:
   the name carries the account, so a connection to one account's database must never
   be handed to a read meant for another's. */
const openCache = new WeakMap<IDBFactory, { name: string; db: Promise<IDBDatabase> }>();

function upgrade(db: IDBDatabase): void {
    if (!db.objectStoreNames.contains(ENTRIES_STORE)) {
        const entries = db.createObjectStore(ENTRIES_STORE, { keyPath: 'id' });
        entries.createIndex(ENTRY_DATE_INDEX, 'date', { unique: false });
    }
    if (!db.objectStoreNames.contains(MEALS_STORE)) {
        db.createObjectStore(MEALS_STORE, { keyPath: 'id' });
    }
    if (!db.objectStoreNames.contains(META_STORE)) {
        db.createObjectStore(META_STORE);
    }
    if (!db.objectStoreNames.contains(FOODS_STORE)) {
        const foods = db.createObjectStore(FOODS_STORE, { keyPath: 'id' });
        foods.createIndex(FOOD_ID_INDEX, 'foodId', { unique: false });
    }
    if (!db.objectStoreNames.contains(OUTBOX_STORE)) {
        const outbox = db.createObjectStore(OUTBOX_STORE, { keyPath: 'op_id' });
        outbox.createIndex(OUTBOX_STATE_INDEX, 'state', { unique: false });
        outbox.createIndex(OUTBOX_ROW_INDEX, 'row_id', { unique: false });
    }
    if (!db.objectStoreNames.contains(REVISIONS_STORE)) {
        db.createObjectStore(REVISIONS_STORE, { keyPath: 'id' });
    }
    if (!db.objectStoreNames.contains(TARGETS_STORE)) {
        db.createObjectStore(TARGETS_STORE, { keyPath: 'date' });
    }
}

function openOnce(env: IdbEnv): Promise<IDBDatabase> {
    return new Promise<IDBDatabase>((resolve, reject) => {
        let request: IDBOpenDBRequest;
        try {
            request = env.indexedDB.open(nutritionDbName(), NUTRITION_DB_VERSION);
        } catch (error) {
            reject(toStorageError(error, 'open_failed'));
            return;
        }
        request.onupgradeneeded = () => {
            upgrade(request.result);
        };
        request.onsuccess = () => {
            const db = request.result;
            db.onversionchange = () => db.close();
            resolve(db);
        };
        request.onerror = () => reject(toStorageError(request.error, 'open_failed'));
        request.onblocked = () => reject(new StorageError('blocked', 'another tab is holding the nutrition database open'));
    });
}

/** Opens (once per factory and database name) and returns the nutrition database.
 *
 *  The name is part of the key because it carries the account: when the account
 *  behind the storage changes, the connection to the previous account's database is
 *  closed here and the next read opens the new one. Closing it from the caller
 *  instead raced with the sync client that was still holding it. */
export function openNutritionDb(env: IdbEnv = defaultIdbEnv()): Promise<IDBDatabase> {
    const name = nutritionDbName();
    const cached = openCache.get(env.indexedDB);
    if (cached && cached.name === name) return cached.db;
    if (cached) {
        openCache.delete(env.indexedDB);
        void cached.db.then((db) => db.close()).catch(() => { /* never opened */ });
    }
    const opened = openOnce(env);
    openCache.set(env.indexedDB, { name, db: opened });
    opened.catch(() => openCache.delete(env.indexedDB));
    return opened;
}

/** Forgets the cached connection. Used when the environment goes away (tests), and by
 *  a store that is closing: the next read opens the database again. */
export function forgetNutritionDb(env: IdbEnv): void {
    openCache.delete(env.indexedDB);
}

export function requestResult<T>(request: IDBRequest<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(toStorageError(request.error, 'request_failed'));
    });
}

/** Runs `work` inside one transaction.
 *
 *  The promise resolves only after the transaction reports `complete`, so a
 *  caller never sees success for a write that was later rolled back. If `work`
 *  throws or a request fails, the transaction is aborted and the promise rejects:
 *  a multi-record change is all or nothing. */
export function runTransaction<T>(
    db: IDBDatabase,
    stores: string[],
    mode: IDBTransactionMode,
    work: (tx: IDBTransaction) => Promise<T> | T,
): Promise<T> {
    return new Promise<T>((resolve, reject) => {
        let tx: IDBTransaction;
        try {
            tx = db.transaction(stores, mode);
        } catch (error) {
            reject(toStorageError(error, 'transaction_failed'));
            return;
        }

        let settled = false;
        const settle = (action: () => void) => {
            if (settled) return;
            settled = true;
            action();
        };
        const failure = (error: unknown) => settle(() => {
            /* An error that carries its own string code (the import errors) is
               passed through: the caller needs that code, not a generic one. */
            const code = error && typeof error === 'object' ? (error as { code?: unknown }).code : undefined;
            reject(typeof code === 'string' ? (error as Error) : toStorageError(error, 'transaction_failed'));
        });

        const done = Promise.resolve().then(() => work(tx));
        done.catch((error) => {
            /* Settle with the real reason first: aborting the transaction fires
               onabort, and that must not replace the error the caller needs. */
            failure(error);
            try {
                tx.abort();
            } catch {
                /* the transaction already finished or was already aborted */
            }
        });

        tx.oncomplete = () => {
            done.then((value) => settle(() => resolve(value)), failure);
        };
        tx.onerror = () => failure(tx.error);
        tx.onabort = () => failure(tx.error ?? new StorageError('transaction_aborted', 'the transaction was aborted'));
    });
}
