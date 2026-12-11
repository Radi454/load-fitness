/* Saved meals and replaying them (plan §2.4 and §5, path B).
 *
 * A saved meal keeps the frozen snapshot of every item, so it can be logged
 * again even if the catalog no longer carries that revision. Replaying it
 * creates new entry ids: the meal is a template, not a record.
 *
 * The plan's transaction rule lives here: replaying a meal writes every entry in
 * ONE transaction, so a failure halfway through writes nothing at all. */
import { ENTRIES_STORE, MEALS_STORE, META_STORE, OUTBOX_STORE, REVISIONS_STORE, requestResult, runTransaction } from './db';
import { StorageError } from './db';
import { applyOutboxChange, planEntryChange } from './outbox';
import type { OpStamp } from './outbox';
import { validateEntry, validateSavedMeal } from './validate';
import { newId } from './ids';
import { isValidDateKey } from '../contracts/log';
import type { FoodLogEntry, MealSlot, SavedMeal } from '../contracts/log';

export type ReplayTarget = { date: string; meal: MealSlot };
export type ReplayOptions = { now?: Date; makeId?: () => string };

const MEALS: MealSlot[] = ['breakfast', 'lunch', 'dinner', 'snack'];

export async function saveMeal(db: IDBDatabase, meal: SavedMeal): Promise<SavedMeal> {
    const clean = validateSavedMeal(meal);
    await runTransaction(db, [MEALS_STORE], 'readwrite', (tx) => {
        tx.objectStore(MEALS_STORE).put(clean);
    });
    return clean;
}

export async function getSavedMeal(db: IDBDatabase, id: string): Promise<SavedMeal | null> {
    return runTransaction(db, [MEALS_STORE], 'readonly', async (tx) => {
        const row = await requestResult(tx.objectStore(MEALS_STORE).get(id));
        return (row as SavedMeal | undefined) ?? null;
    });
}

export async function listSavedMeals(db: IDBDatabase): Promise<SavedMeal[]> {
    return runTransaction(db, [MEALS_STORE], 'readonly', async (tx) => {
        const rows = (await requestResult(tx.objectStore(MEALS_STORE).getAll())) as SavedMeal[];
        return [...rows].sort((a, b) => {
            if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? 1 : -1;
            return a.id < b.id ? -1 : 1;
        });
    });
}

export async function deleteSavedMeal(db: IDBDatabase, id: string): Promise<boolean> {
    return runTransaction(db, [MEALS_STORE], 'readwrite', async (tx) => {
        const store = tx.objectStore(MEALS_STORE);
        const existing = await requestResult(store.get(id));
        if (!existing) return false;
        store.delete(id);
        return true;
    });
}

/** Turns a saved meal into the entries it would log, without touching storage. */
export function entriesFromMeal(meal: SavedMeal, target: ReplayTarget, options: ReplayOptions = {}): FoodLogEntry[] {
    if (!isValidDateKey(target.date)) {
        throw new StorageError('bad_date', `not a calendar day: ${JSON.stringify(target.date)}`);
    }
    if (!MEALS.includes(target.meal)) {
        throw new StorageError('bad_date', `unknown meal slot: ${JSON.stringify(target.meal)}`);
    }
    const createdAt = (options.now ?? new Date()).toISOString();
    const makeId = options.makeId ?? newId;
    return meal.items.map((item, index) =>
        validateEntry(
            {
                id: makeId(),
                date: target.date,
                createdAt,
                meal: target.meal,
                foodId: item.foodId,
                foodRevision: item.foodRevision,
                quantity: item.quantity,
                resolved: item.resolved,
                snapshot: item.snapshot,
            },
            `replay.items[${index}]`,
        ),
    );
}

/** Logs a saved meal again: new ids, one transaction, all or nothing. With a
 *  `sync` stamp the operations that upload the new entries are written in that
 *  same transaction, so a replayed meal can no more half-exist on the server than
 *  on the device. */
export async function logSavedMeal(
    db: IDBDatabase,
    meal: SavedMeal,
    target: ReplayTarget,
    options: ReplayOptions = {},
    sync?: OpStamp | null,
): Promise<FoodLogEntry[]> {
    const entries = entriesFromMeal(meal, target, options);
    const stores = sync ? [ENTRIES_STORE, OUTBOX_STORE, REVISIONS_STORE, META_STORE] : [ENTRIES_STORE];
    await runTransaction(db, stores, 'readwrite', async (tx) => {
        const store = tx.objectStore(ENTRIES_STORE);
        for (const entry of entries) store.add(entry);
        if (sync) {
            for (const entry of entries) {
                await applyOutboxChange(tx, await planEntryChange(tx, entry, 'insert', sync));
            }
        }
    });
    return entries;
}
