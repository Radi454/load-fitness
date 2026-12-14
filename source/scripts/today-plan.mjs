import { chromium } from 'playwright-core';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
for (const lang of ['en', 'ar']) {
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const p = await ctx.newPage();
  await p.goto(`http://127.0.0.1:8090/?dev=1&seed=1&onboarded=1&lang=${lang}&tab=plans#plans`, { waitUntil: 'networkidle' });
  await p.waitForTimeout(400);
  const use = p.getByRole('button', { name: /Use plan|استخدم الخطة/ }).first();
  await use.click();
  await p.waitForTimeout(400);
  await p.goto(`http://127.0.0.1:8090/?dev=1&seed=1&onboarded=1&lang=${lang}&tab=today#today`, { waitUntil: 'networkidle' });
  await p.waitForTimeout(500);
  await p.screenshot({ path: `/downloads/shots/today-plan-${lang}-390.png` });
  const hero = await p.locator('.ld-hero').first().innerText().catch(() => '(no hero)');
  const btns = await p.locator('.ld-hero .ld-btn').allInnerTexts().catch(() => []);
  console.log('---', lang, 'HERO:', JSON.stringify(hero.replace(/\n/g, ' | ')), 'BUTTONS:', JSON.stringify(btns));
  await ctx.close();
}
await b.close();
