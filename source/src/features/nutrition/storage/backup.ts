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
import type { BackupEnvelope, NutritionSettings, RestoreMode } from '../contracts/backup';
import { ENTRIES_STORE, FOODS_STORE, MEALS_STORE, META_STORE, requestResult, runTransaction } from './db';
import { NUTRITION_SETTINGS_KEY } from './settings';
import {
    LIMITS, NutritionValidationError, assertUniqueIds, settingsOrDefaults, validateEntry, validateImportedTypedFood,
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

export type ImportFailure = { ok: false; code: ImportErrorCode; detail: string };
export type ParseResult = { ok: true; file: ParsedNutritionBackup } | ImportFailure;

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
    if (error instanceof ImportError) return { ok: false, code: error.code, detail: error.message };
    if (error instanceof NutritionValidationError) {
        return { ok: false, code: 'invalid', detail: `${error.path}: ${error.message.replace(/^[^:]+: /, '')}` };
    }
    const detail = error instanceof Error ? error.message : String(error);
    return { ok: false, code: fallback, detail };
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

    if (typeof text !== 'string') return { ok: false, code: 'shape', detail: 'the file is not text' };
    if (text.length > LIMITS.maxBackupChars) {
        return { ok: false, code: 'too_large', detail: `the file is larger than ${LIMITS.maxBackupChars} characters` };
    }

    let raw: unknown;
    try {
        raw = JSON.parse(text);
    } catch {
        return { ok: false, code: 'json', detail: 'the file is not valid JSON' };
    }
    if (!isRecord(raw)) return { ok: false, code: 'shape', detail: 'the file is not a backup object' };

    if (raw.app !== undefined && raw.app !== 'load') {
        return { ok: false, code: 'app', detail: `not a LOAD backup (app: ${String(raw.app)})` };
    }

    const version = raw.version === undefined ? 1 : raw.version;
    if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) {
        return { ok: false, code: 'shape', detail: `unreadable backup version: ${String(raw.version)}` };
    }
    if (version > maxVersion) {
        return { ok: false, code: 'version_newer', detail: `backup version ${version} is newer than this app reads (${maxVersion})` };
    }

    const nutritionVersion = raw.nutritionVersion === undefined ? 1 : raw.nutritionVersion;
    if (typeof nutritionVersion !== 'number' || !Number.isInteger(nutritionVersion) || nutritionVersion < 1) {
        return { ok: false, code: 'shape', detail: `unreadable nutrition version: ${String(raw.nutritionVersion)}` };
    }
    if (nutritionVersion > maxNutritionVersion) {
        return {
            ok: false,
            code: 'nutrition_version_newer',
            detail: `nutrition data version ${nutritionVersion} is newer than this app reads (${maxNutritionVersion})`,
        };
    }

    const data = isRecord(raw.data) ? raw.data : raw;
    const hasNutrition = ['foodEntries', 'savedMeals', 'settings'].some((key) => key in data);
    if (!hasNutrition) {
        return { ok: false, code: 'shape', detail: 'the file carries no log, meals or settings' };
    }

    try {
        const settingsBlock = isRecord(data.settings) ? data.settings : {};
        const settings = settingsOrDefaults(settingsBlock.nutrition, 'settings.nutrition');

        const rawEntries = data.foodEntries;
        if (rawEntries !== undefined && !Array.isArray(rawEntries)) {
            return { ok: false, code: 'shape', detail: 'foodEntries is not a list' };
        }
        const entriesIn = (rawEntries ?? []) as unknown[];
        if (entriesIn.length > LIMITS.maxEntries) {
            return { ok: false, code: 'too_large', detail: `more than ${LIMITS.maxEntries} log entries` };
        }
        const entries = entriesIn.map((entry, index) => validateEntry(entry, `foodEntries[${index}]`));
        assertUniqueIds(entries, 'foodEntries');

        const rawMeals = data.savedMeals;
        if (rawMeals !== undefined && !Array.isArray(rawMeals)) {
            return { ok: false, code: 'shape', detail: 'savedMeals is not a list' };
        }
        const mealsIn = (rawMeals ?? []) as unknown[];
        if (mealsIn.length > LIMITS.maxSavedMeals) {
            return { ok: false, code: 'too_large', detail: `more than ${LIMITS.maxSavedMeals} saved meals` };
        }
        const meals = mealsIn.map((meal, index) => validateSavedMeal(meal, `savedMeals[${index}]`));
        assertUniqueIds(meals, 'savedMeals');

        const rawFoods = data.foods;
        if (rawFoods !== undefined && !Array.isArray(rawFoods)) {
            return { ok: false, code: 'shape', detail: 'foods is not a list' };
        }
        const foodsIn = (rawFoods ?? []) as unknown[];
        if (foodsIn.length > LIMITS.maxManualFoods) {
            return { ok: false, code: 'too_large', detail: `more than ${LIMITS.maxManualFoods} typed foods` };
        }
        /* A file may only put back what the typed-input path could have made. */
        const foods = foodsIn.map((food, index) => validateImportedTypedFood(food, `foods[${index}]`));
        assertUniqueIds(foods.map((food) => ({ id: `${food.foodId}@${food.revision}` })), 'foods');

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

/** Applies a parsed backup. Restore replaces; merge adds what the device lacks. */
export async function applyNutritionImport(
    db: IDBDatabase,
    file: ParsedNutritionBackup,
    mode: RestoreMode,
    device: DeviceState,
): Promise<ImportResult> {
    return runTransaction(db, [ENTRIES_STORE, MEALS_STORE, META_STORE, FOODS_STORE], 'readwrite', async (tx) => {
        const entries = tx.objectStore(ENTRIES_STORE);
        const meals = tx.objectStore(MEALS_STORE);
        const foods = tx.objectStore(FOODS_STORE);
        const meta = tx.objectStore(META_STORE);

        const deviceSettings = settingsOrDefaults(await requestResult(meta.get(NUTRITION_SETTINGS_KEY)));
        const deviceEntryCount = await requestResult(entries.count());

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
