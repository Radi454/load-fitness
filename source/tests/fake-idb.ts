/* A small in-memory IndexedDB for the nutrition storage tests.
 *
 * Node has no IndexedDB, and the storage path must be tested against the real
 * code rather than a stand-in interface, so this implements the part of the API
 * that path uses:
 *
 *   indexedDB.open (with onupgradeneeded), db.createObjectStore(keyPath),
 *   store.createIndex, db.transaction(stores, mode), tx.objectStore,
 *   store.add/put/get/getAll/getAllKeys/delete/clear/count,
 *   index.getAll/getAllKeys/count, IDBKeyRange.bound/only.
 *
 * The semantics that matter for the tests are the ones the plan relies on:
 * requests run in order inside a transaction, a failed request aborts the whole
 * transaction and discards every write it made, and `oncomplete` fires only
 * after the last request succeeded.
 *
 * `failWhen` injects a failure for one request, which is how the saved-meal
 * replay test proves a partial replay writes nothing. */

type Key = string | number;
type Row = Record<string, unknown>;

export type FakeFailureContext = {
    store: string;
    op: 'add' | 'put' | 'get' | 'getAll' | 'getAllKeys' | 'delete' | 'clear' | 'count';
    key: Key | null;
};

export type FakeIdbOptions = {
    /** Return true to make that request fail (as a quota error would). */
    failWhen?: (context: FakeFailureContext) => boolean;
};

export type FakeWrite = { store: string; op: 'add' | 'put' | 'delete' | 'clear'; key: Key | null };

class FakeRequest<T = unknown> {
    result: T | undefined;
    error: Error | null = null;
    onsuccess: ((event: unknown) => void) | null = null;
    onerror: ((event: unknown) => void) | null = null;
    onupgradeneeded: ((event: unknown) => void) | null = null;
    onblocked: ((event: unknown) => void) | null = null;
    readyState: 'pending' | 'done' = 'pending';
    source: unknown = null;
}

function domError(name: string, message: string): Error {
    const error = new Error(message);
    error.name = name;
    return error;
}

function requestEvent(request: FakeRequest<unknown>) {
    let prevented = false;
    return {
        target: request,
        preventDefault() {
            prevented = true;
        },
        get defaultPrevented() {
            return prevented;
        },
    };
}

class FakeKeyRange {
    readonly lower: Key;
    readonly upper: Key;
    readonly lowerOpen: boolean;
    readonly upperOpen: boolean;
    readonly _isRange = true;

    constructor(lower: Key, upper: Key, lowerOpen = false, upperOpen = false) {
        this.lower = lower;
        this.upper = upper;
        this.lowerOpen = lowerOpen;
        this.upperOpen = upperOpen;
    }
}

function compareKeys(a: Key, b: Key): number {
    if (typeof a === 'number' && typeof b === 'number') return a - b;
    const left = String(a);
    const right = String(b);
    return left < right ? -1 : left > right ? 1 : 0;
}

function inRange(key: Key, query: Key | FakeKeyRange | undefined): boolean {
    if (query === undefined || query === null) return true;
    if (query instanceof FakeKeyRange) {
        const low = compareKeys(key, query.lower);
        const high = compareKeys(key, query.upper);
        if (query.lowerOpen ? low <= 0 : low < 0) return false;
        if (query.upperOpen ? high >= 0 : high > 0) return false;
        return true;
    }
    return compareKeys(key, query) === 0;
}

type IndexDef = { name: string; keyPath: string; unique: boolean };

class FakeObjectStore {
    readonly name: string;
    readonly keyPath: string | null;
    readonly data = new Map<Key, Row>();
    readonly indexes = new Map<string, IndexDef>();

    constructor(name: string, keyPath: string | null) {
        this.name = name;
        this.keyPath = keyPath;
    }
}

/** A store as seen from inside one transaction: reads and writes go through the
 *  transaction's working copy so an abort can throw the writes away. */
