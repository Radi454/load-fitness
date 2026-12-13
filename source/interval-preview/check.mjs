import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from '@playwright/test';

const location = process.argv[2] ?? '/tmp/load-interval-preview';
const preview = /^https:\/\//.test(location) ? new URL(location) : pathToFileURL(resolve(location, 'index.html'));
const shots = process.argv[3] ? resolve(process.argv[3]) : undefined;
if (shots) await mkdir(shots, { recursive: true });
const browser = await chromium.launch({ ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), args: ['--no-sandbox', '--allow-file-access-from-files'] });
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
const errors = [];
page.on('pageerror', error => errors.push(error.message));

const phases = ['ready', 'work', 'rest', 'summary'];
const names = { en: { ready: 'Ready', work: 'Work', rest: 'Rest', summary: 'Summary' }, ar: { ready: 'جاهز', work: 'شغل', rest: 'راحة', summary: 'ملخص' } };
const button = (name) => page.getByRole('button', { name, exact: true });

async function go(options = {}) {
    const url = new URL(preview);
    url.search = new URLSearchParams({ static: '', clean: '', ...options });
    await page.goto(url.href);
    await page.locator('.lf-screen').waitFor();
    await page.evaluate(() => document.fonts.ready);
}
async function state(name) {
    await page.locator(`.lf-screen[data-phase=${name}]`).waitFor();
    assert.equal(await page.locator('.lf-primary').count(), 1, `one primary action in ${name}`);
}
const exits = async () => page.locator('[data-exits]').getAttribute('data-exits');

/* Every state, both directions, both phone widths: one primary action, a readable
   countdown where the state has one, and never a weight or reps field. */
for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 640 });
    for (const lang of ['en', 'ar']) {
        for (const phase of phases) {
            await go({ lang, phase, ...(phase === 'rest' ? { round: '3' } : {}) });
            await state(phase);
            assert.equal(await page.getByLabel('Weight').count(), 0, 'no weight field');
            assert.equal(await page.getByLabel('Reps', { exact: true }).count(), 0, 'no reps field');
            assert.equal(await page.locator('.lf-phase').innerText(), names[lang][phase]);
            if (phase === 'ready') {
                assert.equal(await page.locator('.lf-screen select').count(), 3, 'work, rest and rounds');
            }
            if (phase === 'work' || phase === 'rest') {
                assert.equal(await page.getByRole('timer').innerText(), phase === 'work' ? '0:20' : '0:10');
            }
            if (phase === 'summary') {
                assert.equal(await page.locator('.lf-metrics li').count(), 4, 'rounds and three times');
            }
            if (shots) await page.screenshot({ path: resolve(shots, `interval-${lang}-${phase}-${width}.png`), animations: 'disabled' });
        }
    }
}
await page.setViewportSize({ width: 390, height: 844 });

/* The plan is edited before the start, and the preset is only a preset: it sends the
   values the host already understands. */
await go({});
await state('ready');
const selectValue = async (index) => Number(await page.locator('.lf-screen select').nth(index).inputValue());
assert.deepEqual([await selectValue(0), await selectValue(1), await selectValue(2)], [20, 10, 8]);
assert.match(await page.locator('.lf-card-heading').innerText(), /4:00/);
await page.getByRole('button', { name: /^Tabata/ }).click();
assert.match(await page.locator('.lf-card-heading').innerText(), /4:00/);
await page.locator('.lf-screen select').nth(0).selectOption('30');
assert.deepEqual([await selectValue(0), await selectValue(1), await selectValue(2)], [30, 10, 8]);
assert.match(await page.locator('.lf-card-heading').innerText(), /5:20/);
await page.getByRole('button', { name: /^Tabata/ }).click();
assert.equal(await selectValue(0), 20);

