import { chromium } from 'playwright-core';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
for (const lang of ['en', 'ar']) {
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const p = await ctx.newPage();
  await p.goto(`http://127.0.0.1:8090/?dev=1&seed=1&onboarded=1&lang=${lang}&tab=build#build`, { waitUntil: 'networkidle' });
  await p.waitForTimeout(350);
  await p.getByRole('button', { name: /Auto-pick|اختيار تلقائي/ }).first().click();
  await p.waitForTimeout(200);
  await p.getByRole('button', { name: /Review workout|مراجعة الحصة/ }).first().click();
  await p.waitForTimeout(400);
  await p.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await p.waitForTimeout(400);
  await p.screenshot({ path: `/downloads/shots/overview-bottom-${lang}-390.png` });
  const hidden = await p.evaluate(() => {
    const v = document.querySelector('.gx-v');
    if (!v) return 'no .gx-v';
    const r = v.getBoundingClientRect();
    const bar = document.querySelector('.gx-cta').getBoundingClientRect();
    return `value bottom ${Math.round(r.bottom)} vs bar top ${Math.round(bar.top)} -> ${r.bottom <= bar.top ? 'clear' : 'COVERED'}`;
  });
  console.log(lang, hidden);
  await ctx.close();
}
await b.close();
