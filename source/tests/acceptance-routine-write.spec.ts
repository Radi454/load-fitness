import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { appReady, emptySnapshot, finishedSession, runningSession, readSnapshot, seed } from './load-helpers';
import { installWriteProbe, holdNextWrite, releaseHeldWrite, readProbe, writesSettled } from './write-probe';

/* Acceptance for the routine-write erasure: a set that has been confirmed must
 * stay on disk when the user touches an active-editing control while its write
 * is still unresolved. Either the control is disabled during that window, or
 * tapping it must not remove the set. */

async function fixture(page: Page) {
  const active = runningSession('review-open');
  await seed(page, emptySnapshot({ sessions: [finishedSession('review-history')], active,
    settings: { ...emptySnapshot().settings, onboarded: true } }));
  await page.clock.install();
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000);
  await writesSettled(page);
}
async function resume(page: Page) {
  await page.getByRole('button', { name: 'Today' }).first().click();
  await page.getByRole('button', { name: 'Continue your workout' }).click();
}
const done = (s: any) => s?.active?.session?.entries?.[0]?.sets?.map((x: any) => x.done);
const countDone = async (page: Page) => (done(await readSnapshot(page)) || []).filter(Boolean).length;

async function tapIfEnabled(page: Page, name: string): Promise<boolean> {
  const button = page.getByRole('button', { name, exact: true });
  if ((await button.count()) === 0) return false;
  if (!(await button.isEnabled())) return false;
  await button.click();
  return true;
}

async function expectSurvives(page: Page, label: string, expected: number, taps: () => Promise<boolean>) {
  await holdNextWrite(page);
  await page.getByRole('button', { name: 'Log set' }).click();
  await expect(page.getByRole('button', { name: /saving/i }), label).toBeDisabled();
  const held = await readProbe(page);
  expect(held.held, `${label}: the set write is caught in flight`).toBe(1);
  const tapped = await taps();
  await releaseHeldWrite(page);
  await expect(page.getByText('Set saved.'), label).toBeVisible();
  const atConfirmation = await countDone(page);
  expect(atConfirmation, `${label}: the confirmed set is on disk when the confirmation shows`).toBe(expected);
  await page.clock.runFor(1000);
  await writesSettled(page);
  expect(await countDone(page), `${label}: a routine write after it does not remove it`).toBe(expected);
  await page.reload(); await appReady(page);
  expect(await countDone(page), `${label}: it is still there after a reopen`).toBe(expected);
  return tapped;
}

test('ready phase: Start set during the pending window keeps the set', async ({ page }) => {
  await installWriteProbe(page); await fixture(page); await resume(page);
  expect(await countDone(page)).toBe(1);
  const tapped = await expectSurvives(page, 'ready / Start set', 2, () => tapIfEnabled(page, 'Start set'));
  test.info().annotations.push({ type: 'tapped', description: String(tapped) });
});

test('work phase: Pause during the pending window keeps the set', async ({ page }) => {
  await installWriteProbe(page); await fixture(page); await resume(page);
  await page.getByRole('button', { name: 'Start set', exact: true }).click();
  await page.clock.runFor(1000); await writesSettled(page);
  expect(await countDone(page)).toBe(1);
  const tapped = await expectSurvives(page, 'work / Pause', 2, () => tapIfEnabled(page, 'Pause'));
  test.info().annotations.push({ type: 'tapped', description: String(tapped) });
});

test('rest phase: Skip rest during the pending window keeps the set', async ({ page }) => {
  await installWriteProbe(page); await fixture(page); await resume(page);
  await page.getByRole('button', { name: 'Log set' }).click();
  await expect(page.getByText('Set saved.')).toBeVisible();
  await page.clock.runFor(1000); await writesSettled(page);
  expect(await countDone(page)).toBe(2);
  const tapped = await expectSurvives(page, 'rest / Skip rest', 3, () => tapIfEnabled(page, 'Skip rest'));
  test.info().annotations.push({ type: 'tapped', description: String(tapped) });
});

test('a second tap that lands before the set write starts cannot confirm an unwritten set', async ({ page }) => {
  await installWriteProbe(page); await fixture(page); await resume(page);
  expect(await countDone(page)).toBe(1);
  const taps = await page.evaluate(() => {
    const buttons = [...document.querySelectorAll('button')];
    const log = buttons.find((b) => (b.textContent || '').trim() === 'Log set') as HTMLButtonElement | undefined;
    const start = buttons.find((b) => (b.textContent || '').trim() === 'Start set') as HTMLButtonElement | undefined;
    if (!log || !start) return { found: false, startDisabled: null };
    log.click();
    const startDisabled = start.disabled;
    if (!startDisabled) start.click();
    return { found: true, startDisabled };
  });
  test.info().annotations.push({ type: 'taps', description: JSON.stringify(taps) });
  await expect(page.getByText('Set saved.')).toBeVisible();
  expect(await countDone(page), 'the confirmation is only shown for a set that is on disk').toBe(2);
  await page.clock.runFor(1000); await writesSettled(page);
  expect(await countDone(page)).toBe(2);
  await page.reload(); await appReady(page);
  expect(await countDone(page), 'and it survives a reopen').toBe(2);
});
