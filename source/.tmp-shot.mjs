import { chromium } from 'playwright';
const base = 'http://127.0.0.1:8081/';
const b = await chromium.launch({ channel: 'chrome', args: ['--no-sandbox'] });
for (const lang of ['ar', 'en']) {
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, locale: lang === 'ar' ? 'ar-EG' : 'en-US' });
  const p = await ctx.newPage();
  await p.goto(`${base}?dev=1&onboarded=1&seed=1&lang=${lang}`, { waitUntil: 'load' });
  await p.waitForSelector('.gb-hero');
  await p.waitForFunction(() => { const i = document.querySelector('.gb-hero-art img'); return !!i && i.complete && i.naturalWidth > 0; }, { timeout: 10000 }).catch(() => {});
  await p.waitForTimeout(500);
  const tabs = await p.evaluate(() => [...document.querySelectorAll('.ld-bottomnav .ld-tab')].map((t) => t.textContent.trim()));
  console.log(lang, JSON.stringify(tabs));
  await p.screenshot({ path: `/downloads/today-tabs-${lang}.png` });
  await ctx.close();
}
await b.close();
