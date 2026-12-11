/* The nutrition store the UI and the app shell talk to (plan §5, path B).
 *
 * One object over the nutrition database: the day log, saved meals, settings,
 * and the numbered export/import. The UI never opens IndexedDB itself, and the
 * app shell never reaches into these stores directly.
 *
 * `createNutritionStore({ indexedDB, IDBKeyRange })` takes the environment so
 * tests can run the real code against an in-memory IndexedDB. In the app it is
 * called with nothing and uses the browser's own. */
import { ENTRIES_STORE, FOODS_STORE, MEALS_STORE, META_STORE, OUTBOX_STORE, REVISIONS_STORE, TARGETS_STORE, defaultIdbEnv, forgetNutritionDb, openNutritionDb, requestResult, runTransaction } from './db';
import type { IdbEnv } from './db';
import {
    addEntries, addEntry, allEntries, countEntries, deleteEntry, getEntry, listBetween, listByDate, updateEntry,
} from './entries';
import {
    deleteSavedMeal, entriesFromMeal, getSavedMeal, listSavedMeals, logSavedMeal, saveMeal,
} from './meals';
import type { ReplayOptions, ReplayTarget } from './meals';
import { NUTRITION_SETTINGS_KEY, readSettings, setTargetForDay, writeSettings } from './settings';
import { applyOutboxChange, entryOp, readOps, targetOp } from './outbox';
import type { FoodOp, OpStamp } from './outbox';
import { localDateKey } from '../contracts/log';
import {
    MAX_SUPPORTED_BACKUP_VERSION, NUTRITION_SLICE_VERSION, applyNutritionImport, buildNutritionBackup, nutritionSlice,
    parseNutritionBackup,
    previewNutritionImport,
} from './backup';
import type {
    DeviceState, ImportPreview, ImportRefusal, ImportResult, NutritionBackup, NutritionBackupSlice, ParsedNutritionBackup,
} from './backup';
import type { NutritionSettings, RestoreMode } from '../contracts/backup';
import type { FoodLogEntry, MealSlot, SavedMeal } from '../contracts/log';
import { newId } from './ids';
import {
    allManualFoodRevisions, createManualFood, createRecipeFood, getManualFood, listManualFoods, manualEntryId,
    saveManualFoodAndLog, snapshotForRevision,
} from './manual';
import type {
    ManualFoodInput, ManualFoodResult, RecipeInput, RecipeItemInput, SaveManualAndLogInput, SaveManualAndLogResult,
} from './manual';
import type { SnapshotWithBrand } from './validate';
import type { FoodRevision } from '../contracts/foods';

export type NutritionStoreOptions = {
    indexedDB?: IDBFactory;
    keyRange?: IdbKeyRangeCtorLike;
    /** For tests: a fixed clock and id source. */
    now?: () => Date;
    makeId?: () => string;
    /** Where the log is uploaded to, when this device is signed in. Absent means
     *  the log stays on this device, exactly as it did before sync existed. */
    sync?: NutritionSync;
};

/** The account a write is made under, and a nudge to send what it queued. */
export type NutritionSync = {
    /** The signed-in account, or null when this device is not signed in yet. */
    owner(): string | null;
    /** Called after a write queued an operation. */
    queued?: () => void;
};

type IdbKeyRangeCtorLike = NonNullable<IdbEnv['keyRange']>;

export type ImportPreviewResult =
    | { ok: true; preview: ImportPreview }
    | { ok: false; code: string; detail: string; refusals: ImportRefusal[] };

