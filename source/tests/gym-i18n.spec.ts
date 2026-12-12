import { test, expect } from '@playwright/test';
import { doneCount, firstDone, openGym, shown, tap } from './gym-helpers';

/* The screen in both languages at both phone widths the request names.
 *
 * Three things per language and width: the direction is the language's, the numbers
 * are Latin digits even in Arabic (the request asks for that explicitly), and the
 * primary action of the step is inside the viewport, so it is reachable with the
 * thumb that is holding the phone.
 */

const widths = [
  { width: 360, height: 800, name: '360' },
  { width: 390, height: 844, name: '390' },
] as const;

for (const size of widths) {
  test(`Arabic at ${size.name} is RTL, in Latin digits, with the primary action on screen`, async ({ page }) => {
    await page.setViewportSize({ width: size.width, height: size.height });
    await openGym(page, { lang: 'ar', defaultWeight: 20, defaultReps: 10, rest: 0 });

    await expect(page.locator('.ld-app'), 'the app is laid out right to left').toHaveAttribute('dir', 'rtl');

    const weight = await shown(page, 'weight');
    expect(weight, 'the weight is the default').toBe(20);
    const weightText = await page.locator('[data-gym="weight"]').first().innerText();
    expect(weightText, 'Arabic screens still show Latin digits').not.toMatch(/[٠-٩]/);

    const primary = page.getByRole('button', { name: /^(سجّل المجموعة|سجل المجموعة)$/ }).first();
    await expect(primary, 'the Arabic primary action is there').toBeVisible();
    const box = await primary.boundingBox();
    expect(box, 'the primary action has a box').not.toBeNull();
    expect(box!.y + box!.height, 'the primary action is inside the viewport').toBeLessThanOrEqual(size.height);

    await tap(page, 'ar', 'logSet');
    await expect.poll(async () => (await firstDone(page))?.done ?? false).toBe(true);
    expect(await doneCount(page)).toBe(1);
  });

  test(`English at ${size.name} is LTR with the primary action on screen`, async ({ page }) => {
    await page.setViewportSize({ width: size.width, height: size.height });
    await openGym(page, { lang: 'en', defaultWeight: 20, defaultReps: 10, rest: 0 });

    await expect(page.locator('.ld-app'), 'the app is laid out left to right').toHaveAttribute('dir', 'ltr');
    expect(await shown(page, 'weight')).toBe(20);

    const primary = page.getByRole('button', { name: /^log set$/i }).first();
    await expect(primary).toBeVisible();
    const box = await primary.boundingBox();
    expect(box, 'the primary action has a box').not.toBeNull();
    expect(box!.y + box!.height, 'the primary action is inside the viewport').toBeLessThanOrEqual(size.height);

    await tap(page, 'en', 'logSet');
    await expect.poll(async () => (await firstDone(page))?.done ?? false).toBe(true);
    expect(await doneCount(page)).toBe(1);
  });
}
