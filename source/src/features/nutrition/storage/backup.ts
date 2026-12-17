/* Versioned, numbered export and import for the nutrition log (plan §5 and §6
 * P1, path B), implementing the restore/merge contract in ../contracts/backup.ts.
 *
 * What the file carries: the settings the nutrition path owns (`settings.nutrition`,
 * which holds the calorie target and whether the card shows), the log entries and
 * the saved meals. The envelope is the app's own backup envelope, so the main
 * engineer can splice this object into the full file the app already writes.
 *
 * Rules this file exists to enforce:
 * - Export is numbered: the envelope carries the app `version` and the nutrition
 *   data carries `nutritionVersion`. Import refuses a file newer than this build
 *   understands instead of half-reading it.
 * - Nothing is written until the whole file validates: every entry, every saved
 *   meal and the settings are checked field by field (the P1 finding).
 * - Restore replaces, and it brings the calorie target back. Merge adds history
 *   and never touches the settings of the device it runs on. Both come from the
 *   contract's `settingsAfter`, so the difference cannot drift.
 * - Both operations run in ONE transaction over entries, meals and settings: a
 *   failure leaves the device exactly as it was.
 * - Importing the same file twice changes nothing the second time: ids already on
 *   the device are skipped. */
import { DEFAULT_NUTRITION_SETTINGS, assertModeAllowed, isFreshDevice, settingsAfter } from '../contracts/backup';
import { APP_NAME } from '../../../i18n';
import type { BackupEnvelope, NutritionSettings, RestoreMode } from '../contracts/backup';
import { ENTRIES_STORE, FOODS_STORE, MEALS_STORE, META_STORE, requestResult, runTransaction } from './db';
import { NUTRITION_SETTINGS_KEY } from './settings';
import {
    LIMITS, NutritionValidationError, assertUniqueIds, settingsOrDefaults, validateEntry, validateImportedUserFood,
    validateSavedMeal,
} from './validate';
import { foodRecord } from './manual';
import type { FoodRevision } from '../contracts/foods';
import type { FoodLogEntry, SavedMeal } from '../contracts/log';

/** Number of the nutrition payload's own shape. Bumped when entries or meals
 *  change shape, independently of the app's envelope version. */
export const NUTRITION_SLICE_VERSION = 1;

/** The newest app backup version this build can read. Tracks BACKUP_VERSION in
 *  src/lib/storage.ts; the app shell may pass its own number instead. */
export const MAX_SUPPORTED_BACKUP_VERSION = 2;

export type NutritionBackup = BackupEnvelope & { nutritionVersion: number };

export type ParsedNutritionBackup = {
    version: number;
    nutritionVersion: number;
    exportedAt: string | null;
    settings: NutritionSettings;
    entries: FoodLogEntry[];
    meals: SavedMeal[];
    /** Foods the person typed in, every revision the log may refer to. */
    foods: FoodRevision[];
};

export type ImportErrorCode =
    | 'json'
    | 'shape'
    | 'app'
    | 'version_newer'
    | 'nutrition_version_newer'
    | 'too_large'
    | 'invalid'
    | 'restore_over_history';

export class ImportError extends Error {
    readonly code: ImportErrorCode;

    constructor(code: ImportErrorCode, message: string) {
        super(message);
        this.name = 'ImportError';
        this.code = code;
    }
}

export type ImportFailure = { ok: false; code: ImportErrorCode; detail: string; refusals: ImportRefusal[] };
export type ParseResult = { ok: true; file: ParsedNutritionBackup } | ImportFailure;

/** One record a file carried that this build will not store.
 *
 *  A refused file writes nothing, and the summary the person reads has to say
 *  what was refused and why: a file that silently becomes "0 entries added" is
 *  worse than one that is refused out loud. */
