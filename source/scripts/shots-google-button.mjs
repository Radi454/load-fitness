/* The Google button, in both languages, at the two phone widths.
 *
 * Run against the built app served locally (the same build the branch carries), so
 * the pixels are the shipped bundle's. The project URL is the real one; the
 * publishable key here is a placeholder, because this only renders the card and
 * never calls the server.
 */
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const BASE = process.env.BASE || 'http://127.0.0.1:8099/';
const OUT = process.env.OUT || '/downloads';
const PROJECT = 'https://eisvsqrlouuejznakckk.supabase.co';
mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch({ channel: 'chrome', args: ['--no-sandbox'] });
const shots = [];
const widths = [360, 390];

for (const width of widths) {
    for (const lang of ['ar', 'en']) {
        const context = await browser.newContext({ viewport: { width, height: 800 }, deviceScaleFactor: 2 });
        const page = await context.newPage();
        await page.goto(BASE, { waitUntil: 'load' });
        /* The project this device syncs with: the same two public values a person
           types into Settings. */
        await page.evaluate((url) => {
            localStorage.setItem('load.sync.endpoint', JSON.stringify({ url, anonKey: 'sb_publishable_placeholder', env: 'prod' }));
        }, PROJECT);
        await page.reload({ waitUntil: 'load' });

        /* Language: the Settings control the app itself offers. */
        await page.locator('button.ld-mast-settings').click();
        const seg = page.locator('.ld-seg', { has: page.getByText(lang === 'ar' ? 'العربية' : 'English', { exact: true }) });
        await seg.getByRole('button', { name: lang === 'ar' ? 'العربية' : 'English' }).click();

        const card = page.locator('.ld-card', { has: page.locator('.ld-card-h', { hasText: lang === 'ar' ? 'المزامنة' : 'Sync' }) });
        await card.waitFor({ state: 'visible', timeout: 20_000 });
        const google = card.getByRole('button', { name: lang === 'ar' ? 'الدخول بحساب جوجل' : 'Continue with Google' });
        await google.waitFor({ state: 'visible', timeout: 20_000 });
        const box = await card.boundingBox();
        const file = `${OUT}/google-button-${lang}-${width}.png`;
        await card.screenshot({ path: file });
        const text = (await card.innerText()).replace(/\n/g, ' | ');
        shots.push({ lang, width, file, cardHeight: Math.round(box?.height ?? 0), text: text.slice(0, 220) });
        await context.close();
    }
}

await browser.close();
console.log(JSON.stringify(shots, null, 2));
