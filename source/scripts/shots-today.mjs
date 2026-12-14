import { chromium } from 'playwright-core';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
for (const lang of ['en', 'ar']) {
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const p = await ctx.newPage();
  await p.goto(`http://127.0.0.1:8090/?dev=1&seed=1&onboarded=1&lang=${lang}&tab=today#today`, { waitUntil: 'networkidle' });
  await p.waitForTimeout(500);
  await p.screenshot({ path: `/downloads/shots/today-${lang}-390.png` });
  const txt = await p.locator('.ld-card').first().innerText().catch(() => '');
  const buttons = await p.locator('.ld-btn').allInnerTexts();
  console.log(lang, '| card:', JSON.stringify(txt.slice(0, 200)), '| buttons:', JSON.stringify(buttons.slice(0, 6)));
  await ctx.close();
}
await b.close();
