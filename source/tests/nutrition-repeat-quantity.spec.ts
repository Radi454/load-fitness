import { test, expect } from '@playwright/test';
import { appReady, emptySnapshot, seed } from './load-helpers';
import { nutritionCounts } from './nutrition-helpers';

/* «كرّر وجبة» with the amounts reviewable first.
 *
 * The repeat sheet reads a past day, the person picks the meal the copy goes
 * into, changes one amount, and the copy is written once: the new day holds the
 * items at the amounts that were confirmed, and the day it was copied from is
 * untouched. Before this, a repeat could only copy the amounts as they were.
 *
 * Two items are logged through «سعرات فقط», which is a real path with fixed
 * numbers, so a failure here is the repeat and not the catalog. */

const ITEMS = [
    { name: 'Fino bread', grams: '60', kcal: '160' },
    { name: 'Halawa', grams: '30', kcal: '150' },
];
const TOTAL = 310;

const WORDS = {
    en: {
        caloriesOnly: 'Calories only', foodName: 'Food name', amount: 'The amount the label is for',
        kcal: 'Calories', cont: 'Add and add another', done: 'Done', meal: 'Breakfast',
        addFood: /^(Add food|Add your first meal)$/,
        repeatOpen: 'Repeat from a past day', repeatAll: 'Repeat the whole meal',
        nextDay: 'Next day', prevDay: 'Previous day',
    },
    ar: {
        caloriesOnly: 'سعرات فقط', foodName: 'اسم الصنف', amount: 'الكمية اللي الملصق ليها',
        kcal: 'السعرات', cont: 'أضف وكمّل', done: 'خلصت', meal: 'فطار',
        addFood: /^(أضف أكل|أضف أول أكلة)$/,
        repeatOpen: 'كرّر من يوم سابق', repeatAll: 'كرّر الوجبة كلها',
        nextDay: 'اليوم التالي', prevDay: 'اليوم السابق',
    },
} as const;

async function logTwoItems(page: import('@playwright/test').Page, lang: 'en' | 'ar'): Promise<void> {
    const w = WORDS[lang];
    await page.getByRole('button', { name: w.addFood }).first().click();
    await expect(page.locator('.ld-nt-pin')).toBeVisible();
    await page.locator('.ld-nt-pin').getByRole('button', { name: w.meal, exact: true }).click();
    for (const item of ITEMS) {
        await page.getByRole('button', { name: w.caloriesOnly }).click();
        await page.getByLabel(w.foodName).fill(item.name);
        await page.getByLabel(w.amount).fill(item.grams);
        await page.getByLabel(w.kcal, { exact: true }).fill(item.kcal);
        await page.getByRole('button', { name: w.cont }).click();
        await page.waitForTimeout(150);
    }
    await page.getByRole('button', { name: w.done }).click();
    await expect(page.locator('.ld-nt-pin')).toBeHidden();
}

async function dayKcal(page: import('@playwright/test').Page): Promise<number> {
    const text = await page.locator('.ld-nt-card-big .ld-nt-num').first().innerText();
    return Number(text.replace(/[^\d.]/g, ''));
}

for (const lang of ['en', 'ar'] as const) {
    test(`${lang}: a repeated meal is written at the amounts confirmed in the sheet`, async ({ page }) => {
        const w = WORDS[lang];
        /* The profile's language is seeded, not assumed: a default profile is
           English, so an Arabic case that never set it was driving the English
           screen with Arabic selectors and waiting out its own timeout. */
        await seed(page, emptySnapshot({ settings: { ...emptySnapshot().settings, lang } }));
        await page.goto('#nutrition');
        await appReady(page);
        await logTwoItems(page, lang);
        await expect.poll(async () => dayKcal(page), { timeout: 15_000 }).toBe(TOTAL);

        const today = await page.evaluate(() => {
            const d = new Date();
            return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        });

        await page.getByRole('button', { name: w.nextDay }).click();
        await page.getByRole('button', { name: w.repeatOpen }).click();
        await page.locator('.ld-sheet input[type="date"]').first().fill(today);

        const sheet = page.locator('.ld-sheet');
        const repeatAll = sheet.getByRole('button', { name: w.repeatAll }).first();
        /* Nothing is written until a meal is picked. */
        await expect(repeatAll).toBeDisabled();
        await sheet.getByRole('button', { name: w.meal, exact: true }).click();
        await expect(repeatAll).toBeEnabled();

        /* The first item's amount is doubled before the copy is confirmed. */
        const firstAmount = sheet.locator('.ld-nt-amount-v').first();
        await firstAmount.click();
        await sheet.locator('.ld-nt-amount-i').first().fill('120');
        await sheet.locator('.ld-nt-amount-i').first().press('Enter');
        await repeatAll.click();

        /* Two entries at the confirmed amounts: the first doubled, the second as
           it was. */
        await expect.poll(async () => page.locator('.ld-nt-entry').count(), { timeout: 20_000 }).toBe(2);
        await expect.poll(async () => dayKcal(page), { timeout: 15_000 }).toBe(TOTAL + 160);
        await expect.poll(async () => (await nutritionCounts(page))?.entries ?? -1, { timeout: 15_000 }).toBe(4);

        /* The day it was copied from still holds its own two items at 310. */
        await page.getByRole('button', { name: w.prevDay }).click();
        await expect.poll(async () => dayKcal(page), { timeout: 15_000 }).toBe(TOTAL);
        await expect.poll(async () => page.locator('.ld-nt-entry').count(), { timeout: 15_000 }).toBe(2);
    });
}
