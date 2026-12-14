/* A page of the food pull, written into the nutrition database (sync contract §4).
 *
 * What a pull may do to this device, and nothing more:
 * - a row this account does not have is added, and the revision it arrived at is
 *   kept, so the next edit sends the right base revision;
 * - a row this device already has is replaced by the server's copy, because the
 *   server's copy is the newest word on it - unless this device still has an
 *   operation waiting for that row, in which case the local copy is the newer
 *   word and the row is left alone (the outbox will carry it up, and the pull
 *   after that settles both);
 * - a tombstone removes the row: a meal deleted on another device has to leave
 *   this one, or the log would keep showing food the account no longer has;
 * - a goal row replaces the one this device had for that day, and the goal on
 *   screen follows the newest row that is effective today or earlier.
 *
 * The rows and the cursor that follows them are written in ONE transaction, so a
 * crash cannot leave the cursor ahead of rows that were never stored.
 */
import { ENTRIES_STORE, FOOD_CURSOR_KEY, FOOD_PULL_COMPLETE_KEY, META_STORE, OUTBOX_STORE, REVISIONS_STORE, TARGETS_STORE, requestResult, runTransaction } from './db';
import { isStalePage } from '../../../lib/sync/local';
import { NUTRITION_SETTINGS_KEY } from './settings';
import type { TargetRow } from './settings';
import { targetOn } from './settings';
import { readSettings } from './settings';
import { validateEntry, validateNutritionSettings } from './validate';
import { DEFAULT_NUTRITION_SETTINGS } from '../contracts/backup';
import type { NutritionSettings } from '../contracts/backup';
import type { FoodLogEntry } from '../contracts/log';

export type PulledRow = { table: string; id: string; data: Record<string, unknown> };

export type PullApplied = {
    /** Entries added or replaced. */
    entries: number;
    /** Entries removed because the account deleted them elsewhere. */
    removed: number;
    /** Goal rows added or replaced. */
    targets: number;
    /** Rows that could not be read as a logged meal or a goal, and why. */
    refused: string[];
    /** True when the goal on screen changed. */
    targetChanged: boolean;
};

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** A calendar day, exactly as the server stores it. Anything else is refused
 *  rather than sliced out of a timestamp: a meal on the wrong day is worse than a
 *  meal that arrives on the next pull. */
export function dayOf(value: unknown): string | null {
    if (typeof value === 'string' && DAY.test(value)) return value;
    return null;
}

function isoOf(value: unknown): string | null {
    if (typeof value === 'string') return Number.isFinite(Date.parse(value)) ? value : null;
    if (value instanceof Date) return value.toISOString();
    if (typeof value === 'number' && Number.isFinite(value)) return new Date(value).toISOString();
    return null;
}

/** One `nutrition_entries` row as a logged entry, or the reason it is not one. */
export function entryFromRow(data: Record<string, unknown>): { entry: FoodLogEntry } | { refused: string } {
    const day = dayOf(data.log_date);
    if (!day) return { refused: `log_date ${JSON.stringify(data.log_date)} is not a calendar day` };
    const createdAt = isoOf(data.created_at);
    if (!createdAt) return { refused: `created_at ${JSON.stringify(data.created_at)} is not a timestamp` };
    try {
        return {
            entry: validateEntry({
                id: data.id,
                date: day,
                createdAt,
                meal: data.meal,
                foodId: data.food_id,
                foodRevision: data.food_revision,
                quantity: data.quantity,
                resolved: data.resolved,
                snapshot: data.snapshot,
            }),
        };
    } catch (err) {
        return { refused: `entry ${String(data.id)}: ${err instanceof Error ? err.message : String(err)}` };
    }
}

function targetFromRow(data: Record<string, unknown>): { target: TargetRow } | { refused: string } {
    const day = dayOf(data.effective_date);
    if (!day) return { refused: `effective_date ${JSON.stringify(data.effective_date)} is not a calendar day` };
    const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);
    return {
        target: {
            date: day,
            kcal: num(data.kcal),
            protein: num(data.protein),
            carb: num(data.carb),
            fat: num(data.fat),
            rev: typeof data.rev === 'number' && Number.isFinite(data.rev) ? data.rev : 1,
        },
    };
}

/**
 * Writes one page of the pull. `waiting` names the rows this device still has an
 * operation for; their local copy is left alone.
 */
