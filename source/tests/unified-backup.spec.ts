import { test, expect } from '@playwright/test';
import { appReady, emptySnapshot, finishedSession, readSnapshot, seed, settle } from './load-helpers';
import { addFromLabel, nutritionCounts } from './nutrition-helpers';

/* The unified backup, end to end on the built site.
 *
 * This is the reviewer's scenario: keep one file, erase everything, restore the
 * file on an empty device, reload, and find both halves back: the workout log,
 * the food log and the calorie target. A restore that only brings back one half
 * is the failure this test exists for.
 */

test.describe('unified backup: export, erase, restore, reload', () => {
  test('one file carries both halves and brings both back after an erase', async ({ page }) => {
    await seed(page, emptySnapshot({ sessions: [finishedSession()] }));
    await addFromLabel(page, { name: 'Test yogurt', amount: '200', kcal: '629' });

    await page.goto('#settings');
    await appReady(page);

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Download a backup file' }).click(),
    ]);
    const file = await download.path();
    expect(file).toBeTruthy();
    const text = await (await import('node:fs/promises')).readFile(file!, 'utf8');

    const parsed = JSON.parse(text) as { data?: Record<string, unknown> };
    const data = (parsed.data && typeof parsed.data === 'object' ? parsed.data : parsed) as Record<string, unknown>;
    // Both halves are in the one file.
    expect(Array.isArray(data.sessions)).toBe(true);
    expect((data.sessions as unknown[]).length).toBe(1);
    const nutritionKey = ['foodEntries', 'nutrition', 'entries'].find((k) => k in data);
    expect(nutritionKey, 'the backup carries the food log too').toBeTruthy();
    expect((data[nutritionKey!] as unknown[]).length).toBe(1);

    // Erase both halves through their own screens.
    await page.getByRole('button', { name: 'Erase training data' }).click();
    await page.getByRole('button', { name: 'Tap again to erase' }).click();
    await expect.poll(async () => (await readSnapshot(page))?.sessions.length ?? -1, { timeout: 15_000 }).toBe(0);

    await page.getByRole('button', { name: 'Erase', exact: true }).click();
    await page.getByRole('button', { name: 'Erase the food log, saved meals and target' }).click();
    await expect.poll(async () => (await nutritionCounts(page))?.entries ?? -1, { timeout: 15_000 }).toBe(0);

    // Restore the same file.
    await page.getByRole('button', { name: 'Restore this backup' }).first().click();
    await page.getByPlaceholder('{ }').fill(text);
    await page.getByRole('button', { name: 'Restore this backup' }).last().click();
    await settle(page);

    await expect.poll(async () => (await readSnapshot(page))?.sessions.length ?? -1, { timeout: 20_000 }).toBe(1);
    await expect.poll(async () => (await nutritionCounts(page))?.entries ?? -1, { timeout: 20_000 }).toBe(1);

    // The reviewer's check: a reload keeps everything.
    await page.reload();
    await appReady(page);
    expect((await readSnapshot(page))?.sessions.map((s) => s.id)).toEqual(['fixture-finished']);
    expect((await nutritionCounts(page))?.entries).toBe(1);
    await page.goto('#today');
    await appReady(page);
    await expect(page.locator('.ld-nt-num', { hasText: '629' }).first()).toBeVisible();
  });
});
