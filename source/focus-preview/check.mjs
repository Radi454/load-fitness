import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from '@playwright/test';
const preview = pathToFileURL(resolve(process.argv[2] ?? '/tmp/load-focus-preview', 'index.html'));
const shots = process.argv[3] ? resolve(process.argv[3]) : undefined;
if (shots) await mkdir(shots, { recursive: true });
const browser = await chromium.launch({ ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), args: ['--no-sandbox', '--allow-file-access-from-files'] });
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
const errors = [];
page.on('pageerror', error => errors.push(error.message));
const phases = ['ready', 'work', 'rest', 'summary'];
const names = { en: ['Ready', 'Work', 'Rest', 'Summary'], ar: ['جاهز', 'شغل', 'راحة', 'ملخص'] };
const button = (name) => page.getByRole('button', { name, exact: true });
async function go(options = {}) {
    const url = new URL(preview);
    url.search = new URLSearchParams({ static: '', clean: '', ...options });
    await page.goto(url.href);
    await page.locator('.lf-screen').waitFor();
    await page.evaluate(() => document.fonts.ready);
}
async function phase(name) {
    await page.locator(`.lf-screen[data-phase=${name}]`).waitFor();
    assert.equal(await page.locator('.lf-primary').count(), 1);
}
for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 640 });
    for (const lang of ['en', 'ar']) {
        for (const [i, state] of phases.entries()) {
            await go({ lang, phase: state });
            await phase(state);
            assert.equal(await page.locator('.lf-screen').getAttribute('dir'), lang === 'ar' ? 'rtl' : 'ltr');
            assert.equal(await page.locator('.lf-phase').innerText(), names[lang][i]);
            assert.match(await page.getByRole('timer').innerText(), /^\d{1,2}:\d{2}$/);
            const primary = await page.locator('.lf-primary').boundingBox();
            assert.ok(primary && primary.height >= 44 && primary.y >= 0 && primary.y + primary.height <= page.viewportSize().height, `${width} ${lang} ${state} primary out of viewport`);
            assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${width} ${lang} ${state} horizontal overflow`);
            if (shots && width === 390) await page.screenshot({ path: resolve(shots, `focus-${lang}-${state}.png`), animations: 'disabled' });
        }
    }
}
await page.setViewportSize({ width: 390, height: 844 });
await go();
assert.equal(await page.getByLabel('Weight').inputValue(), '20');
assert.equal(await page.getByLabel('Reps', { exact: true }).inputValue(), '8');
await page.getByRole('button', { name: /last time/i }).click();
assert.equal(await page.getByLabel('Weight').inputValue(), '17.5');
await page.getByLabel('Weight').selectOption('custom');
await page.getByLabel('Weight').fill('٢٢٫٥');
await button('Apply').click();
assert.equal(await page.getByLabel('Weight').inputValue(), '22.5');
await button('Exercise technique').click();
await page.getByRole('dialog', { name: 'Exercise technique' }).waitFor();
assert.match(await page.getByRole('dialog').innerText(), /No approved Gym Bro stills/);
await page.keyboard.press('Escape');
assert.equal(await page.getByRole('dialog').count(), 0);
await button('Start set').click(); await phase('work');
await button('Pause').click(); await button('Resume').click();
await page.getByText('Effort · optional', { exact: true }).click();
await button('2').click();
assert.equal(await button('2').getAttribute('aria-pressed'), 'true');
await button('Edit values').click();
await page.getByLabel('Reps', { exact: true }).selectOption('9');
await button('Log set').click(); await phase('rest');
assert.match(await page.locator('.lf-receipt').innerText(), /22\.5 kg\s+×\s+9/);
await button('Undo').click(); await phase('work'); await button('Log set').click(); await phase('rest');
await button('+30 sec').click();
assert.equal(await page.getByRole('timer').innerText(), '1:45');
await button('Edit rest').click();
assert.equal(await page.getByRole('checkbox', { name: 'Also save as default' }).isChecked(), false);
await page.getByLabel('Duration').selectOption('0');
await button('Apply').click();
assert.equal(await page.getByRole('timer').innerText(), '0:00');
await button('Edit values').click();
await page.getByLabel('Reps', { exact: true }).selectOption('12');
await button('Go to next set').click(); await phase('ready');
assert.equal(await page.getByLabel('Reps', { exact: true }).inputValue(), '12');
await button('Session list').click();
await button('Shorten session').click();
assert.equal(await page.locator('.lf-changes').count(), 0);
await button('Review changes').click();
assert.ok(await page.locator('.lf-changes li').count());
await button('Apply changes').click();
await button('Session list').click();
assert.match(await page.getByRole('dialog').innerText(), /of 1 sets logged/);
await button('Close').click();
await go({ fast: '' });
await button('Log set').click(); await phase('rest');
await go({ type: 'bodyweight' });
assert.equal(await page.getByLabel('Weight').count(), 0);
assert.equal(await page.getByLabel('Reps', { exact: true }).inputValue(), '12');
await button('Start set').click(); await button('Log set').click(); await phase('rest');
assert.match(await page.locator('.lf-receipt').innerText(), /Bodyweight\s+·\s+12/);
await go({ type: 'timed' });
assert.equal(await page.getByLabel('Reps', { exact: true }).count(), 0);
assert.equal(await page.getByLabel('Duration').inputValue(), '30');
await button('Start set').click(); await button('Log set').click(); await phase('rest');
assert.match(await page.locator('.lf-receipt').innerText(), /30\s+sec/);
await go({ phase: 'summary', theme: 'dark' });
await page.getByText('Logged sets', { exact: true }).click();
assert.match(await page.locator('details[open] .lf-plain-list').innerText(), /20 kg\s+×\s+8/);
await browser.close();
assert.deepEqual(errors, []);
console.log('Focus preview: 16 mobile layout checks and interaction flows passed.');