export type NutritionStore = {
    /** Opens the database and creates the stores if needed. Called by every method. */
    ready(): Promise<void>;
    addEntry(entry: FoodLogEntry): Promise<FoodLogEntry>;
    /** Several entries in one transaction: the add sheet's «خلصت» writes the
     *  whole tray at once, so a failure leaves the meal as it was. */
    addEntries(entries: FoodLogEntry[]): Promise<FoodLogEntry[]>;
    updateEntry(entry: FoodLogEntry): Promise<FoodLogEntry>;
    deleteEntry(id: string): Promise<boolean>;
    getEntry(id: string): Promise<FoodLogEntry | null>;
    listByDate(date: string): Promise<FoodLogEntry[]>;
    listBetween(from: string, to: string): Promise<FoodLogEntry[]>;
    countEntries(): Promise<number>;
    getSettings(): Promise<NutritionSettings>;
    saveSettings(settings: NutritionSettings): Promise<NutritionSettings>;
    /** Set (or clear) the goal for one local day, and queue it as an operation
     *  dated to that day. One transaction: the setting, the dated row, the op. */
    setTarget(kcal: number | null, day: string): Promise<NutritionSettings>;
    /** Every operation still waiting for the server, oldest first. */
    pendingOps(): Promise<FoodOp[]>;
    saveMeal(meal: SavedMeal): Promise<SavedMeal>;
    getSavedMeal(id: string): Promise<SavedMeal | null>;
    listSavedMeals(): Promise<SavedMeal[]>;
    deleteSavedMeal(id: string): Promise<boolean>;
    /** New ids, one transaction, all or nothing. */
    replaySavedMeal(mealId: string, target: ReplayTarget): Promise<FoodLogEntry[]>;
    replayMeal(meal: SavedMeal, target: ReplayTarget, options?: ReplayOptions): Promise<FoodLogEntry[]>;
    entriesFromMeal(meal: SavedMeal, target: ReplayTarget, options?: ReplayOptions): FoodLogEntry[];
    exportBackup(options?: { version?: number; now?: Date }): Promise<NutritionBackup>;
    /** The nutrition half of the envelope, in the shape the shell splices into
     *  its own `data`. Carries the settings block, which the import reads back. */
    exportBackupSlice(options?: { version?: number; now?: Date }): Promise<NutritionBackupSlice>;
    previewImport(text: string, mode: RestoreMode, device: DeviceState): Promise<ImportPreviewResult>;
    importBackup(text: string, mode: RestoreMode, device: DeviceState, options?: { maxVersion?: number; opId?: string }): Promise<ImportResult>;
    /** Creates the food the person typed (label or calories only), or returns the
     *  revision that already matches it. */
    createManualFood(input: ManualFoodInput): Promise<ManualFoodResult>;
    /** "احفظ وأضف للوجبة": the typed food and its log entry in one transaction.
     *  The same `opId` never logs the same attempt twice. */
    saveManualFoodAndLog(input: SaveManualAndLogInput, options?: { now?: Date }): Promise<SaveManualAndLogResult>;
    /** Stores a home recipe as a food, or returns the revision that matches it. */
    createRecipeFood(input: RecipeInput): Promise<ManualFoodResult>;
    getManualFood(foodId: string, revision?: number): Promise<FoodRevision | null>;
    listManualFoods(): Promise<FoodRevision[]>;
    /** The frozen snapshot to log a manual food with, brand included. */
    snapshotForRevision(food: FoodRevision): SnapshotWithBrand;
    /** Empties the nutrition log, the saved meals, the typed foods and the settings. */
    clearNutrition(): Promise<void>;
    /** Closes the connection. Used by tests and on sign-out. */
    close(): Promise<void>;
};

