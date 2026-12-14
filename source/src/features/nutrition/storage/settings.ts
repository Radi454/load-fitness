/* Nutrition settings: the optional calorie target and whether the Today card
 * shows (plan §2.1 and §4, path B).
 *
 * They live in the same database as the log, so a restore that replaces the log
 * can bring the target back with it, and a merge can leave the device's own
 * target alone.
 *
 * The goal is also the one setting that travels (decided 11 December 2026): an
 * intentional change made on the nutrition screen is an operation dated to the
 * person's own local day, written here in the same transaction as the setting
 * itself. A day with no goal is a row whose numbers are all null, which is what
 * the server keeps for "cleared from this day on" - so clearing a goal travels
 * the same way as setting one. */
import { META_STORE, OUTBOX_STORE, REVISIONS_STORE, TARGETS_STORE, requestResult, runTransaction } from './db';
import { applyOutboxChange, FIRST_REV, isSending, opsForRow, targetOp, targetPayload } from './outbox';
import type { OpStamp, OutboxChange } from './outbox';
import { settingsOrDefaults, validateNutritionSettings } from './validate';
import type { NutritionSettings } from '../contracts/backup';

export const NUTRITION_SETTINGS_KEY = 'nutrition.settings';

/** One calorie goal, effective from a local calendar day. */
export type TargetRow = {
    /** The local day the goal takes effect, 'YYYY-MM-DD'. */
    date: string;
    /** The goal, or null for "no goal from this day on". */
    kcal: number | null;
    protein?: number | null;
    carb?: number | null;
    fat?: number | null;
    /** The server revision this device last knew the row to be at. */
    rev: number;
};

const SYNC_STORES = [META_STORE, TARGETS_STORE, OUTBOX_STORE, REVISIONS_STORE];

export async function readSettings(db: IDBDatabase): Promise<NutritionSettings> {
    return runTransaction(db, [META_STORE], 'readonly', async (tx) => {
        const row = await requestResult(tx.objectStore(META_STORE).get(NUTRITION_SETTINGS_KEY));
        return settingsOrDefaults(row);
    });
}

export async function writeSettings(db: IDBDatabase, settings: NutritionSettings): Promise<NutritionSettings> {
    const clean = validateNutritionSettings(settings);
    await runTransaction(db, [META_STORE], 'readwrite', (tx) => {
        tx.objectStore(META_STORE).put(clean, NUTRITION_SETTINGS_KEY);
    });
    return clean;
}

/** Every goal this device knows about, oldest day first. */
export async function readTargets(db: IDBDatabase): Promise<TargetRow[]> {
    return runTransaction(db, [TARGETS_STORE], 'readonly', async (tx) => {
        const rows = (await requestResult(tx.objectStore(TARGETS_STORE).getAll())) as TargetRow[];
        return [...rows].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    });
}

/** The goal in effect on a local day: the newest row on or before it. */
export function targetOn(rows: TargetRow[], day: string): TargetRow | null {
    let found: TargetRow | null = null;
    for (const row of rows) if (row.date <= day && (!found || row.date >= found.date)) found = row;
    return found;
}

/**
 * Set (or clear) the goal for one local day: the setting, the dated row and the
 * operation that uploads it, in one transaction. `sync` absent means this device
 * keeps the goal to itself, which is what a device with no account does.
 */
export async function setTargetForDay(
    db: IDBDatabase,
    settings: NutritionSettings,
    day: string,
    kcal: number | null,
    sync?: OpStamp | null,
): Promise<NutritionSettings> {
    const clean = validateNutritionSettings({ ...settings, targetKcal: kcal });
    await runTransaction(db, sync ? SYNC_STORES : [META_STORE, TARGETS_STORE], 'readwrite', async (tx) => {
        const targets = tx.objectStore(TARGETS_STORE);
        const row = (await requestResult(targets.get(day))) as TargetRow | undefined;

        let change: OutboxChange = {};
        let nextRev = row?.rev ?? FIRST_REV;
        if (sync) {
            const all = (await opsForRow(tx, day)).filter(
                (op) => op.state === 'pending' && op.table === 'nutrition_targets',
            );
            /* A goal that is on its way to the server is frozen: what the person
               just typed goes behind it, on the revision the sent operation lands
               at, so the answer to the older goal cannot erase this one. */
            const frozen = all.find((op) => isSending(op));
            const waiting = all.filter((op) => !isSending(op));
            const kind: 'insert' | 'update' | 'delete' = kcal === null ? 'delete' : row ? 'update' : 'insert';
            const baseRev = row ? row.rev : 0;
            if (frozen) {
                const base = Number(frozen.base_rev ?? 0) + 1;
                const next: 'insert' | 'update' | 'delete' = frozen.kind === 'delete'
                    ? (kcal === null ? 'delete' : 'insert')
                    : kind;
                change = {
                    drop: waiting.map((op) => op.op_id),
                    put: [targetOp(day, kcal, next, base, sync)],
                };
                nextRev = base;
            } else if (waiting.length) {
                /* The goal has not gone up yet: the newest word replaces it, so a
                   second change on the same day is one operation, not two. Its
                   version goes up with the payload (settleOp). */
                const op = waiting[0];
                change = {
                    drop: waiting.slice(1).map((extra) => extra.op_id),
                    put: [{
                        ...op,
                        kind: op.kind === 'insert' ? (kcal === null ? 'delete' : 'insert') : kind,
                        payload: targetPayload(day, kcal, Number(op.base_rev ?? 0)),
                        version: (op.version ?? 1) + 1,
                    }],
                };
                nextRev = row?.rev ?? Number(op.base_rev ?? 0) + 1;
            } else {
                change = { put: [targetOp(day, kcal, kind, baseRev, sync)] };
                nextRev = kind === 'insert' ? FIRST_REV : baseRev + 1;
            }
        } else if (row) {
            nextRev = row.rev;
        }

        targets.put({ date: day, kcal, rev: nextRev });
        tx.objectStore(META_STORE).put(clean, NUTRITION_SETTINGS_KEY);
        if (sync) await applyOutboxChange(tx, change);
    });
    return clean;
}
