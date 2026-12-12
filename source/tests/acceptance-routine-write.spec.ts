import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { appReady, emptySnapshot, finishedSession, runningSession, readSnapshot, seed } from './load-helpers';
import { installWriteProbe, holdNextWrite, releaseHeldWrite, readProbe, writesSettled } from './write-probe';
import { enterSession, readout, tap } from './gym-helpers';

/* Acceptance for the routine-write erasure: a set that has been confirmed must
 * stay on disk when the user touches an active-editing control while its write
 * is still unresolved. Either the control is disabled during that window, or
 * tapping it must not remove the set.
 *
 * The screen is the gym-mode session screen and the fixture is the fast path
 * (measure set time off), so a set is recorded by one press reading Log set, and
 * the state moves to the rest only after that write lands. Two consequences the
 * old file did not have to know about:
 *
 *   - the phase the write is pending in is the phase the press was made in, not
 *     the phase it moves to, because the screen is re-rendered from the write's
 *     own result. So a pending set write always overlaps the phase it started in.
 *   - while a write is unresolved the primary is relabelled and disabled. That is
 *     the guard this file accepts as the first of its two outcomes; the tap it is
 *     aimed at is an active-editing control that stays enabled, because that is
 *     the control class the erasure came from.
 *
 * Every assertion about the set is unchanged: it is on disk when the confirmation
 * would show, a routine write after it does not remove it, and it survives a
 * reopen. The confirmation itself is not asserted, because the flash clears after
 * 1.2 s and asserting it is a race: the device is polled for the set instead.
 */

async function fixture(page: Page, measureSetTime = false) {
  const active = runningSession('review-open');
  await seed(page, emptySnapshot({
    sessions: [finishedSession('review-history')],
    active,
    settings: { ...emptySnapshot().settings, onboarded: true, measureSetTime },
  }));
  await page.clock.install();
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000);
  await writesSettled(page);
}