export function createNutritionStore(options: NutritionStoreOptions = {}): NutritionStore {
    let env: IdbEnv | null = null;
    let dbPromise: Promise<IDBDatabase> | null = null;
    const now = options.now ?? (() => new Date());
    const makeId = options.makeId ?? newId;
    const sync = options.sync;

    /* The stamp a write carries when this device is signed in. Null when it is not,
       and a null stamp means no operation is written at all: a signed-out write is
       local only, as this file and the bridge both say. A record with no owner is
       never queued, so it cannot go up under whichever account signs in first. */
    function stamp(): OpStamp | null {
        if (!sync) return null;
        const owner = sync.owner();
        if (!owner) return null;
        return { owner, now: () => now().getTime(), makeId };
    }

    function queued(): void {
        if (sync?.queued) sync.queued();
    }

    function resolveEnv(): IdbEnv {
        if (options.indexedDB && options.keyRange) return { indexedDB: options.indexedDB, keyRange: options.keyRange };
        const fallback = defaultIdbEnv();
        return {
            indexedDB: options.indexedDB ?? fallback.indexedDB,
            keyRange: options.keyRange ?? fallback.keyRange,
        };
    }

    function ready(): Promise<IDBDatabase> {
        if (!dbPromise) {
            dbPromise = Promise.resolve().then(() => {
                if (!env) env = resolveEnv();
                return openNutritionDb(env);
            });
            dbPromise.catch(() => {
                dbPromise = null;
            });
        }
        return dbPromise;
    }

    async function parseOrThrow(text: string, maxVersion?: number): Promise<ParsedNutritionBackup> {
        const parsed = parseNutritionBackup(text, maxVersion === undefined ? {} : { maxVersion });
        if (!parsed.ok) {
            const error = new Error(parsed.detail) as Error & { code: string; refusals: ImportRefusal[] };
            error.code = parsed.code;
            error.refusals = parsed.refusals;
            error.name = 'ImportError';
            throw error;
        }
        return parsed.file;
    }

    async function buildExport(exportOptions: { version?: number; now?: Date }): Promise<NutritionBackup> {
        const db = await ready();
        const [entries, meals, foods, settings] = await Promise.all([
            allEntries(db), listSavedMeals(db), allManualFoodRevisions(db), readSettings(db),
        ]);
        return buildNutritionBackup({
            entries,
            meals,
            foods,
            settings,
            exportedAt: (exportOptions.now ?? now()).toISOString(),
            version: exportOptions.version ?? MAX_SUPPORTED_BACKUP_VERSION,
        });
    }

    return {
        async ready() {
            await ready();
        },

        async addEntry(entry) {
            const written = await addEntry(await ready(), entry, stamp());
            queued();
            return written;
        },
        async addEntries(entries) {
            const written = await addEntries(await ready(), entries, stamp());
            queued();
            return written;
        },
        async updateEntry(entry) {
            const written = await updateEntry(await ready(), entry, stamp());
            queued();
            return written;
        },
        async deleteEntry(id) {
            const removed = await deleteEntry(await ready(), id, stamp());
            if (removed) queued();
            return removed;
        },
        async getEntry(id) {
            return getEntry(await ready(), id);
        },
        async listByDate(date) {
            return listByDate(await ready(), date);
        },
        async listBetween(from, to) {
            const db = await ready();
            if (!env) throw new Error('nutrition store has no environment');
            return listBetween(db, env.keyRange, from, to);
        },
        async countEntries() {
            return countEntries(await ready());
        },

        async getSettings() {
            return readSettings(await ready());
        },
        async saveSettings(settings) {
            return writeSettings(await ready(), settings);
        },
        async setTarget(kcal, day) {
            const written = await setTargetForDay(await ready(), await readSettings(await ready()), day, kcal, stamp());
            queued();
            return written;
        },
        async pendingOps() {
            return readOps(await ready(), 'pending');
        },

        async saveMeal(meal) {
            return saveMeal(await ready(), meal);
        },
        async getSavedMeal(id) {
            return getSavedMeal(await ready(), id);
        },
        async listSavedMeals() {
            return listSavedMeals(await ready());
        },
        async deleteSavedMeal(id) {
            return deleteSavedMeal(await ready(), id);
        },

        entriesFromMeal(meal, target, replayOptions) {
            return entriesFromMeal(meal, target, { makeId, now: now(), ...replayOptions });
        },
        async replayMeal(meal, target, replayOptions) {
            const entries = await logSavedMeal(await ready(), meal, target, { makeId, now: now(), ...replayOptions }, stamp());
            queued();
            return entries;
        },
        async replaySavedMeal(mealId, target) {
            const db = await ready();
            const meal = await getSavedMeal(db, mealId);
            if (!meal) throw new Error(`no saved meal ${mealId}`);
            const entries = await logSavedMeal(db, meal, target, { makeId, now: now() }, stamp());
            queued();
            return entries;
        },

        async exportBackup(exportOptions = {}) {
            return buildExport(exportOptions);
        },
        async exportBackupSlice(exportOptions = {}) {
            return nutritionSlice(await buildExport(exportOptions));
        },

        async previewImport(text, mode, device) {
            const parsed = parseNutritionBackup(text);
            if (!parsed.ok) return { ok: false, code: parsed.code, detail: parsed.detail, refusals: parsed.refusals };
            const preview = await previewNutritionImport(await ready(), parsed.file, mode, device);
            return { ok: true, preview };
        },

        async importBackup(text, mode, device, importOptions = {}) {
            const file = await parseOrThrow(text, importOptions.maxVersion);
            return applyNutritionImport(await ready(), file, mode, device, importOptions.opId);
        },

        async createManualFood(input) {
            return createManualFood(await ready(), input);
        },
        async saveManualFoodAndLog(input, logOptions = {}) {
            const result = await saveManualFoodAndLog(await ready(), input, { now: logOptions.now ?? now() }, stamp());
            if (result.logged === 'added') queued();
            return result;
        },
        async createRecipeFood(input) {
            return createRecipeFood(await ready(), input);
        },
        async getManualFood(foodId, revision) {
            return getManualFood(await ready(), foodId, revision);
        },
        async listManualFoods() {
            return listManualFoods(await ready());
        },
        snapshotForRevision(food) {
            return snapshotForRevision(food);
        },

        async clearNutrition() {
            const db = await ready();
            const stampNow = stamp();
            const stores = sync
                ? [ENTRIES_STORE, MEALS_STORE, FOODS_STORE, META_STORE, TARGETS_STORE, OUTBOX_STORE, REVISIONS_STORE]
                : [ENTRIES_STORE, MEALS_STORE, META_STORE, FOODS_STORE];
            await runTransaction(db, stores, 'readwrite', async (tx) => {
                const entries = (await requestResult(tx.objectStore(ENTRIES_STORE).getAll())) as FoodLogEntry[];
                tx.objectStore(ENTRIES_STORE).clear();
                tx.objectStore(MEALS_STORE).clear();
                tx.objectStore(FOODS_STORE).clear();
                tx.objectStore(META_STORE).delete(NUTRITION_SETTINGS_KEY);
                if (!stampNow) return;
                /* Erasing the log is a change the account has to learn about too:
                   every entry goes up as a delete, and the goal is cleared from
                   today on, in this same transaction. Without that the next pull
                   would bring the whole log back and the erase would have been a
                   lie. Operations still waiting are dropped: they describe a log
                   that no longer exists here. */
                tx.objectStore(TARGETS_STORE).clear();
                tx.objectStore(OUTBOX_STORE).clear();
                tx.objectStore(REVISIONS_STORE).clear();
                const deletes = entries.map((entry) => entryOp(entry, 'delete', 0, stampNow));
                const clearGoal = targetOp(localDateKey(now()), null, 'delete', 0, stampNow);
                await applyOutboxChange(tx, { put: [...deletes, clearGoal] });
            });
            if (stampNow) queued();
        },

        async close() {
            const pending = dbPromise;
            dbPromise = null;
            if (pending) {
                try {
                    const db = await pending;
                    db.close();
                } catch {
                    /* never opened */
                }
            }
            if (env) forgetNutritionDb(env);
            env = null;
        },
    };
}

export { MAX_SUPPORTED_BACKUP_VERSION, NUTRITION_SLICE_VERSION };
export type { DeviceState, ImportPreview, ImportResult, NutritionBackup, NutritionBackupSlice, ImportRefusal } from './backup';
export type { ReplayTarget } from './meals';
export type {
    ManualFoodInput, ManualFoodResult, RecipeInput, RecipeItemInput, SaveManualAndLogInput, SaveManualAndLogResult,
} from './manual';
export { manualEntryId } from './manual';
export type { SnapshotWithBrand } from './validate';
export type { FoodRevision } from '../contracts/foods';
export type { MealSlot };
