import { chromium } from 'playwright-core';

const BASE = process.env.BASE || 'http://127.0.0.1:8090/';
const OUT = process.env.OUT || '/downloads/shots';
const shots = [];
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox', '--force-color-profile=srgb'] });

async function shot(name, { width, height = 844, lang = 'en', tab = 'build', overview = false, seg = null, theme = null }) {
    const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    const page = await ctx.newPage();
    const extra = theme ? `&theme=${theme}` : '';
    const url = `${BASE}?dev=1&seed=1&onboarded=1&lang=${lang}${extra}&tab=${tab}#${tab}`;
    await page.goto(url, { waitUntil: 'networkidle' });
    await page.waitForTimeout(400);
    if (overview) {
        await page.getByRole('button', { name: /Auto-pick|اختيار تلقائي/ }).first().click();
        await page.waitForTimeout(250);
        await page.getByRole('button', { name: /Review workout|مراجعة الحصة/ }).first().click();
        await page.waitForTimeout(500);
        if (seg) {
            await page.locator('.gx-ov .ld-seg-b', { hasText: seg }).first().click();
            await page.waitForTimeout(300);
        }
    }
    const path = `${OUT}/${name}.png`;
    await page.screenshot({ path });
    shots.push(path);
    await ctx.close();
}

await shot('build-en-390', { width: 390 });
await shot('build-ar-390', { width: 390, lang: 'ar' });
await shot('build-en-360', { width: 360 });
await shot('build-ar-360', { width: 360, lang: 'ar' });
await shot('overview-en-390', { width: 390, overview: true });
await shot('overview-ar-390', { width: 390, lang: 'ar', overview: true });
await shot('overview-en-360', { width: 360, overview: true });
await shot('overview-ar-360', { width: 360, lang: 'ar', overview: true });
await shot('overview-progress-en-390', { width: 390, overview: true, seg: 'Progress' });
await shot('overview-history-en-390', { width: 390, overview: true, seg: 'History' });
await shot('overview-dark-en-390', { width: 390, overview: true, theme: 'dark' });

await browser.close();
console.log(shots.join('\n'));
