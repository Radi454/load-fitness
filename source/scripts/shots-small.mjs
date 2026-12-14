import { chromium } from 'playwright-core';
const BASE = 'http://127.0.0.1:8090/';
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
for (const [w, lang] of [[320, 'en'], [320, 'ar'], [430, 'en']]) {
    for (const overview of [false, true]) {
        const ctx = await browser.newContext({ viewport: { width: w, height: 800 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
        const page = await ctx.newPage();
        await page.goto(`${BASE}?dev=1&seed=1&onboarded=1&lang=${lang}&tab=build#build`, { waitUntil: 'networkidle' });
        await page.waitForTimeout(350);
        if (overview) {
            await page.getByRole('button', { name: /Auto-pick|اختيار تلقائي/ }).first().click();
            await page.waitForTimeout(200);
            await page.getByRole('button', { name: /Review workout|مراجعة الحصة/ }).first().click();
            await page.waitForTimeout(400);
        }
        const name = `${overview ? 'overview' : 'build'}-${lang}-${w}`;
        await page.screenshot({ path: `/downloads/shots/${name}.png` });
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        console.log(name, 'h-overflow', overflow);
        await ctx.close();
    }
}
await browser.close();