class FakeStoreHandle {
    readonly name: string;
    readonly keyPath: string | null;
    private readonly tx: FakeTransaction;
    private readonly store: FakeObjectStore;

    constructor(tx: FakeTransaction, store: FakeObjectStore) {
        this.tx = tx;
        this.store = store;
        this.name = store.name;
        this.keyPath = store.keyPath;
    }

    private data(): Map<Key, Row> {
        return this.tx.dataOf(this.store.name);
    }

    private keyOf(value: Row, key?: Key): Key {
        if (this.keyPath) {
            const derived = value[this.keyPath] as Key | undefined;
            if (derived === undefined || derived === null) {
                throw domError('DataError', `key path ${this.keyPath} is missing from the record`);
            }
            return derived;
        }
        if (key === undefined || key === null) throw domError('DataError', 'this store needs an explicit key');
        return key;
    }

    run<T>(op: FakeFailureContext['op'], key: Key | null, work: () => T): FakeRequest<T> {
        const request = new FakeRequest<T>();
        this.tx.enqueue(() => {
            request.source = this;
            if (this.tx.failingFor(this.store.name, op, key)) {
                request.error = domError('QuotaExceededError', `injected failure on ${this.store.name}.${op}`);
                request.readyState = 'done';
                this.tx.failRequest(request);
                return;
            }
            try {
                request.result = work();
                request.readyState = 'done';
                if (request.onsuccess) request.onsuccess(requestEvent(request));
            } catch (error) {
                request.error = error as Error;
                request.readyState = 'done';
                this.tx.failRequest(request);
            }
        });
        return request;
    }

    /** Every row, ordered by primary key. Used by the index reads. */
    allRows(): { key: Key; value: Row }[] {
        return [...this.data().entries()].sort((a, b) => compareKeys(a[0], b[0])).map(([key, value]) => ({ key, value }));
    }

    /** Runs an index request through the same queue, failure hook and abort path. */
    runOnIndex<T>(op: FakeFailureContext['op'], key: Key | null, work: () => T): FakeRequest<T> {
        return this.run(op, key, work);
    }

    add(value: Row, key?: Key): FakeRequest<Key> {
        const id = this.keyOf(value, key);
        return this.run('add', id, () => {
            if (this.data().has(id)) throw domError('ConstraintError', `key ${String(id)} already exists`);
            this.data().set(id, structuredClone(value));
            this.tx.recordWrite(this.store.name, 'add', id);
            return id;
        });
    }

    put(value: Row, key?: Key): FakeRequest<Key> {
        const id = this.keyOf(value, key);
        return this.run('put', id, () => {
            this.data().set(id, structuredClone(value));
            this.tx.recordWrite(this.store.name, 'put', id);
            return id;
        });
    }

    get(key: Key): FakeRequest<Row | undefined> {
        return this.run('get', key, () => this.data().get(key));
    }

    getAll(query?: Key | FakeKeyRange): FakeRequest<Row[]> {
        return this.run('getAll', query instanceof FakeKeyRange ? null : (query ?? null), () => {
            const keys = [...this.data().keys()].filter((key) => inRange(key, query)).sort(compareKeys);
            return keys.map((key) => structuredClone(this.data().get(key)!));
        });
    }

    getAllKeys(query?: Key | FakeKeyRange): FakeRequest<Key[]> {
        return this.run('getAllKeys', query instanceof FakeKeyRange ? null : (query ?? null), () =>
            [...this.data().keys()].filter((key) => inRange(key, query)).sort(compareKeys),
        );
    }

    delete(key: Key): FakeRequest<undefined> {
        return this.run('delete', key, () => {
            this.data().delete(key);
            this.tx.recordWrite(this.store.name, 'delete', key);
            return undefined;
        });
    }

    clear(): FakeRequest<undefined> {
        return this.run('clear', null, () => {
            this.data().clear();
            this.tx.recordWrite(this.store.name, 'clear', null);
            return undefined;
        });
    }

