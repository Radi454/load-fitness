/* Nutrition settings: the optional calorie target and whether the Today card
 * shows (plan §2.1 and §4, path B).
 *
 * They live in the same database as the log, so a restore that replaces the log
 * can bring the target back with it, and a merge can leave the device's own
 * target alone. */
import { META_STORE, requestResult, runTransaction } from './db';
import { settingsOrDefaults, validateNutritionSettings } from './validate';
import type { NutritionSettings } from '../contracts/backup';

export const NUTRITION_SETTINGS_KEY = 'nutrition.settings';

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
