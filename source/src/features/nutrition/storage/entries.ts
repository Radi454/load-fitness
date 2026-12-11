/* The day log: one record per entry, queried by date (plan §5, path B).
 *
 * Entries are their own records in a store indexed by `date`, so adding,
 * editing or deleting one entry touches one record. Nothing rewrites the whole
 * log, which is what the plan asks for instead of a snapshot per change.
 *
 * Rules this file exists to enforce:
 * - Every write is validated first, so a malformed entry never reaches storage.
 * - A write resolves only after its transaction completes; a failed write
 *   rejects and leaves the previous record in place.
 * - `listByDate` is the day query the UI uses, and it is an index lookup, not a
 *   scan of the whole log. */
import { ENTRIES_STORE, ENTRY_DATE_INDEX, requestResult, runTransaction } from './db';
import type { IdbKeyRangeCtor } from './db';
import { StorageError } from './db';
import { validateEntry } from './validate';
import { isValidDateKey } from '../contracts/log';
import type { FoodLogEntry } from '../contracts/log';

/** Oldest first, with the id as the tie-break so two orders never disagree. */
export function sortEntries(entries: FoodLogEntry[]): FoodLogEntry[] {
    return [...entries].sort((a, b) => {
        if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
        if (a.id === b.id) return 0;
        return a.id < b.id ? -1 : 1;
    });
}

function assertDate(date: string): string {
    if (!isValidDateKey(date)) throw new StorageError('bad_date', `not a calendar day: ${JSON.stringify(date)}`);
    return date;
}

export async function addEntry(db: IDBDatabase, entry: FoodLogEntry): Promise<FoodLogEntry> {
    const clean = validateEntry(entry);
    await runTransaction(db, [ENTRIES_STORE], 'readwrite', (tx) => {
        tx.objectStore(ENTRIES_STORE).add(clean);
    });
    return clean;
}

/** Several entries, one transaction, all or nothing (plan §3: a meal of any
 *  length is saved in one go). Every record is validated before the transaction
 *  opens, so a malformed entry cannot write the ones before it. */
export async function addEntries(db: IDBDatabase, entries: FoodLogEntry[]): Promise<FoodLogEntry[]> {
    if (!Array.isArray(entries)) throw new StorageError('constraint', 'addEntries takes a list');
    if (entries.length === 0) throw new StorageError('constraint', 'addEntries needs at least one entry');
    const clean = entries.map((entry, index) => validateEntry(entry, `entries[${index}]`));
    const seen = new Set<string>();
    for (const entry of clean) {
        if (seen.has(entry.id)) throw new StorageError('constraint', `entry ${entry.id} appears twice in one write`);
        seen.add(entry.id);
    }
    await runTransaction(db, [ENTRIES_STORE], 'readwrite', (tx) => {
        const store = tx.objectStore(ENTRIES_STORE);
        for (const entry of clean) store.add(entry);
    });
    return clean;
}

/** Replaces an existing entry. A missing id is an error, not a silent insert. */
export async function updateEntry(db: IDBDatabase, entry: FoodLogEntry): Promise<FoodLogEntry> {
    const clean = validateEntry(entry);
    await runTransaction(db, [ENTRIES_STORE], 'readwrite', async (tx) => {
        const store = tx.objectStore(ENTRIES_STORE);
        const existing = await requestResult(store.get(clean.id));
        if (!existing) throw new StorageError('not_found', `no entry ${clean.id} to update`);
        store.put(clean);
    });
    return clean;
}

export async function deleteEntry(db: IDBDatabase, id: string): Promise<boolean> {
    return runTransaction(db, [ENTRIES_STORE], 'readwrite', async (tx) => {
        const store = tx.objectStore(ENTRIES_STORE);
        const existing = await requestResult(store.get(id));
        if (!existing) return false;
        store.delete(id);
        return true;
    });
}

export async function getEntry(db: IDBDatabase, id: string): Promise<FoodLogEntry | null> {
    return runTransaction(db, [ENTRIES_STORE], 'readonly', async (tx) => {
        const row = await requestResult(tx.objectStore(ENTRIES_STORE).get(id));
        return (row as FoodLogEntry | undefined) ?? null;
    });
}

/** Every entry logged on one local calendar day, oldest first. */
export async function listByDate(db: IDBDatabase, date: string): Promise<FoodLogEntry[]> {
    const day = assertDate(date);
    return runTransaction(db, [ENTRIES_STORE], 'readonly', async (tx) => {
        const index = tx.objectStore(ENTRIES_STORE).index(ENTRY_DATE_INDEX);
        const rows = await requestResult(index.getAll(day));
        return sortEntries(rows as FoodLogEntry[]);
    });
}

/** Every entry between two calendar days, inclusive. */
export async function listBetween(
    db: IDBDatabase,
    keyRange: IdbKeyRangeCtor,
    from: string,
    to: string,
): Promise<FoodLogEntry[]> {
    const start = assertDate(from);
    const end = assertDate(to);
    if (start > end) throw new StorageError('bad_date', `range runs backwards: ${start} to ${end}`);
    return runTransaction(db, [ENTRIES_STORE], 'readonly', async (tx) => {
        const index = tx.objectStore(ENTRIES_STORE).index(ENTRY_DATE_INDEX);
        const rows = await requestResult(index.getAll(keyRange.bound(start, end)));
        return sortEntries(rows as FoodLogEntry[]);
    });
}

export async function countEntries(db: IDBDatabase): Promise<number> {
    return runTransaction(db, [ENTRIES_STORE], 'readonly', async (tx) => {
        return requestResult(tx.objectStore(ENTRIES_STORE).count());
    });
}

export async function allEntries(db: IDBDatabase): Promise<FoodLogEntry[]> {
    return runTransaction(db, [ENTRIES_STORE], 'readonly', async (tx) => {
        const rows = await requestResult(tx.objectStore(ENTRIES_STORE).getAll());
        return sortEntries(rows as FoodLogEntry[]);
    });
}
