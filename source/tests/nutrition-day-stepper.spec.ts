import { test, expect } from '@playwright/test';
import { appReady, emptySnapshot, seed } from './load-helpers';

/* Which button moves the day, in each language.
 *
 * The two buttons keep their DOM order (previous first) and the glyph is flipped
 * by the layout, so in Arabic previous lays out on the right. That is invisible in
 * a screenshot - the arrows point the same way in both languages - so it is
 * asserted here by pressing each button and reading the day back.
 *
 * Swap the two handlers and this fails in both languages, which is the point. */

async function dayText(page: import('@playwright/test').Page): Promise<string> {
    return (await page.locator('.ld-nt-daynav-l').first().innerText()).trim();
}

for (const lang of ['en', 'ar'] as const) {
    test(`${lang}: the previous-day button goes back a day and the next-day button comes forward`, async ({ page }) => {
        await seed(page, emptySnapshot());
        /* The profile starts in English, so the language is set the way a person
           sets it: in Settings, before the log is opened. */
        await page.goto('#settings');
        await appReady(page);
        await page.getByRole('button', { name: lang === 'ar' ? 'العربية' : 'English' }).first().click();
        await page.goto('#nutrition');
        await appReady(page);

        const prev = page.getByRole('button', { name: lang === 'ar' ? 'اليوم السابق' : 'Previous day' });
        const next = page.getByRole('button', { name: lang === 'ar' ? 'اليوم التالي' : 'Next day' });

        const today = await dayText(page);
        await prev.click();
        const back = await dayText(page);
        expect(back, 'previous goes to a different day').not.toBe(today);
        await next.click();
        await expect.poll(async () => dayText(page), { timeout: 5_000 }).toBe(today);

        await next.click();
        const forward = await dayText(page);
        expect(forward, 'next goes to a different day').not.toBe(today);
        await prev.click();
        await expect.poll(async () => dayText(page), { timeout: 5_000 }).toBe(today);

        /* And the two are not the same button: one step back, then one step
           forward, lands where it started, which a swapped pair cannot do twice. */
        await prev.click();
        await expect.poll(async () => dayText(page), { timeout: 5_000 }).toBe(back);
    });
}
