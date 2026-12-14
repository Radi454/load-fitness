import { chromium } from 'playwright-core';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const p = await b.newPage({ viewport: { width: 390, height: 844 } });
await p.goto('http://127.0.0.1:8090/?dev=1&seed=1&onboarded=1&lang=en&tab=build#build', { waitUntil: 'networkidle' });
await p.waitForTimeout(400);
console.log(await p.evaluate(() => {
  const nav = document.querySelector('.ld-bottomnav').getBoundingClientRect();
  const cta = document.querySelector('.gx-cta').getBoundingClientRect();
  const btn = document.querySelector('.gx-cta .ld-btn').getBoundingClientRect();
  return { vh: window.innerHeight, navTop: Math.round(nav.top), navH: Math.round(nav.height), ctaTop: Math.round(cta.top), ctaBottom: Math.round(cta.bottom), btnBottom: Math.round(btn.bottom), gap: Math.round(nav.top - btn.bottom) };
}));
await b.close();
