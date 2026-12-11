import type { Page } from '@playwright/test';

/* Helpers for the nutrition acceptance tests.
 *
 * The nutrition half keeps its own database. Its name carries the build's
 * storage suffix, so the suite looks the name up in the page instead of pinning
 * one: the same tests have to follow whichever build they are pointed at
 * (production has no suffix, the preview build carries one).
 */

export type NutritionCounts = { entries: number; meals: number; foods: number; meta: number };

/** Names of the nutrition databases that exist in this profile, longest first. */
export async function nutritionDbNames(page: Page): Promise<string[]> {
    return page.evaluate(async () => {
        const list = indexedDB.databases ? await indexedDB.databases() : [];
        return list
            .map((d) => d.name || '')
            .filter((n) => n.indexOf('load-nutrition') === 0)
            .sort((a, b) => b.length - a.length);
    });
}

export async function nutritionCounts(page: Page): Promise<NutritionCounts | null> {
    const [name] = await nutritionDbNames(page);
    return name ? nutritionCountsIn(page, name) : null;
}

/** The counts in one named nutrition database, so a check can name whose log it is
 *  instead of taking whichever name sorts longest. */
export async function nutritionCountsIn(page: Page, dbName: string): Promise<NutritionCounts | null> {
    return page.evaluate(async (name) => {
        const db: IDBDatabase = await new Promise((resolve, reject) => {
            const req = indexedDB.open(name);
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
        });
        const count = (store: string) =>
            new Promise<number>((resolve) => {
                try {
                    const tx = db.transaction(store, 'readonly');
                    const req = tx.objectStore(store).count();
                    req.onsuccess = () => resolve(req.result);
                    req.onerror = () => resolve(-1);
                } catch {
                    resolve(-1);
                }
            });
        const out = { entries: await count('entries'), meals: await count('savedMeals'), foods: await count('foods'), meta: await count('meta') };
        db.close();
        return out;
    }, dbName);
}

/** Logs one food through the real screen: day log -> add -> from a label. */
export async function addFromLabel(
    page: Page,
    { name, amount, kcal }: { name: string; amount: string; kcal: string },
): Promise<void> {
    await page.goto('#nutrition');
    const open = page.getByRole('button', { name: /^(Add food|Add your first meal)$/ }).first();
    await open.click();
    await page.getByRole('button', { name: 'Add from a label' }).click();
    await page.getByLabel(/Food name/).fill(name);
    await page.getByLabel(/The amount the label is for/).fill(amount);
    await page.getByLabel(/^Calories/).fill(kcal);
    const before = (await nutritionCounts(page))?.entries ?? 0;
    await page.getByRole('button', { name: 'Save and add' }).click();
    // Wait for the write itself on the device, not for the sheet: the count is
    // what the app has durably stored.
    const deadline = Date.now() + 15_000;
    while (Date.now() < deadline) {
        if (((await nutritionCounts(page))?.entries ?? 0) > before) break;
        await page.waitForTimeout(100);
    }
    await page.getByRole('button', { name: 'Save and add' }).waitFor({ state: 'detached', timeout: 15_000 });
}
