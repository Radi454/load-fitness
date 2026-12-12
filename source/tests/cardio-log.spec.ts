import { test, expect } from '@playwright/test';
import { appReady, emptySnapshot, seed } from './load-helpers';

/* The cardio log shows every number the form collects.
 *
 * The incline was collected by the form, written into the entry as
 * `incline: incline || undefined`, and then read by nothing: a person typed a
 * treadmill incline, the number was stored, and it was never visible again. The
 * field has been in the tree since the cardio screen landed, so the check is
 * written against the log row a person reads, not against the store.
 *
 * The Arabic case is the same check because the row is the one place where the
 * number and its sign are read inside a right-to-left line: without an explicit
 * direction, "12%" is drawn as "%12" and the reader is told the wrong thing.
 */

const LOG = { en: 'Save cardio', ar: 'احفظ الكارديو' };
const INCLINE = { en: 'Incline', ar: 'الميل' };

async function logIncline(page: any, lang: 'en' | 'ar') {
    /* The stepper shows its number as a button; tapping it turns the number into
       an input, which is how a person types an incline that is not one tap away. */
    const field = page.locator('label', { hasText: INCLINE[lang] });
    await field.locator('.ld-num-v').click();
    await field.getByLabel(INCLINE[lang], { exact: true }).fill('12');
    await field.getByLabel(INCLINE[lang], { exact: true }).press('Enter');
    await page.getByRole('button', { name: LOG[lang] }).click();
    const row = page.locator('.ld-listrow').first();
    await expect(row).toBeVisible();
    return row;
}

test('a logged cardio entry shows its incline in the log row', async ({ page }) => {
    await seed(page, emptySnapshot());
    await page.goto('#cardio');
    await appReady(page);

    const row = await logIncline(page, 'en');
    await expect(row, 'the log row shows the incline that was logged').toContainText('12%');
});

test('the incline is not reordered in the Arabic log row', async ({ page }) => {
    await seed(page, emptySnapshot());
    await page.goto('#settings');
    await appReady(page);
    await page.getByRole('button', { name: 'العربية' }).first().click();
    await page.goto('#cardio');
    await appReady(page);

    const row = await logIncline(page, 'ar');
    await expect(row).toContainText('12%');
    /* The sign belongs to the number, so the number comes first on screen. A row
       that draws "%12" reads as a different quantity and this is what catches it. */
    const dir = await row.locator('span[dir="ltr"]', { hasText: '12%' }).count();
    expect(dir, 'the incline is isolated from the right-to-left line').toBe(1);
});