export async function applyFoodPull(
    db: IDBDatabase,
    rows: PulledRow[],
    cursor: string,
    options: { today: string; waiting: Set<string> },
): Promise<PullApplied> {
    const result: PullApplied = { entries: 0, removed: 0, targets: 0, refused: [], targetChanged: false };
    const settings = await readSettings(db);

    await runTransaction(db, [ENTRIES_STORE, REVISIONS_STORE, TARGETS_STORE, META_STORE, OUTBOX_STORE], 'readwrite', async (tx) => {
        const entries = tx.objectStore(ENTRIES_STORE);
        const revisions = tx.objectStore(REVISIONS_STORE);
        const targets = tx.objectStore(TARGETS_STORE);
        const meta = tx.objectStore(META_STORE);
        /* A page older than the cursor this device already holds is a late answer to
           a pull that another pass has overtaken: it writes nothing, so it cannot put
           older rows over newer ones or move the cursor backwards. The comparison is
           made here, inside the write's own transaction, because the two passes were
           both started from the same cursor and neither saw the other's answer. */
        const stored = await requestResult(meta.get(FOOD_CURSOR_KEY));
        if (isStalePage(typeof stored === 'string' ? stored : null, cursor)) return;
        let touchedTarget = false;

        for (const row of rows) {
            if (row.table === 'nutrition_entries') {
                if (options.waiting.has(row.id)) continue;
                if (row.data.deleted_at) {
                    const existing = await requestResult(entries.get(row.id));
                    if (existing) {
                        entries.delete(row.id);
                        result.removed += 1;
                    }
                    /* The meal leaves, but the revision stays: it is the tombstone's
                       revision, and an undo of this delete is an insert that has to
                       be at least as new as it is. */
                    revisions.put({ id: row.id, rev: typeof row.data.rev === 'number' ? row.data.rev : 1, at: Date.now() });
                    continue;
                }
                const read = entryFromRow(row.data);
                if ('refused' in read) {
                    result.refused.push(read.refused);
                    continue;
                }
                entries.put(read.entry);
                revisions.put({ id: read.entry.id, rev: typeof row.data.rev === 'number' ? row.data.rev : 1, at: Date.now() });
                result.entries += 1;
                continue;
            }
            if (row.table === 'nutrition_targets') {
                const day = dayOf(row.data.effective_date);
                if (options.waiting.has(day ?? '')) continue;
                const read = targetFromRow(row.data);
                if ('refused' in read) {
                    result.refused.push(read.refused);
                    continue;
                }
                targets.put(read.target);
                result.targets += 1;
                touchedTarget = true;
            }
        }

        if (touchedTarget) {
            /* The goal on screen is the newest row effective today or earlier. It
               is recomputed from every row this device has, not just this page, so
               the answer does not depend on where the page boundary fell. */
            const all = (await requestResult(targets.getAll())) as TargetRow[];
            const inEffect = targetOn(all, options.today);
            const next: NutritionSettings = validateNutritionSettings({
                ...(settings ?? DEFAULT_NUTRITION_SETTINGS),
                targetKcal: inEffect ? inEffect.kcal : null,
            });
            if (next.targetKcal !== settings.targetKcal) {
                tx.objectStore(META_STORE).put(next, NUTRITION_SETTINGS_KEY);
                result.targetChanged = true;
            }
        }

        tx.objectStore(META_STORE).put(cursor, FOOD_CURSOR_KEY);
        /* The cursor is only worth trusting once a pull has read every page below
           its watermark; until then a device re-reads from zero (readFoodPullState). */
        tx.objectStore(META_STORE).put(true, FOOD_PULL_COMPLETE_KEY);
    });
    return result;
}

/**
 * Where the next pull starts, and whether the cursor behind it can be trusted.
 *
 * `complete` is false on a device that has a cursor but never finished a paged
 * pull: the cursor it holds may have skipped rows the server capped away, and no
 * later pull can tell. Reading from zero once repairs it - every row is written
 * again as it is, and the rows it never saw arrive - which is why the answer is a
 * starting point rather than a stored cursor.
 */
export async function readFoodPullState(db: IDBDatabase): Promise<{ cursor: string; complete: boolean }> {
    return runTransaction(db, [META_STORE], 'readonly', async (tx) => {
        const store = tx.objectStore(META_STORE);
        const cursor = await requestResult(store.get(FOOD_CURSOR_KEY));
        const complete = await requestResult(store.get(FOOD_PULL_COMPLETE_KEY));
        return { cursor: typeof cursor === 'string' ? cursor : '0', complete: complete === true };
    });
}

export function readFoodCursor(db: IDBDatabase): Promise<string | null> {
    return runTransaction(db, [META_STORE], 'readonly', async (tx) => {
        const value = await requestResult(tx.objectStore(META_STORE).get(FOOD_CURSOR_KEY));
        return typeof value === 'string' ? value : null;
    });
}
