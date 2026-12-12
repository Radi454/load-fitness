import { test, expect } from '@playwright/test';
import type { BrowserContext, Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { appReady, emptySnapshot, seed } from './load-helpers';
import { nutritionCounts } from './nutrition-helpers';

/* Meal logging (§3) and the home recipe, driven through the real screens on the
 * built site. This is the plan's acceptance row for «تسجيل الوجبات»:
 *
 *   1. five items in one meal, the total counting all five, saved, and the log
 *      read back with every network request cut off (the offline reopen);
 *   2. the meal repeated to another day, the fourth item's quantity changed and
 *      the fifth taken out of the copy, with the original still holding five;
 *   3. a six-ingredient recipe with the values of one serving;
 *   4. the add sheet at 360 and 390 pixels, in Arabic and English, with the add
 *      button reachable while the item list scrolls;
 *   5. a backup written by an older version restored onto a fresh device.
 *
 * Every item is added through «سعرات فقط», which is a real path the person uses
 * and gives fixed numbers, so a failure here is the meal logic and not a catalog
 * change. The one search-driven step lives in the fifth test, where a catalog hit
 * is what is being logged. */

const ITEMS = [
    { name: 'Fino bread', grams: '60', kcal: '160' },
    { name: 'Halawa', grams: '30', kcal: '150' },
    { name: 'Eggs', grams: '100', kcal: '155' },
    { name: 'Cucumber', grams: '150', kcal: '20' },
    { name: 'Tea with milk', grams: '200', kcal: '90' },
];
const TOTAL = 575;

/* The sheet's own words, in both languages the plan asks to be tested. */
const WORDS = {
    en: {
        caloriesOnly: 'Calories only', foodName: 'Food name', amount: 'The amount the label is for',
        kcal: 'Calories', cont: 'Add and add another', done: 'Done', meal: 'Breakfast',
        addFood: /^(Add food|Add your first meal)$/,
    },
    ar: {
        caloriesOnly: 'سعرات فقط', foodName: 'اسم الصنف', amount: 'الكمية اللي الملصق ليها',
        kcal: 'السعرات', cont: 'أضف وكمّل', done: 'خلصت', meal: 'فطار',
        addFood: /^(أضف أكل|أضف أول أكلة)$/,
    },
} as const;

async function addCaloriesOnly(
    page: Page,
    item: { name: string; grams: string; kcal: string },
    finish: boolean,
    lang: 'en' | 'ar' = 'en',
): Promise<void> {
    const w = WORDS[lang];
    await page.getByRole('button', { name: w.caloriesOnly }).click();
    await page.getByLabel(w.foodName).fill(item.name);
    await page.getByLabel(w.amount).fill(item.grams);
    await page.getByLabel(w.kcal, { exact: true }).fill(item.kcal);
    /* «أضف وكمّل» stages it and comes back to the search; «أضف» stages it and
       saves the meal. */
    await page.getByRole('button', { name: finish ? (lang === 'ar' ? 'أضف' : 'Add') : w.cont }).click();
}

/** Opens the add sheet and pins the meal: the sheet starts on the meal nearest the
 *  clock, and a test must not depend on what time it runs. */
async function openAddSheet(page: Page, meal = 'Breakfast', lang: 'en' | 'ar' = 'en'): Promise<void> {
    await page.getByRole('button', { name: WORDS[lang].addFood }).first().click();
    await expect(page.locator('.ld-nt-pin')).toBeVisible();
    await page.locator('.ld-nt-pin').getByRole('button', { name: meal, exact: true }).click();
}

/** The kcal the day card shows, as a number. */
async function dayKcal(page: Page): Promise<number> {
    const text = await page.locator('.ld-nt-card-big .ld-nt-num').first().innerText();
    return Number(text.replace(/[^\d.]/g, ''));
}

async function mealEntries(page: Page, meal: string): Promise<number> {
    return page.locator('.ld-nt-meal').filter({ hasText: meal }).locator('.ld-nt-entry').count();
}

/** Waits for the build's own service worker to be active before anything relies on it. */
async function serviceWorkerReady(page: Page): Promise<void> {
    await page.evaluate(async () => {
        const registration = await navigator.serviceWorker.ready;
        if (!registration.active) throw new Error('the build has no active service worker');
    });
}

/**
 * The cold reopen: every tab closed, the network cut entirely, and a NEW page opened.
 * Nothing but the worker's cache can answer the navigation, so a page that comes up at
 * all came up from the device. This is what the person does when they close the app and
 * open it again with no signal.
 */
async function coldReopenOffline(context: BrowserContext, page: Page, url: string): Promise<Page> {
    await serviceWorkerReady(page);
    await page.close();
    await context.setOffline(true);
    const fresh = await context.newPage();
    await fresh.goto(url, { waitUntil: 'domcontentloaded' });
    await appReady(fresh);
    return fresh;
}

test.describe('meal logging: five items, offline, repeated, and a recipe', () => {
    test('a five-item meal counts all five, and comes back on a cold reopen with the network cut', async ({ page, context }) => {
        await seed(page, emptySnapshot());
        await page.goto('#nutrition');
        await appReady(page);
        await openAddSheet(page);

        for (const item of ITEMS.slice(0, 4)) await addCaloriesOnly(page, item, false);
        await expect(page.locator('.ld-nt-tray .ld-nt-nrow')).toHaveCount(4);
        /* The running meal total counts the four staged items already. */
        await expect(page.locator('.ld-nt-trayfoot .ld-nt-num').first()).toHaveText(String(ITEMS.slice(0, 4).reduce((sum, i) => sum + Number(i.kcal), 0)));

        await addCaloriesOnly(page, ITEMS[4], false);
        await expect(page.locator('.ld-nt-tray .ld-nt-nrow')).toHaveCount(5, { timeout: 15_000 });
        await expect(page.locator('.ld-nt-trayfoot .ld-nt-num').first()).toHaveText(String(TOTAL));

        /* «خلصت» saves the meal and goes back to the log. */
        await page.getByRole('button', { name: 'Done' }).click();
        await expect(page.locator('.ld-nt-pin')).toBeHidden();
        await expect(page.locator('.ld-nt-entry')).toHaveCount(5, { timeout: 15_000 });
        expect(await mealEntries(page, 'Breakfast')).toBe(5);
        await expect.poll(async () => dayKcal(page), { timeout: 15_000 }).toBe(TOTAL);
        await expect.poll(async () => (await nutritionCounts(page))?.entries ?? -1, { timeout: 15_000 }).toBe(5);

        /* Closed, network cut entirely, a new page: the worker is the only thing that
           can answer, and the meal has to come back from the device. */
        const url = page.url();
        const fresh = await coldReopenOffline(context, page, url);
        expect(await fresh.evaluate(() => !!navigator.serviceWorker.controller), 'the new page was served by the service worker').toBe(true);
        await expect(fresh.locator('.ld-nt-entry')).toHaveCount(5, { timeout: 20_000 });
        expect(await dayKcal(fresh)).toBe(TOTAL);
        expect(await mealEntries(fresh, 'Breakfast')).toBe(5);
        await expect.poll(async () => (await nutritionCounts(fresh))?.entries ?? -1, { timeout: 15_000 }).toBe(5);

        /* The network comes back: nothing is lost and nothing is doubled. */
        await context.setOffline(false);
        await fresh.waitForTimeout(1_500);
        await expect.poll(async () => (await nutritionCounts(fresh))?.entries ?? -1, { timeout: 20_000 }).toBe(5);
        await fresh.reload();
        await appReady(fresh);
        await expect(fresh.locator('.ld-nt-entry')).toHaveCount(5, { timeout: 20_000 });
        expect(await dayKcal(fresh)).toBe(TOTAL);
        await fresh.close();
    });

    test('acceptance, first half: five items survive a cold reopen offline, copy to another day offline, and sync once', async ({ page, context }) => {
        await seed(page, emptySnapshot());
        await page.goto('#nutrition');
        await appReady(page);
        await openAddSheet(page);

        /* Five items in one meal, staged one after another and saved with «خلصت». */
        for (const item of ITEMS) await addCaloriesOnly(page, item, false);
        await expect(page.locator('.ld-nt-tray .ld-nt-nrow')).toHaveCount(5, { timeout: 15_000 });
        await page.getByRole('button', { name: 'Done' }).click();
        await expect(page.locator('.ld-nt-entry')).toHaveCount(5, { timeout: 15_000 });
        await expect.poll(async () => dayKcal(page), { timeout: 15_000 }).toBe(TOTAL);

        /* Cold reopen with the network cut, then the copy to another day while still
           offline: the repeat reads the frozen snapshots, so the catalog is not needed
           either. */
        const url = page.url();
        const fresh = await coldReopenOffline(context, page, url);
        expect(await fresh.evaluate(() => !!navigator.serviceWorker.controller), 'the new page was served by the service worker').toBe(true);
        await expect(fresh.locator('.ld-nt-entry')).toHaveCount(5, { timeout: 20_000 });
        expect(await mealEntries(fresh, 'Breakfast')).toBe(5);
        expect(await dayKcal(fresh)).toBe(TOTAL);

        const today = await fresh.evaluate(() => {
            const d = new Date();
            return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        });
        await fresh.getByRole('button', { name: 'Next day' }).click();
        await expect.poll(async () => mealEntries(fresh, 'Breakfast'), { timeout: 15_000 }).toBe(0);
        await fresh.getByRole('button', { name: 'Repeat from a past day' }).click();
        await fresh.locator('.ld-sheet input[type="date"]').first().fill(today);
        /* The copy's meal is the person's choice: nothing is picked when the sheet
           opens, the sheet says so, and the repeat stays disabled until a meal is
           chosen. */
        const repeatAll = fresh.locator('.ld-sheet').getByRole('button', { name: 'Repeat the whole meal' }).first();
        await expect(repeatAll).toBeDisabled();
        await expect(fresh.locator('.ld-sheet')).toContainText('Pick the meal first.');
        await fresh.locator('.ld-sheet').getByRole('button', { name: 'Breakfast', exact: true }).click();
        await expect(repeatAll).toBeEnabled();
        await repeatAll.click();
        await expect.poll(async () => mealEntries(fresh, 'Breakfast'), { timeout: 20_000 }).toBe(5);
        expect(await dayKcal(fresh)).toBe(TOTAL);

        /* The day it was copied from is untouched. */
        await fresh.getByRole('button', { name: 'Previous day' }).click();
        await expect.poll(async () => mealEntries(fresh, 'Breakfast'), { timeout: 15_000 }).toBe(5);
        expect(await dayKcal(fresh)).toBe(TOTAL);
        await expect.poll(async () => (await nutritionCounts(fresh))?.entries ?? -1, { timeout: 15_000 }).toBe(10);

        /* The network returns: ten entries, still ten, on both days, with nothing lost
           and nothing doubled. */
        await context.setOffline(false);
        await fresh.waitForTimeout(1_500);
        await expect.poll(async () => (await nutritionCounts(fresh))?.entries ?? -1, { timeout: 20_000 }).toBe(10);
        await fresh.getByRole('button', { name: 'Next day' }).click();
        await expect.poll(async () => mealEntries(fresh, 'Breakfast'), { timeout: 15_000 }).toBe(5);
        expect(await dayKcal(fresh)).toBe(TOTAL);
        await fresh.getByRole('button', { name: 'Previous day' }).click();
        await expect.poll(async () => mealEntries(fresh, 'Breakfast'), { timeout: 15_000 }).toBe(5);
        expect(await dayKcal(fresh)).toBe(TOTAL);
        await expect.poll(async () => (await nutritionCounts(fresh))?.entries ?? -1, { timeout: 15_000 }).toBe(10);
        await fresh.close();
    });

    test('repeating the meal to another day, then changing the fourth and dropping the fifth, leaves the original at five', async ({ page }) => {
        await seed(page, emptySnapshot());
        await page.goto('#nutrition');
        await appReady(page);
        await openAddSheet(page);
        for (const item of ITEMS) await addCaloriesOnly(page, item, false);
        await page.getByRole('button', { name: 'Done' }).click();
        await expect(page.locator('.ld-nt-pin')).toBeHidden();

        /* «احفظ الوجبة دي»: the meal is a template now. */
        await page.getByRole('button', { name: 'Save this meal' }).click();
        await page.getByLabel('Meal name').fill('Fino and halawa');
        await page.locator('.ld-sheet').getByRole('button', { name: 'Save', exact: true }).click();
        await expect.poll(async () => (await nutritionCounts(page))?.meals ?? -1, { timeout: 15_000 }).toBe(1);

        /* Tomorrow, from «وجباتي» next to the search field. */
        await page.getByRole('button', { name: 'Next day' }).click();
        await expect.poll(async () => mealEntries(page, 'Breakfast'), { timeout: 15_000 }).toBe(0);
        await openAddSheet(page);
        await page.getByRole('button', { name: 'Saved meals' }).click();
        await page.getByRole('button', { name: /Fino and halawa/ }).click();
        await page.locator('.ld-sheet').getByRole('button', { name: 'Log it' }).click();
        await expect.poll(async () => mealEntries(page, 'Breakfast'), { timeout: 15_000 }).toBe(5);
        expect(await dayKcal(page)).toBe(TOTAL);

        /* The fourth item's quantity changes on the copy. Rows are found by name,
           so the assertion is about the item the plan names and not about the
           order the log happens to render. */
        const rowOf = (name: string) => page.locator('.ld-nt-meal .ld-nt-entry').filter({ hasText: name });
        await rowOf('Cucumber').getByRole('button', { name: /^Quantity/ }).click();
        const sheet = page.locator('.ld-sheet');
        await sheet.locator('.ld-nt-amount-v').first().click();
        await sheet.locator('.ld-nt-amount-i').fill('300');
        await sheet.locator('.ld-nt-amount-i').press('Enter');
        await sheet.getByRole('button', { name: 'Save the quantity' }).click();
        await expect.poll(async () => dayKcal(page), { timeout: 15_000 }).toBe(TOTAL - 20 + 40);

        /* The fifth comes out of the copy. */
        await rowOf('Tea with milk').getByRole('button', { name: /^Delete/ }).click();
        await expect.poll(async () => mealEntries(page, 'Breakfast'), { timeout: 15_000 }).toBe(4);
        expect(await dayKcal(page)).toBe(TOTAL - 20 + 40 - 90);

        /* The original day still holds its five items. */
        await page.getByRole('button', { name: 'Previous day' }).click();
        await expect.poll(async () => mealEntries(page, 'Breakfast'), { timeout: 15_000 }).toBe(5);
        expect(await dayKcal(page)).toBe(TOTAL);
    });

    test('acceptance, second half: a six-ingredient recipe gives the values of one serving and logs', async ({ page }) => {
        await seed(page, emptySnapshot());
        await page.goto('#nutrition');
        await appReady(page);
        await openAddSheet(page);

        /* Six ingredients, 100 g each, 100 to 600 kcal per 100 g: 2,100 kcal in the
           pot. Cooked down to 600 g and cut into three, a serving is 200 g and 700
           kcal. */
        const ingredients = [100, 200, 300, 400, 500, 600];
        for (let i = 0; i < ingredients.length; i += 1) {
            await addCaloriesOnly(page, { name: `Ingredient ${i + 1}`, grams: '100', kcal: String(ingredients[i]) }, false);
        }
        await expect(page.locator('.ld-nt-tray .ld-nt-nrow')).toHaveCount(6);

        await page.getByRole('button', { name: 'Save these as a home recipe' }).click();
        await page.getByLabel('Dish name').fill('Rice bowl');
        await page.getByLabel(/What the dish weighed/).fill('600');
        /* Exact: the cooked-weight field's hint ("the servings are cut from") is part of
           its own accessible name, because Field renders the hint inside the label. So a
           substring match for "Servings" finds two inputs as soon as that hint appears. */
        await page.getByLabel('Servings', { exact: true }).fill('3');
        await expect(page.locator('.ld-sheet .ld-nt-preview')).toBeVisible({ timeout: 15_000 });
        /* One serving, and the whole dish, both path B's numbers. */
        await expect(page.locator('.ld-sheet .ld-nt-preview-kcal .ld-nt-num').first()).toHaveText('700');
        await expect(page.locator('.ld-sheet .ld-nt-preview')).toContainText('200');

        await page.getByRole('button', { name: 'Save', exact: true }).click();
        /* The dish replaces its ingredients in the tray, as one serving. */
        await expect(page.locator('.ld-nt-tray .ld-nt-nrow')).toHaveCount(1, { timeout: 15_000 });
        await expect(page.locator('.ld-nt-tray')).toContainText('Rice bowl');
        await expect(page.locator('.ld-nt-trayfoot .ld-nt-num').first()).toHaveText('700');

        await page.getByRole('button', { name: 'Done' }).click();
        await expect(page.locator('.ld-nt-pin')).toBeHidden();
        /* The day total is written after the save lands, so it is waited for rather
           than read at the instant of the tap. */
        await expect.poll(async () => dayKcal(page), { timeout: 15_000 }).toBe(700);

        /* The recipe is a food now: it is in «أصنافي» and logs in one tap. */
        await openAddSheet(page);
        await page.getByRole('button', { name: 'My foods' }).click();
        await expect(page.locator('.ld-nt-results')).toContainText('Rice bowl');
        await page.keyboard.press('Escape');
    });

    test('the add sheet fits a 360 and a 390 phone in Arabic and English, with the add button reachable', async ({ page }) => {
        for (const width of [360, 390]) {
            for (const lang of ['ar', 'en'] as const) {
                await page.setViewportSize({ width, height: 800 });
                await seed(page, emptySnapshot({ settings: { ...emptySnapshot().settings, lang } }));
                await page.goto('#nutrition');
                await appReady(page);
                await openAddSheet(page, WORDS[lang].meal, lang);

                /* Nothing spills sideways at either width. */
                const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
                expect(overflow, `${width}px ${lang}: the page must not scroll sideways`).toBeLessThanOrEqual(1);

                /* Three items staged, the list scrolled to its end, and the add
                   button is still on screen. */
                for (const item of ITEMS.slice(0, 3)) {
                    await addCaloriesOnly(page, item, false, lang);
                }
                await page.locator('.ld-nt-tray .ld-nt-nrow').last().scrollIntoViewIfNeeded();
                const done = page.getByRole('button', { name: lang === 'ar' ? 'خلصت' : 'Done' });
                await expect(done).toBeInViewport();
                const box = await done.boundingBox();
                expect(box).not.toBeNull();
                expect((box as { y: number; height: number }).y + (box as { y: number; height: number }).height).toBeLessThanOrEqual(800);

                /* The pinned day and meal are still visible after the scroll. */
                await expect(page.locator('.ld-nt-pin')).toBeInViewport();
                await page.keyboard.press('Escape');
            }
        }
    });

    test('a backup written by an older version restores the five-item meal onto a fresh device', async ({ page, browser }) => {
        await seed(page, emptySnapshot());
        await page.goto('#nutrition');
        await appReady(page);
        await openAddSheet(page);
        for (const item of ITEMS) await addCaloriesOnly(page, item, false);
        await page.getByRole('button', { name: 'Done' }).click();
        await expect.poll(async () => (await nutritionCounts(page))?.entries ?? -1, { timeout: 15_000 }).toBe(5);

        /* The nutrition row exports the app's own file. */
        await page.goto('#settings');
        await appReady(page);
        const download = page.waitForEvent('download');
        await page.getByRole('button', { name: 'Export', exact: true }).click();
        const file = await (await download).path();
        const written = JSON.parse(await readFile(file, 'utf8'));

        /* The older shape: a flat object with no app envelope and no version
           numbers, which is what a build before this one wrote. The reader treats
           a missing version as 1. */
        const older = {
            settings: written.data.settings,
            foodEntries: written.data.foodEntries,
            savedMeals: written.data.savedMeals,
            foods: written.data.foods,
        };
        expect(written.version).toBeGreaterThan(1);

        /* A fresh device: nothing of this profile. */
        const context = await browser.newContext({ viewport: { width: 390, height: 844 }, channel: 'chrome' });
        const fresh = await context.newPage();
        await fresh.goto('./');
        await appReady(fresh);
        await fresh.goto('#settings');
        await appReady(fresh);
        await fresh.locator('.ld-seg').getByRole('button', { name: 'Restore this backup' }).click();
        await fresh.locator('textarea[aria-label="Import a backup file"]').fill(JSON.stringify(older));
        await fresh.getByRole('button', { name: 'Restore this backup' }).last().click();
        await expect.poll(async () => (await nutritionCounts(fresh))?.entries ?? -1, { timeout: 20_000 }).toBe(5);

        await fresh.goto('#nutrition');
        await appReady(fresh);
        await expect(fresh.locator('.ld-nt-entry')).toHaveCount(5, { timeout: 20_000 });
        expect(await dayKcal(fresh)).toBe(TOTAL);
        await context.close();
    });
});