export type ImportRefusal = {
    /** Where the record sits in the file, e.g. `foodEntries[3]`. */
    path: string;
    /** What kind of record it was. */
    kind: 'entry' | 'savedMeal' | 'typedFood' | 'settings';
    /** The field that was wrong, e.g. `quantity.unit`, or empty for a whole record. */
    field: string;
    /** One plain sentence: what is wrong with it, with no paths or ids. */
    reason: string;
};

/** The sentence a summary shows for a file that was refused, e.g.
 *  "1 record was refused: foodEntries[0] says g on a record measured in ml". */
export function refusalSummary(refusals: ImportRefusal[]): string {
    const head = refusals.length === 1 ? '1 record was refused' : `${refusals.length} records were refused`;
    const listed = refusals.map((refusal) => `${refusal.path}${refusal.field ? `.${refusal.field}` : ''} ${refusal.reason}`);
    return `${head}: ${listed.join('; ')}`;
}

/** What the nutrition path knows about the device, so `isFreshDevice` can decide
 *  whether a restore is allowed. The shell passes its own sessions and onboarded
 *  flag; the entry count comes from this database. */
export type DeviceState = { sessions: number; onboarded: boolean };

export type ImportCounts = {
    foodEntries: number;
    savedMeals: number;
    typedFoods: number;
    skippedEntries: number;
    skippedMeals: number;
    skippedFoods: number;
};

export type ImportResult = {
    mode: RestoreMode;
    counts: ImportCounts;
    settings: NutritionSettings;
    replacedSettings: boolean;
    /** True when this database had already applied this operation id. */
    alreadyApplied?: boolean;
};

export type ImportPreview = {
    mode: RestoreMode;
    version: number;
    nutritionVersion: number;
    exportedAt: string | null;
    entries: { total: number; newToDevice: number; alreadyOnDevice: number; firstDate: string | null; lastDate: string | null };
    meals: { total: number; newToDevice: number; alreadyOnDevice: number };
    foods: { total: number; newToDevice: number; alreadyOnDevice: number };
    settings: { device: NutritionSettings; file: NutritionSettings; result: NutritionSettings; replaced: boolean };
    warnings: string[];
    blocked: { code: ImportErrorCode; detail: string } | null;
};

function isRecord(value: unknown): value is Record<string, unknown> {
    return !!value && typeof value === 'object' && !Array.isArray(value);
}

function asFailure(error: unknown, fallback: ImportErrorCode): ImportFailure {
    if (error instanceof ImportError) return { ok: false, code: error.code, detail: error.message, refusals: [] };
    if (error instanceof NutritionValidationError) {
        return {
            ok: false,
            code: 'invalid',
            detail: `${error.path}: ${error.message.replace(/^[^:]+: /, '')}`,
            refusals: [],
        };
    }
    const detail = error instanceof Error ? error.message : String(error);
    return { ok: false, code: fallback, detail, refusals: [] };
}

/** Builds the backup object the app writes into its envelope. */
export function buildNutritionBackup(input: {
    entries: FoodLogEntry[];
    meals: SavedMeal[];
    foods?: FoodRevision[];
    settings: NutritionSettings;
    version?: number;
    exportedAt?: string;
    updatedAt?: number;
}): NutritionBackup {
    const version = input.version ?? MAX_SUPPORTED_BACKUP_VERSION;
    const exportedAt = input.exportedAt ?? new Date().toISOString();
    return {
        app: 'load',
        version,
        exportedAt,
        nutritionVersion: NUTRITION_SLICE_VERSION,
        data: {
            settings: { nutrition: { ...input.settings } },
            sessions: [],
            templates: [],
            body: [],
            checkins: [],
            cardio: [],
            active: null,
            foodEntries: input.entries,
            savedMeals: input.meals,
            foods: input.foods ?? [],
            updatedAt: input.updatedAt ?? (Date.parse(exportedAt) || Date.now()),
        },
    };
}

/** The nutrition half of the app's backup envelope, in the shape the shell
 *  splices into its own `data`. The settings block is the one the import reads
 *  back, so a shell that carries only the three lists makes a restore on a clean
 *  device forget the calorie target while merge still looks right. */
