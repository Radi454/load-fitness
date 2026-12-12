import { test, expect } from '@playwright/test';
import { appReady, emptySnapshot, finishedSession, readSnapshot, seed } from './load-helpers';
import { addFromLabel, nutritionCounts } from './nutrition-helpers';

/* Nutrition acceptance, driven through the real screens on the built site.
 *
 * What this protects:
 *   1. a food typed from a label lands in the nutrition database, shows on the
 *      day log, and still shows after a reload;
 *   2. the calorie target set in settings is what the day card compares against;
 *   3. the nutrition erase clears the food log and leaves the workout half alone.
 */

test.describe('nutrition: logging through the screens', () => {
  test('a food from a label lands in the log, shows its calories, and survives a reload', async ({ page }) => {
    await seed(page, emptySnapshot());

    await addFromLabel(page, { name: 'Test yogurt', amount: '200', kcal: '629' });

    await expect.poll(async () => (await nutritionCounts(page))?.entries ?? -1, { timeout: 15_000 }).toBe(1);

    // The day log shows the food and its calories.
    await expect(page.locator('.ld-nt-num', { hasText: '629' }).first()).toBeVisible();

    // And the card on Today compares the same number.
    await page.goto('#today');
    await appReady(page);
    await expect(page.locator('.ld-nt-num', { hasText: '629' }).first()).toBeVisible();

    // A reload reads the same entry back from the device.
    await page.reload();
    await appReady(page);
    await expect(page.locator('.ld-nt-num', { hasText: '629' }).first()).toBeVisible();
    expect((await nutritionCounts(page))?.entries).toBe(1);
  });

  test('the calorie target set in settings is the one the card compares against', async ({ page }) => {
    await seed(page, emptySnapshot());
    await addFromLabel(page, { name: 'Test yogurt', amount: '200', kcal: '629' });

    await page.goto('#settings');
    await appReady(page);
    await page.getByRole('button', { name: 'Set a target' }).click();
    await page.getByPlaceholder('For example 2000').fill('2000');
    await page.getByRole('button', { name: 'Save', exact: true }).first().click();
    await expect(page.getByRole('button', { name: 'Change' }).first()).toBeVisible();

    // The target is stored, and the card compares the day against it.
    await page.goto('#today');
    await appReady(page);
    await expect(page.locator('.ld-nt-card-target').first()).toHaveText(/2.?000/);

    await page.reload();
    await appReady(page);
    await expect(page.locator('.ld-nt-card-target').first()).toHaveText(/2.?000/);
    // And it is on the device, not only in memory.
    expect((await nutritionCounts(page))?.meta).toBeGreaterThan(0);
  });

  test('erase in nutrition settings clears the food log and touches no workout data', async ({ page }) => {
    await seed(page, emptySnapshot({ sessions: [finishedSession()] }));
    await addFromLabel(page, { name: 'Test yogurt', amount: '200', kcal: '629' });
    expect((await nutritionCounts(page))?.entries).toBe(1);

    await page.goto('#settings');
    await appReady(page);
    await page.getByRole('button', { name: 'Erase', exact: true }).click();
    await page.getByRole('button', { name: 'Erase the food log, saved meals and target' }).click();

    await expect.poll(async () => (await nutritionCounts(page))?.entries ?? -1, { timeout: 15_000 }).toBe(0);

    // The workout half is untouched.
    expect((await readSnapshot(page))?.sessions.map((s) => s.id)).toEqual(['fixture-finished']);
  });
});
