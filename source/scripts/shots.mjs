import { chromium } from 'playwright-core';
import { readFile } from 'node:fs/promises';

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
    /* A capture must be the size it claims. Chrome's mobile emulation shrinks the
       page to fit when something overflows the column, and the file then comes out
       at a smaller scale while the name still says 360: that cost a round trip
       reading a clipped edge as a layout bug. So the frame is measured before the
       shot and the PNG is measured after it, and either one wrong stops the run. */
    const seen = await page.evaluate(() => ({ inner: window.innerWidth, doc: document.documentElement.scrollWidth }));
    if (seen.doc > seen.inner + 0.5) {
        throw new Error(`${name}: the page is wider than the viewport (${seen.doc} > ${seen.inner}); the capture would be scaled, not ${width} wide`);
    }
    await page.screenshot({ path });
    const png = await readFile(path);
    const pngWidth = png.readUInt32BE(16);
    const pngHeight = png.readUInt32BE(20);
    if (pngWidth !== width * 2) {
        throw new Error(`${name}: the file is ${pngWidth}px wide, not ${width * 2} (${width} at 2x)`);
    }
    if (pngHeight < height * 2 - 2) {
        throw new Error(`${name}: the file is ${pngHeight}px tall, less than the ${height} viewport at 2x`);
    }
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