export type NutritionBackupSlice = {
    settings: { nutrition: NutritionSettings };
    foodEntries: FoodLogEntry[];
    savedMeals: SavedMeal[];
    foods: FoodRevision[];
};

export function nutritionSlice(backup: NutritionBackup): NutritionBackupSlice {
    const data = backup.data;
    const settings = data.settings.nutrition ?? DEFAULT_NUTRITION_SETTINGS;
    return {
        settings: { nutrition: { targetKcal: settings.targetKcal, showCard: settings.showCard } },
        foodEntries: (data.foodEntries ?? []) as FoodLogEntry[],
        savedMeals: (data.savedMeals ?? []) as SavedMeal[],
        foods: (data.foods ?? []) as FoodRevision[],
    };
}

/** Reads and validates a backup file. Writes nothing.
 *
 *  Accepts the app envelope (`{ app, version, data }`) and the older flat export
 *  (`{ sessions, ... }`), and a file that predates nutrition simply carries no
 *  entries: restoring it leaves nutrition empty, which is what the plan asks for. */
export function parseNutritionBackup(
    text: string,
    options: { maxVersion?: number; maxNutritionVersion?: number } = {},
): ParseResult {
    const maxVersion = options.maxVersion ?? MAX_SUPPORTED_BACKUP_VERSION;
    const maxNutritionVersion = options.maxNutritionVersion ?? NUTRITION_SLICE_VERSION;

    if (typeof text !== 'string') return { ok: false, code: 'shape', detail: 'the file is not text', refusals: [] };
    if (text.length > LIMITS.maxBackupChars) {
        return {
            ok: false,
            code: 'too_large',
            detail: `the file is larger than ${LIMITS.maxBackupChars} characters`,
            refusals: [],
        };
    }

    let raw: unknown;
    try {
        raw = JSON.parse(text);
    } catch {
        return { ok: false, code: 'json', detail: 'the file is not valid JSON', refusals: [] };
    }
    if (!isRecord(raw)) return { ok: false, code: 'shape', detail: 'the file is not a backup object', refusals: [] };

    if (raw.app !== undefined && raw.app !== 'load') {
        return { ok: false, code: 'app', detail: `not a ${APP_NAME} backup (app: ${String(raw.app)})`, refusals: [] };
    }

    const version = raw.version === undefined ? 1 : raw.version;
    if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) {
        return { ok: false, code: 'shape', detail: `unreadable backup version: ${String(raw.version)}`, refusals: [] };
    }
    if (version > maxVersion) {
        return {
            ok: false,
            code: 'version_newer',
            detail: `backup version ${version} is newer than this app reads (${maxVersion})`,
            refusals: [],
        };
    }

    const nutritionVersion = raw.nutritionVersion === undefined ? 1 : raw.nutritionVersion;
    if (typeof nutritionVersion !== 'number' || !Number.isInteger(nutritionVersion) || nutritionVersion < 1) {
        return {
            ok: false,
            code: 'shape',
            detail: `unreadable nutrition version: ${String(raw.nutritionVersion)}`,
            refusals: [],
        };
    }
    if (nutritionVersion > maxNutritionVersion) {
        return {
            ok: false,
            code: 'nutrition_version_newer',
            detail: `nutrition data version ${nutritionVersion} is newer than this app reads (${maxNutritionVersion})`,
            refusals: [],
        };
    }

    const data = isRecord(raw.data) ? raw.data : raw;
    const hasNutrition = ['foodEntries', 'savedMeals', 'settings'].some((key) => key in data);
    if (!hasNutrition) {
        return { ok: false, code: 'shape', detail: 'the file carries no log, meals or settings', refusals: [] };
    }

    /* Every record is checked, not just up to the first bad one. A person told
       "1 record was refused" who fixes it only to be told about the next one has
       been told nothing useful, and a file that quietly becomes "0 entries
       added" is worse still. Nothing is written either way. */
    const refusals: ImportRefusal[] = [];
    const refuse = (path: string, kind: ImportRefusal['kind'], error: unknown): void => {
        if (!(error instanceof NutritionValidationError)) throw error;
        const field = error.path.startsWith(`${path}.`) ? error.path.slice(path.length + 1) : '';
        refusals.push({ path, kind, field, reason: error.message.slice(error.path.length + 2) });
    };

    try {
        const settingsBlock = isRecord(data.settings) ? data.settings : {};
        let settings: NutritionSettings = { ...DEFAULT_NUTRITION_SETTINGS };
        try {
            settings = settingsOrDefaults(settingsBlock.nutrition, 'settings.nutrition');
        } catch (error) {
            refuse('settings.nutrition', 'settings', error);
        }

        const rawEntries = data.foodEntries;
        if (rawEntries !== undefined && !Array.isArray(rawEntries)) {
            return { ok: false, code: 'shape', detail: 'foodEntries is not a list', refusals: [] };
        }
        const entriesIn = (rawEntries ?? []) as unknown[];
        if (entriesIn.length > LIMITS.maxEntries) {
            return { ok: false, code: 'too_large', detail: `more than ${LIMITS.maxEntries} log entries`, refusals: [] };
        }
        const entries: FoodLogEntry[] = [];
        entriesIn.forEach((entry, index) => {
            try {
                entries.push(validateEntry(entry, `foodEntries[${index}]`));
            } catch (error) {
                refuse(`foodEntries[${index}]`, 'entry', error);
            }
        });

        const rawMeals = data.savedMeals;
        if (rawMeals !== undefined && !Array.isArray(rawMeals)) {
            return { ok: false, code: 'shape', detail: 'savedMeals is not a list', refusals: [] };
        }
        const mealsIn = (rawMeals ?? []) as unknown[];
        if (mealsIn.length > LIMITS.maxSavedMeals) {
            return { ok: false, code: 'too_large', detail: `more than ${LIMITS.maxSavedMeals} saved meals`, refusals: [] };
        }
        const meals: SavedMeal[] = [];
        mealsIn.forEach((meal, index) => {
            try {
                meals.push(validateSavedMeal(meal, `savedMeals[${index}]`));
            } catch (error) {
                refuse(`savedMeals[${index}]`, 'savedMeal', error);
            }
        });

        const rawFoods = data.foods;
        if (rawFoods !== undefined && !Array.isArray(rawFoods)) {
            return { ok: false, code: 'shape', detail: 'foods is not a list', refusals: [] };
        }
        const foodsIn = (rawFoods ?? []) as unknown[];
        if (foodsIn.length > LIMITS.maxManualFoods) {
            return { ok: false, code: 'too_large', detail: `more than ${LIMITS.maxManualFoods} typed foods`, refusals: [] };
        }
        /* A file may only put back what the typed-input path could have made. */
        const foods: FoodRevision[] = [];
        foodsIn.forEach((food, index) => {
            try {
                foods.push(validateImportedUserFood(food, `foods[${index}]`));
            } catch (error) {
                refuse(`foods[${index}]`, 'typedFood', error);
            }
        });

        try {
            assertUniqueIds(entries, 'foodEntries');
            assertUniqueIds(meals, 'savedMeals');
            assertUniqueIds(foods.map((food) => ({ id: `${food.foodId}@${food.revision}` })), 'foods');
        } catch (error) {
            const where = error instanceof NutritionValidationError ? error.path : 'foodEntries';
            const kind: ImportRefusal['kind'] = where === 'foods' ? 'typedFood' : where === 'savedMeals' ? 'savedMeal' : 'entry';
            refuse(where, kind, error);
        }

        if (refusals.length > 0) {
            return { ok: false, code: 'invalid', detail: refusalSummary(refusals), refusals };
        }

        return {
            ok: true,
            file: {
                version,
                nutritionVersion,
                exportedAt: typeof raw.exportedAt === 'string' ? raw.exportedAt : null,
                settings,
                entries,
                meals,
                foods,
            },
        };
    } catch (error) {
        return asFailure(error, 'invalid');
    }
}