    count(query?: Key | FakeKeyRange): FakeRequest<number> {
        return this.run('count', query instanceof FakeKeyRange ? null : (query ?? null), () =>
            [...this.data().keys()].filter((key) => inRange(key, query)).length,
        );
    }

    index(name: string): FakeIndex {
        const definition = this.store.indexes.get(name);
        if (!definition) throw domError('NotFoundError', `no index ${name} on ${this.store.name}`);
        return new FakeIndex(this, definition);
    }
}

class FakeIndex {
    readonly name: string;
    readonly keyPath: string;
    readonly unique: boolean;
    private readonly handle: FakeStoreHandle;
    private readonly definition: IndexDef;

    constructor(handle: FakeStoreHandle, definition: IndexDef) {
        this.handle = handle;
        this.definition = definition;
        this.name = definition.name;
        this.keyPath = definition.keyPath;
        this.unique = definition.unique;
    }

    private entries(): { primary: Key; value: Row; indexKey: Key }[] {
        return this.handle
            .allRows()
            .map(({ key, value }) => ({ primary: key, value, indexKey: value[this.definition.keyPath] as Key }))
            .filter((entry) => entry.indexKey !== undefined && entry.indexKey !== null)
            .sort((a, b) => compareKeys(a.indexKey, b.indexKey) || compareKeys(a.primary, b.primary));
    }

    getAll(query?: Key | FakeKeyRange): FakeRequest<Row[]> {
        return this.handle.runOnIndex('getAll', query instanceof FakeKeyRange ? null : (query ?? null), () =>
            this.entries().filter((entry) => inRange(entry.indexKey, query)).map((entry) => structuredClone(entry.value)),
        );
    }

    getAllKeys(query?: Key | FakeKeyRange): FakeRequest<Key[]> {
        return this.handle.runOnIndex('getAllKeys', query instanceof FakeKeyRange ? null : (query ?? null), () =>
            this.entries().filter((entry) => inRange(entry.indexKey, query)).map((entry) => entry.primary),
        );
    }

    count(query?: Key | FakeKeyRange): FakeRequest<number> {
        return this.handle.runOnIndex('count', query instanceof FakeKeyRange ? null : (query ?? null), () =>
            this.entries().filter((entry) => inRange(entry.indexKey, query)).length,
        );
    }
}

class FakeTransaction {
    readonly mode: IDBTransactionMode;
    readonly db: FakeDatabase;
    oncomplete: (() => void) | null = null;
    onerror: ((event: unknown) => void) | null = null;
    onabort: ((event: unknown) => void) | null = null;
    error: Error | null = null;

    private readonly names: string[];
    private readonly working = new Map<string, Map<Key, Row>>();
    private readonly queue: (() => void)[] = [];
    private running = false;
    private finished = false;
    private commitTimer: ReturnType<typeof setTimeout> | null = null;
    private started = false;
    private release: (() => void) | null = null;
    private readonly lock: Promise<() => void>;

    constructor(db: FakeDatabase, names: string[], mode: IDBTransactionMode) {
        this.db = db;
        this.names = names;
        this.mode = mode;
        for (const name of names) db.storeOrThrow(name);
        this.lock = db.acquire();
    }

    private begin(): void {
        this.started = true;
        if (this.mode !== 'readwrite') return;
        for (const name of this.names) {
            this.working.set(name, new Map(this.db.storeOrThrow(name).data));
        }
    }

    private releaseLock(): void {
        const release = this.release;
        this.release = null;
        if (release) {
            release();
            return;
        }
        /* Finished before the lock was granted (a transaction that never queued a
           request): give it up as soon as it arrives, or every later transaction
           would wait forever. */
        if (!this.started) this.lock.then((granted) => granted());
    }

    dataOf(storeName: string): Map<Key, Row> {
        if (this.mode === 'readwrite') return this.working.get(storeName)!;
        return this.db.storeOrThrow(storeName).data;
    }