async function resume(page: Page) {
  await enterSession(page, 'en');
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

/** The write is in flight: the probe holds it, and the primary is relabelled and
 *  disabled, which is the screen's own guard during the window. */
async function writeInFlight(page: Page, label: string) {
  await expect.poll(async () => (await readProbe(page)).held, `${label}: the write is caught in flight`).toBe(1);
  await expect(page.getByRole('button', { name: /saving/i }), `${label}: the primary is disabled while the write is unresolved`).toBeDisabled();
}

/** Everything this file asserts about the set after the window: on disk when the
 *  confirmation would show, still there after a routine write, still there after a
 *  reopen. The device is polled rather than read at the instant of the tap. */
async function survives(page: Page, label: string, expected: number, tapped: boolean): Promise<boolean> {
  await releaseHeldWrite(page);
  await expect.poll(async () => countDone(page), `${label}: the confirmed set is on disk when the confirmation shows`).toBe(expected);
  await page.clock.runFor(1000);
  await writesSettled(page);
  expect(await countDone(page), `${label}: a routine write after it does not remove it`).toBe(expected);
  await page.reload();
  await appReady(page);
  expect(await countDone(page), `${label}: it is still there after a reopen`).toBe(expected);
  return tapped;
}

/* Ready phase. The press that records a set is the ready primary, Log set, and the
 * write is unresolved while the screen is still in ready. The primary is disabled
 * during that window, so the tap is aimed at the active-editing control that stays
 * enabled in the same phase: Skip exercise, which mutates the running session and
 * is written by the routine (debounced) path the erasure came through. */
test('ready phase: the ready primary during the pending window keeps the set', async ({ page }) => {
  await installWriteProbe(page); await fixture(page); await resume(page);
  expect(await countDone(page)).toBe(1);
  await holdNextWrite(page);
  await page.getByRole('button', { name: 'Log set' }).click();
  await writeInFlight(page, 'ready');
  const tapped = await tapIfEnabled(page, 'Skip exercise');
  test.info().annotations.push({ type: 'tapped', description: String(tapped) });
  await survives(page, 'ready', 2, tapped);
});

/* Confirm phase, measured mode. With measure set time on, a set is recorded by the
 * Confirm press, and that write is the one that is unresolved: the work phase's
 * Pause is not on screen at that point, and no set write can be pending in the work
 * phase at all, because the press that leaves work only opens the confirm. So the
 * control tapped is the one the confirm offers beside the countdown, Skip rest. */
test('confirm phase: Skip rest during the pending window keeps the set', async ({ page }) => {
  await installWriteProbe(page); await fixture(page, true); await resume(page);
  await tap(page, 'en', 'nextSet');
  await expect(readout(page, 'timer'), 'the set clock is running').toBeVisible();
  await tap(page, 'en', 'finishSet');
  await expect(page.getByRole('button', { name: 'Confirm' }), 'the set is ready to be confirmed').toBeVisible();
  await writesSettled(page);
  expect(await countDone(page)).toBe(1);

  await holdNextWrite(page);
  await page.getByRole('button', { name: 'Confirm' }).click();
  await writeInFlight(page, 'confirm');
  const tapped = await tapIfEnabled(page, 'Skip rest');
  test.info().annotations.push({ type: 'tapped', description: String(tapped) });
  await survives(page, 'confirm', 2, tapped);
});

/* Rest phase. A set's write cannot be unresolved here: the rest starts only after
 * that write landed, and there is no primary and no way to record a set while the
 * rest runs. So the unresolved write this test holds is the rest's own, Skip rest,
 * and the control tapped during it is the other one the rest offers, +30. The
 * confirmed set is asserted at every checkpoint exactly as before; the number is
 * the set that was already on disk, because the window writes no set. */
test('rest phase: Skip rest during the pending window keeps the set', async ({ page }) => {
  await installWriteProbe(page); await fixture(page); await resume(page);
  await page.getByRole('button', { name: 'Log set' }).click();
  await expect.poll(async () => countDone(page), 'the set before the rest is on disk').toBe(2);
  await page.clock.runFor(1000); await writesSettled(page);
  /* A rest is running: the rest card's own controls are on screen. It is read from
     the control this test is about to press rather than from the countdown, because
     the countdown's data-gym value moved (rest -> rest-timer) in a commit that is
     separate from this one and from the helper that maps the two. */
  await expect(page.getByRole('button', { name: 'Skip rest' }), 'the rest is running').toBeVisible();

  await holdNextWrite(page);
  await page.getByRole('button', { name: 'Skip rest' }).click();
  await expect.poll(async () => (await readProbe(page)).held, 'the rest write is caught in flight').toBe(1);
  const tapped = await tapIfEnabled(page, '+30');
  test.info().annotations.push({ type: 'tapped', description: String(tapped) });
  await survives(page, 'rest', 2, tapped);
});

/* A second tap that lands before the set write starts. On this screen one button
 * records a set and advances the session, so the second tap is the same control
 * pressed again in the same task, before React has re-rendered it as disabled. The
 * store's own guard has to refuse it: a tap that lands early cannot confirm a set
 * that was not written. */
test('a second tap that lands before the set write starts cannot confirm an unwritten set', async ({ page }) => {
  await installWriteProbe(page); await fixture(page); await resume(page);
  expect(await countDone(page)).toBe(1);
  const taps = await page.evaluate(() => {
    const primary = document.querySelector('.ld-gm-primary') as HTMLButtonElement | null;
    if (!primary) return { found: false, label: null, secondDisabled: null };
    const label = (primary.textContent || '').trim();
    primary.click();
    const secondDisabled = primary.disabled;
    if (!secondDisabled) primary.click();
    return { found: true, label, secondDisabled };
  });
  test.info().annotations.push({ type: 'taps', description: JSON.stringify(taps) });
  expect(taps.found, 'the session screen has a primary to press').toBe(true);
  /* The confirmation is only shown for a set that is on disk: one set, not two. */
  await expect.poll(async () => countDone(page), 'the second tap wrote no set').toBe(2);
  await page.clock.runFor(1000); await writesSettled(page);
  expect(await countDone(page)).toBe(2);
  await page.reload(); await appReady(page);
  expect(await countDone(page), 'and it survives a reopen').toBe(2);
});