type DeviceSnapshot = {
    settings: NutritionSettings;
    entryIds: Set<string>;
    mealIds: Set<string>;
    foodIds: Set<string>;
    entryCount: number;
};

async function readDeviceState(db: IDBDatabase): Promise<DeviceSnapshot> {
    return runTransaction(db, [ENTRIES_STORE, MEALS_STORE, META_STORE, FOODS_STORE], 'readonly', async (tx) => {
        const entries = tx.objectStore(ENTRIES_STORE);
        const meals = tx.objectStore(MEALS_STORE);
        const foods = tx.objectStore(FOODS_STORE);
        const meta = tx.objectStore(META_STORE);
        const settings = settingsOrDefaults(await requestResult(meta.get(NUTRITION_SETTINGS_KEY)));
        const entryIds = new Set((await requestResult(entries.getAllKeys())).map(String));
        const mealIds = new Set((await requestResult(meals.getAllKeys())).map(String));
        const foodIds = new Set((await requestResult(foods.getAllKeys())).map(String));
        const entryCount = await requestResult(entries.count());
        return { settings, entryIds, mealIds, foodIds, entryCount };
    });
}

/** What the operation would do, before it writes anything. */
export async function previewNutritionImport(
    db: IDBDatabase,
    file: ParsedNutritionBackup,
    mode: RestoreMode,
    device: DeviceState,
): Promise<ImportPreview> {
    const current = await readDeviceState(db);

    const alreadyEntries = file.entries.filter((entry) => current.entryIds.has(entry.id)).length;
    const alreadyMeals = file.meals.filter((meal) => current.mealIds.has(meal.id)).length;
    const alreadyFoods = file.foods.filter((food) => current.foodIds.has(`${food.foodId}@${food.revision}`)).length;
    const dates = file.entries.map((entry) => entry.date).sort();
    const resultSettings = settingsAfter<NutritionSettings>(mode, current.settings, file.settings);

    const warnings: string[] = [];
    if (mode === 'merge' && JSON.stringify(current.settings) !== JSON.stringify(file.settings)) {
        warnings.push('file_settings_ignored');
    }
    if (file.entries.length === 0 && file.meals.length === 0 && file.foods.length === 0) {
        warnings.push('file_has_no_log');
    }

    const fresh = isFreshDevice({ sessions: device.sessions, foodEntries: current.entryCount, onboarded: device.onboarded });
    const blocked =
        mode === 'restore' && !fresh
            ? { code: 'restore_over_history' as ImportErrorCode, detail: 'restore over existing history: use merge, or reset the device first' }
            : null;

    return {
        mode,
        version: file.version,
        nutritionVersion: file.nutritionVersion,
        exportedAt: file.exportedAt,
        entries: {
            total: file.entries.length,
            newToDevice: file.entries.length - alreadyEntries,
            alreadyOnDevice: alreadyEntries,
            firstDate: dates.length ? dates[0] : null,
            lastDate: dates.length ? dates[dates.length - 1] : null,
        },
        meals: {
            total: file.meals.length,
            newToDevice: file.meals.length - alreadyMeals,
            alreadyOnDevice: alreadyMeals,
        },
        foods: {
            total: file.foods.length,
            newToDevice: file.foods.length - alreadyFoods,
            alreadyOnDevice: alreadyFoods,
        },
        settings: {
            device: current.settings,
            file: file.settings,
            result: resultSettings,
            replaced: mode === 'restore',
        },
        warnings,
        blocked,
    };
}