    objectStore(name: string): FakeStoreHandle {
        if (!this.names.includes(name)) throw domError('NotFoundError', `store ${name} is not in this transaction`);
        return new FakeStoreHandle(this, this.db.storeOrThrow(name));
    }

    failingFor(store: string, op: FakeFailureContext['op'], key: Key | null): boolean {
        const failWhen = this.db.options.failWhen;
        return !!failWhen && failWhen({ store, op, key });
    }

    recordWrite(store: string, op: FakeWrite['op'], key: Key | null): void {
        this.db.writes.push({ store, op, key });
    }

    enqueue(work: () => void): void {
        if (this.finished) return;
        if (this.commitTimer) {
            clearTimeout(this.commitTimer);
            this.commitTimer = null;
        }
        this.queue.push(work);
        this.schedule();
    }

    private schedule(): void {
        if (this.running || this.finished) return;
        this.running = true;
        Promise.resolve().then(() => this.step());
    }

    private step(): void {
        this.running = false;
        if (this.finished) return;
        if (!this.started) {
            this.lock.then((release) => {
                if (this.finished) {
                    release();
                    return;
                }
                this.release = release;
                this.begin();
                this.schedule();
            });
            return;
        }
        const next = this.queue.shift();
        if (!next) {
            this.maybeCommit();
            return;
        }
        next();
        this.schedule();
    }

    private maybeCommit(): void {
        if (this.finished || this.running || this.commitTimer) return;
        if (this.queue.length) {
            this.schedule();
            return;
        }
        /* Commit at the end of the task, as a real transaction does, so a
           continuation that queues one more request still lands inside it. */
        this.commitTimer = setTimeout(() => {
            this.commitTimer = null;
            if (this.finished) return;
            if (this.queue.length) {
                this.schedule();
                return;
            }
            this.commit();
        }, 0);
    }

    private commit(): void {
        if (this.finished) return;
        this.finished = true;
        if (this.mode === 'readwrite') {
            for (const [name, data] of this.working) {
                const store = this.db.storeOrThrow(name);
                store.data.clear();
                for (const [key, value] of data) store.data.set(key, value);
            }
        }
        this.releaseLock();
        if (this.oncomplete) this.oncomplete();
    }

    /** Called by a store when a request failed: abort unless it was handled. */
    failRequest(request: FakeRequest<unknown>): void {
        this.error = request.error;
        let prevented = false;
        if (request.onerror) {
            const event = requestEvent(request);
            request.onerror(event);
            prevented = (event as { defaultPrevented: boolean }).defaultPrevented;
        }
        if (!prevented) this.abort(request.error ?? domError('AbortError', 'request failed'));
    }

    abort(reason?: Error | null): void {
        if (this.finished) return;
        this.finished = true;
        this.error = reason ?? this.error ?? domError('AbortError', 'the transaction was aborted');
        this.queue.length = 0;
        if (this.commitTimer) {
            clearTimeout(this.commitTimer);
            this.commitTimer = null;
        }
        this.releaseLock();
        if (this.onerror) this.onerror({ target: this });
        if (this.onabort) this.onabort({ target: this });
    }
}

class FakeDatabase {
    readonly name: string;
    private _version: number;
    readonly stores = new Map<string, FakeObjectStore>();
    readonly options: FakeIdbOptions;
    readonly writes: FakeWrite[];
    onversionchange: (() => void) | null = null;
    closed = false;
    private tail: Promise<void> = Promise.resolve();

    /** Transactions on one database run one after another, so a second
     *  transaction's reads see the first one's committed writes. Without this a
     *  "double tap" test could not tell a real second revision from a lost one. */
    acquire(): Promise<() => void> {
        let release!: () => void;
        const done = new Promise<void>((resolve) => {
            release = resolve;
        });
        const previous = this.tail;
        this.tail = previous.then(() => done);
        return previous.then(() => release);
    }

    constructor(name: string, version: number, options: FakeIdbOptions, writes: FakeWrite[]) {
        this.name = name;
        this._version = version;
        this.options = options;
        this.writes = writes;
    }