/* Start, pause, resume, skip: the presses the host would receive, in order. */
await button('Start').click();
await state('work');
assert.equal(await page.getByRole('timer').innerText(), '0:20');
assert.match(await page.locator('.lf-set-meta').innerText(), /Round 1 of 8/);
await button('Pause').click();
await button('Resume').waitFor();
assert.match(await page.locator('.lf-note').innerText(), /Paused/);
await button('Resume').click();
await button('Pause').waitFor();
await button('Skip round').click();
await state('rest');
assert.match(await page.locator('.lf-next').innerText(), /Round 2 of 8/);
assert.equal(await page.getByRole('timer').innerText(), '0:10');
await button('Skip rest').click();
await state('work');
assert.match(await page.locator('.lf-set-meta').innerText(), /Round 2 of 8/);

/* A whole Tabata block, round by round, ends in its own summary. */
for (let round = 2; round <= 8; round += 1) {
    await button('Skip round').click();
    await state('rest');
    await button('Skip rest').click();
    if (round < 8) await state('work'); else await state('summary');
}
assert.match(await page.locator('.lf-metrics').innerText(), /8/);
assert.equal(await page.locator('.lf-metrics li').count(), 4);
assert.equal(await page.locator('.lf-disclosure').count(), 0, 'no per-round list unless the host sends one');
await button('Done').click();
await state('summary');

/* Leaving is the host's callback, not a command. */
await button('Exit interval timer').click();
assert.equal(await exits(), '1');

/* Arabic, same flow: the round label, the pause word and the rest's next line. */
await go({ lang: 'ar' });
await state('ready');
assert.equal(await page.locator('.lf-screen select').count(), 3);
await button('ابدأ').click();
await state('work');
assert.match(await page.locator('.lf-set-meta').innerText(), /جولة 1 من 8/);
assert.equal(await page.getByRole('timer').innerText(), '0:20');
await button('وقّف مؤقتًا').click();
await button('كمّل').waitFor();
await button('كمّل').click();
await button('تخطّى الجولة').click();
await state('rest');
assert.match(await page.locator('.lf-next').innerText(), /جولة 2 من 8/);
await button('تخطّى الراحة').click();
await state('work');
if (shots) await page.screenshot({ path: resolve(shots, 'interval-ar-work-paused.png'), animations: 'disabled' });

/* A host that sends a round-by-round list and skipped rounds gets both drawn. */
await go({ phase: 'summary', skipped: '2', 'rounds-list': '' });
await state('summary');
assert.match(await page.locator('.lf-note').innerText(), /Skipped/);
await page.locator('.lf-disclosure > summary').click();
assert.equal(await page.locator('.lf-plain-list li').count(), 8);

/* The host sends the remaining time and the screen follows it: no timer of its own. */
await go({ phase: 'work', tick: '' });
await state('work');
const first = await page.getByRole('timer').innerText();
await page.waitForTimeout(1600);
const second = await page.getByRole('timer').innerText();
assert.equal(first, '0:20');
assert.notEqual(second, first, 'the screen re-renders from the host value');
assert.equal(await page.locator('.lf-clock-number').getAttribute('aria-label'), 'Work time left');

/* A block finished with nothing in it says so, and offers nothing but Done. */
await go({ phase: 'summary', empty: '' });
await state('summary');
assert.equal(await page.locator('.lf-metrics').count(), 0, 'no round numbers for an empty block');
assert.match(await page.locator('.lf-final-note').innerText(), /Nothing was recorded/);
assert.equal(await page.locator('.lf-primary').innerText(), 'Done');
assert.equal(await page.locator('.lf-disclosure').count(), 0);
await go({ lang: 'ar', phase: 'summary', empty: '' });
await state('summary');
assert.match(await page.locator('.lf-final-note').innerText(), /مفيش حاجة اتسجلت/);
assert.equal(await page.locator('.lf-metrics').count(), 0);

/* A paused countdown is a state, not a phase: the clock stays, the primary resumes. */
await go({ phase: 'work', paused: '', left: '7' });
await state('work');
assert.equal(await page.getByRole('timer').innerText(), '0:07');
assert.equal(await button('Resume').count(), 1);
assert.equal(await page.locator('.lf-phase').innerText(), 'Work');

assert.deepEqual(errors, []);
await browser.close();
console.log('Interval preview: 16 state checks, the plan editor, pause/resume, skip, a full 8-round block, host-driven time, the empty and filled summaries, and the exit callback passed.');
