import { test, expect } from '@playwright/test';
import { appReady, emptySnapshot, seed } from './load-helpers';

/* The card follows the record instead of reading it once.
 *
 * A person sets a target on the log screen and taps through to اليوم in the same
 * breath. The save is a device write that can land a few milliseconds after the
 * Today card has mounted, and the card used to read the record once, at mount:
 * the target then stayed absent for good, which is what the acceptance run saw
 * as a red that went green the moment tracing slowed every action down.
 *
 * These tests press the button and change the tab with no wait in between, which
 * is the failing path. They fail if the card ever goes back to a one-shot read. */

test.describe('nutrition: the Today card follows a write that lands after it mounted', () => {
    test('a target set on the log screen is on the card after an immediate tab change', async ({ page }) => {
        await seed(page, emptySnapshot());
        await page.goto('#nutrition');
        await appReady(page);

        await page.locator('.ld-nt-targetprompt').getByRole('button', { name: /^(Set a target|حدد هدف)$/ }).click();
        await page.locator('.ld-sheet input[type="text"]').first().fill('2100');
        /* Press Save, then change the tab in the next statement: no settle time. */
        await page.locator('.ld-sheet').getByRole('button', { name: /^(Save|حفظ)$/ }).last().click();
        await page.goto('#today');

        await expect(page.locator('.ld-nt-card .ld-nt-card-target').first()).toHaveText(/2.?100/, { timeout: 15_000 });
        await expect(page.locator('.ld-nt-card [data-nt-target-prompt]')).toHaveCount(0);
    });

    test('a food logged on the log screen is counted on the card after an immediate tab change', async ({ page }) => {
        await seed(page, emptySnapshot());
        await page.goto('#nutrition');
        await appReady(page);

        await page.getByRole('button', { name: /^(Add food|Add your first meal)$/ }).first().click();
        await page.getByRole('button', { name: 'Calories only' }).click();
        await page.getByLabel('Food name').fill('Test yogurt');
        await page.getByLabel('The amount the label is for').fill('200');
        await page.getByLabel('Calories', { exact: true }).fill('629');
        await page.getByRole('button', { name: 'Add and add another' }).click();
        await page.getByRole('button', { name: 'Done' }).click();
        /* No wait: the card mounts while the write is still settling. */
        await page.goto('#today');

        await expect(page.locator('.ld-nt-card .ld-nt-num', { hasText: '629' }).first()).toBeVisible({ timeout: 15_000 });
    });
});