    get version(): number {
        return this._version;
    }

    /** An upgrade keeps the existing stores and their rows, as a real one does. */
    upgradeTo(version: number): void {
        this._version = version;
    }

    get objectStoreNames() {
        const names = [...this.stores.keys()];
        return {
            contains: (name: string) => names.includes(name),
            get length() {
                return names.length;
            },
            item: (index: number) => names[index] ?? null,
            [Symbol.iterator]: () => names[Symbol.iterator](),
        };
    }

    createObjectStore(name: string, parameters: { keyPath?: string } = {}): { createIndex: (indexName: string, keyPath: string, options?: { unique?: boolean }) => void } {
        if (this.stores.has(name)) throw domError('ConstraintError', `store ${name} already exists`);
        const store = new FakeObjectStore(name, parameters.keyPath ?? null);
        this.stores.set(name, store);
        return {
            createIndex: (indexName: string, keyPath: string, indexOptions: { unique?: boolean } = {}) => {
                store.indexes.set(indexName, { name: indexName, keyPath, unique: !!indexOptions.unique });
            },
        };
    }

    storeOrThrow(name: string): FakeObjectStore {
        const store = this.stores.get(name);
        if (!store) throw domError('NotFoundError', `no store ${name}`);
        return store;
    }

    transaction(names: string | string[], mode: IDBTransactionMode = 'readonly'): FakeTransaction {
        const list = Array.isArray(names) ? names : [names];
        for (const name of list) this.storeOrThrow(name);
        return new FakeTransaction(this, list, mode);
    }

    close(): void {
        this.closed = true;
    }
}

export type FakeIndexedDb = {
    factory: IDBFactory;
    keyRange: { bound: (lower: Key, upper: Key) => FakeKeyRange; only: (value: Key) => FakeKeyRange };
    writes: FakeWrite[];
    openCount: () => number;
    databases: Map<string, FakeDatabase>;
};

export function createFakeIndexedDb(options: FakeIdbOptions = {}): FakeIndexedDb {
    const databases = new Map<string, FakeDatabase>();
    const writes: FakeWrite[] = [];
    let opens = 0;

    const factory = {
        open(name: string, version?: number): FakeRequest<FakeDatabase> {
            opens += 1;
            const request = new FakeRequest<FakeDatabase>();
            Promise.resolve().then(() => {
                const existing = databases.get(name);
                const target = version ?? existing?.version ?? 1;
                if (existing && target < existing.version) {
                    request.error = domError('VersionError', `requested ${target}, store is at ${existing.version}`);
                    request.readyState = 'done';
                    if (request.onerror) request.onerror(requestEvent(request));
                    return;
                }
                if (!existing) {
                    const fresh = new FakeDatabase(name, target, options, writes);
                    databases.set(name, fresh);
                    request.result = fresh;
                    request.readyState = 'pending';
                    if (request.onupgradeneeded) request.onupgradeneeded(requestEvent(request));
                } else if (target > existing.version) {
                    existing.upgradeTo(target);
                    request.result = existing;
                    request.readyState = 'pending';
                    if (request.onupgradeneeded) request.onupgradeneeded(requestEvent(request));
                }
                const db = databases.get(name)!;
                request.result = db;
                request.readyState = 'done';
                if (request.onsuccess) request.onsuccess(requestEvent(request));
            });
            return request;
        },
        deleteDatabase(name: string): FakeRequest<undefined> {
            const request = new FakeRequest<undefined>();
            Promise.resolve().then(() => {
                databases.delete(name);
                request.readyState = 'done';
                if (request.onsuccess) request.onsuccess(requestEvent(request));
            });
            return request;
        },
        databases: () => [...databases.keys()],
    } as unknown as IDBFactory;

    const keyRange = {
        bound: (lower: Key, upper: Key) => new FakeKeyRange(lower, upper),
        only: (value: Key) => new FakeKeyRange(value, value),
    };

    return { factory, keyRange, writes, openCount: () => opens, databases };
}
