/* The names a screen reader reads (review batch 2, 14 Dec 2026: «أسماء أزرار
 * الوجبات والإعدادات لقارئ الشاشة»).
 *
 * A button whose name only exists in a glyph, an aria-hidden icon or a CSS
 * ::before is a button a screen reader announces as "button". These are the
 * controls the review named, asked for the way a person using one would: by
 * role and name, in both languages. Nothing here asserts styling.
 */
import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { emptySnapshot, seed, settle } from './load-helpers';

const LANGS = ['ar', 'en'] as const;

const WORDS = {
    ar: {
        add: /أضف أكل|أضف أول أكلة/,
        meals: ['فطار', 'غدا', 'عشا', 'سناك'],
        logTitle: 'سجل الأكل',
        target: /حدد هدف|تغيير/,
        export: 'صدّر',
        erase: 'امسح',
        showCard: /أظهر التغذية في اليوم/,
    },
    en: {
        add: /Add food|Add your first meal/,
        meals: ['Breakfast', 'Lunch', 'Dinner', 'Snack'],
        logTitle: 'Food log',
        target: /Set a target|Change/,
        export: 'Export',
        erase: 'Erase',
        showCard: /Show nutrition on Today/,
    },
} as const;

async function openLog(page: Page, lang: 'ar' | 'en') {
    await seed(page, emptySnapshot({ settings: { ...emptySnapshot().settings, lang, theme: 'light' } }));
    await settle(page);
    await page.goto('#nutrition', { waitUntil: 'load' });
    await settle(page);
}

for (const lang of LANGS) {
    test(`${lang}: the log screen is a titled page and the meal buttons have names`, async ({ page }) => {
        await openLog(page, lang);
        const words = WORDS[lang];

        await expect(page.locator('h1')).toHaveCount(1);
        await expect(page.locator('h1')).toHaveText(words.logTitle);

        await page.getByRole('button', { name: words.add }).first().click();
        await settle(page);
        /* The sheet is the only dialog the log opens; .first() keeps a second one
           (a nested confirm, say) from turning this into a strict-mode failure. */
        const sheet = page.getByRole('dialog').first();
        await expect(sheet).toBeVisible();
        await expect(sheet).toHaveAccessibleName(/./);

        for (const meal of words.meals) {
            await expect(page.getByRole('button', { name: meal, exact: true }).first(), `meal button «${meal}»`).toBeVisible();
        }
    });

    test(`${lang}: the nutrition settings rows are buttons with names`, async ({ page }) => {
        await seed(page, emptySnapshot({ settings: { ...emptySnapshot().settings, lang, theme: 'light' } }));
        await settle(page);
        await page.goto('#settings', { waitUntil: 'load' });
        await settle(page);
        const words = WORDS[lang];

        await expect(page.getByText(words.showCard).first()).toBeVisible();
        await expect(page.getByRole('button', { name: words.target }).first()).toBeVisible();
        await expect(page.getByRole('button', { name: words.export, exact: true }).first()).toBeVisible();
        await expect(page.getByRole('button', { name: words.erase, exact: true }).first()).toBeVisible();
    });
}
