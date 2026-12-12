import { test, expect } from '@playwright/test';
import { appReady, emptySnapshot, seed } from './load-helpers';
import { nutritionCounts } from './nutrition-helpers';

/* The state that used to render as nothing.
 *
 * A device that has a calorie target signs in, the nutrition scope moves to the
 * account's own database as intended, and that account has no target yet, which
 * is the normal first state of every new account. The card then drew no target
 * and offered no way to set one: the element was simply absent, and the person
 * had to find Settings on their own.
 *
 * This pins the fix and nothing about the scope: the card names the state, offers
 * the target sheet, and the number it writes is the one the ring then counts down
 * from, on the card and in the log.
 */

test.describe('nutrition: an account with no target says so and offers one', () => {
    test('the day card names the missing target, sets it, and keeps it after a reload', async ({ page }) => {
        await seed(page, emptySnapshot());

        await page.goto('#today');
        await appReady(page);

        /* The card is there, and so is the state: no target, said in words, with
           the action that fixes it. */
        const card = page.locator('.ld-nt-card').first();
        await expect(card).toBeVisible();
        await expect(card.locator('[data-nt-target-prompt]')).toBeVisible();
        await expect(card).toContainText(/No calorie target yet|لسه مفيش هدف سعرات/);

        await card.getByRole('button', { name: /^(Set a target|حدد هدف)$/ }).first().click();
        const sheet = page.locator('.ld-sheet');
        await expect(sheet).toBeVisible();
        await sheet.locator('input[type="text"]').first().fill('2000');
        await sheet.getByRole('button', { name: /^(Save|حفظ)$/ }).last().click();

        /* The target is stored on the device, and the card now compares against
           it instead of asking for one. */
        await expect(card.locator('.ld-nt-card-target')).toHaveText(/2.?000/, { timeout: 15_000 });
        await expect(card.locator('[data-nt-target-prompt]')).toHaveCount(0);
        await expect.poll(async () => (await nutritionCounts(page))?.meta ?? -1, { timeout: 15_000 }).toBeGreaterThan(0);

        await page.reload();
        await appReady(page);
        await expect(page.locator('.ld-nt-card .ld-nt-card-target').first()).toHaveText(/2.?000/);

        /* And the log screen shows the same target, so the two halves agree. */
        await page.goto('#nutrition');
        await appReady(page);
        await expect(page.locator('.ld-nt-card-target').first()).toHaveText(/2.?000/);
        await expect(page.locator('.ld-nt-targetprompt')).toHaveCount(0);
    });

    test('the log screen offers the target too, and the ring counts down from it', async ({ page }) => {
        await seed(page, emptySnapshot());
        await page.goto('#nutrition');
        await appReady(page);

        const prompt = page.locator('.ld-nt-targetprompt');
        await expect(prompt).toBeVisible();
        await prompt.getByRole('button', { name: /^(Set a target|حدد هدف)$/ }).click();
        await page.locator('.ld-sheet input[type="text"]').first().fill('1800');
        await page.locator('.ld-sheet').getByRole('button', { name: /^(Save|حفظ)$/ }).last().click();

        await expect(page.locator('.ld-nt-targetprompt')).toHaveCount(0, { timeout: 15_000 });
        await expect(page.locator('.ld-nt-card-target')).toHaveText(/1.?800/);
        /* Nothing eaten yet, so what is left is the whole target, in the ring. */
        await expect(page.locator('.ld-nt-ring-big .ld-nt-num')).toHaveText(/1.?800/);
    });
});