/** The id of the last import this database applied. It is written inside the
 *  same transaction as the data, which is what lets a resume tell "this restore
 *  already landed" from "it has not started", instead of trying to import over
 *  its own result and being refused. */
export const NUTRITION_OP_KEY = 'nutrition.lastOp';

/** Applies a parsed backup. Restore replaces; merge adds what the device lacks.
 *  When `opId` is given and already recorded, nothing is written and the result
 *  says the operation was already applied. */
export async function applyNutritionImport(
    db: IDBDatabase,
    file: ParsedNutritionBackup,
    mode: RestoreMode,
    device: DeviceState,
    opId?: string,
): Promise<ImportResult> {
    return runTransaction(db, [ENTRIES_STORE, MEALS_STORE, META_STORE, FOODS_STORE], 'readwrite', async (tx) => {
        const entries = tx.objectStore(ENTRIES_STORE);
        const meals = tx.objectStore(MEALS_STORE);
        const foods = tx.objectStore(FOODS_STORE);
        const meta = tx.objectStore(META_STORE);

        const deviceSettings = settingsOrDefaults(await requestResult(meta.get(NUTRITION_SETTINGS_KEY)));
        const deviceEntryCount = await requestResult(entries.count());

        if (opId) {
            const applied = await requestResult(meta.get(NUTRITION_OP_KEY));
            if (applied === opId) {
                return {
                    mode,
                    counts: { foodEntries: 0, savedMeals: 0, typedFoods: 0, skippedEntries: 0, skippedMeals: 0, skippedFoods: 0 },
                    settings: deviceSettings,
                    replacedSettings: false,
                    alreadyApplied: true,
                };
            }
        }

        try {
            assertModeAllowed(mode, {
                sessions: device.sessions,
                foodEntries: deviceEntryCount,
                onboarded: device.onboarded,
            });
        } catch (error) {
            throw new ImportError('restore_over_history', error instanceof Error ? error.message : String(error));
        }

        if (mode === 'restore') {
            entries.clear();
            meals.clear();
            foods.clear();
            for (const entry of file.entries) entries.add(entry);
            for (const meal of file.meals) meals.add(meal);
            for (const food of file.foods) foods.add(foodRecord(food));
            meta.put({ ...file.settings }, NUTRITION_SETTINGS_KEY);
            if (opId) meta.put(opId, NUTRITION_OP_KEY);
            return {
                mode,
                counts: {
                    foodEntries: file.entries.length,
                    savedMeals: file.meals.length,
                    typedFoods: file.foods.length,
                    skippedEntries: 0,
                    skippedMeals: 0,
                    skippedFoods: 0,
                },
                settings: { ...file.settings },
                replacedSettings: true,
            };
        }

        const existingEntryIds = new Set((await requestResult(entries.getAllKeys())).map(String));
        const existingMealIds = new Set((await requestResult(meals.getAllKeys())).map(String));
        const existingFoodIds = new Set((await requestResult(foods.getAllKeys())).map(String));
        let addedEntries = 0;
        let addedMeals = 0;
        let addedFoods = 0;
        for (const entry of file.entries) {
            if (existingEntryIds.has(entry.id)) continue;
            entries.add(entry);
            addedEntries += 1;
        }
        for (const meal of file.meals) {
            if (existingMealIds.has(meal.id)) continue;
            meals.add(meal);
            addedMeals += 1;
        }
        for (const food of file.foods) {
            const record = foodRecord(food);
            if (existingFoodIds.has(record.id)) continue;
            foods.add(record);
            addedFoods += 1;
        }
        if (opId) meta.put(opId, NUTRITION_OP_KEY);
        return {
            mode,
            counts: {
                foodEntries: addedEntries,
                savedMeals: addedMeals,
                typedFoods: addedFoods,
                skippedEntries: file.entries.length - addedEntries,
                skippedMeals: file.meals.length - addedMeals,
                skippedFoods: file.foods.length - addedFoods,
            },
            /* Merge keeps the device's own settings: nothing is written to meta. */
            settings: deviceSettings,
            replacedSettings: false,
        };
    });
}

export { DEFAULT_NUTRITION_SETTINGS };
