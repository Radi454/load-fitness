import { test, expect } from '@playwright/test';
import { emptySnapshot, readSnapshot, seed, settle, finishedSession } from './load-helpers';
import { installWriteProbe, holdNextWrite, readProbe, refuseNextWrite, releaseHeldWrite, writesSettled } from './write-probe';
import {
  action,
  doneCount,
  firstDone,
  gymSnapshot,
  openGym,
  readout,
  shown,
  shownClock,
  tap,
} from './gym-helpers';

/* Saving: one set per tap, a retry that does not duplicate, a confirmation that
 * only shows after the write reached the device, a summary that matches what
 * happened, the same flow offline, and the two ways a session starts.
 *
 * The refused and held writes come from tests/write-probe.ts, the same probe the
 * other save tests use, so a failure here is the app's and not the test's timing.
 */

test('two taps in a row log one set, not two', async ({ page }) => {
  await openGym(page, { rest: 0 });

  const log = action(page, 'en', 'logSet');
  await log.click();
  await log.click({ force: true }).catch(() => undefined);

  await expect.poll(async () => (await doneCount(page)) > 0).toBe(true);
  await page.waitForTimeout(1_000);
  expect(await doneCount(page), 'one tap, one set').toBe(1);
});

test('a refused write is reported, and the retry logs the set once', async ({ page }) => {
  await installWriteProbe(page);
  await openGym(page, { rest: 0 });

  await refuseNextWrite(page, 1);
  await tap(page, 'en', 'logSet');
  await writesSettled(page);
  expect(await doneCount(page), 'a refused write leaves no set behind').toBe(0);

  await tap(page, 'en', 'logSet');
  await expect.poll(async () => (await firstDone(page))?.done ?? false).toBe(true);
  expect(await doneCount(page), 'the retry writes it once, not twice').toBe(1);
});

test('the confirmation shows only after the set reached the device', async ({ page }) => {
  await installWriteProbe(page);
  await openGym(page, { rest: 0 });

  await holdNextWrite(page);
  await action(page, 'en', 'logSet').click();
  expect((await readProbe(page)).held, 'the write is caught in flight').toBe(1);
  expect(await doneCount(page), 'nothing claims the set while its write is open').toBe(0);

  await releaseHeldWrite(page);
  await expect(page.getByText(/set saved/i), 'the confirmation follows the write').toBeVisible();
  expect(await doneCount(page), 'and the set is on the device when it shows').toBe(1);
});

test('the summary counts what actually happened', async ({ page }) => {
  await openGym(page, { measureSetTime: true, sets: 2, rest: 0 });

  for (let i = 0; i < 2; i += 1) {
    /* The first set is started; every set after it reads Start the next set. */
    await tap(page, 'en', i === 0 ? 'startSet' : 'nextSet');
    /* Long enough that a measured set is worth more than a second in total. */
    await page.waitForTimeout(1_500);
    await tap(page, 'en', 'finishSet');
    await tap(page, 'en', 'confirmSet');
    await expect.poll(async () => (await doneCount(page))).toBe(i + 1);
  }

  /* Nothing opens by itself: the primary on a completed session opens the summary. */
  await tap(page, 'en', 'finishSession');
  const summary = page.locator('[data-gym="summary-session"]');
  await expect(summary, 'Finish session opens the summary').toBeVisible();
  /* Durations render as m:ss, so they are read as clocks: the plain number reader takes
     the leading zero of "0:02" and reports every duration under a minute as zero. */
  expect(await shownClock(page, 'summary-session'), 'the session time is real').toBeGreaterThan(0);
  expect(await shownClock(page, 'summary-set-time'), 'two measured sets have measured time between them').toBeGreaterThan(1);
  expect(await doneCount(page), 'and the summary was opened on a session with both sets').toBe(2);
});

test('offline after the app loaded, then the network returns: nothing is lost or doubled', async ({ page, context }) => {
  await openGym(page, { rest: 0 });

  await context.setOffline(true);
  for (let i = 0; i < 2; i += 1) {
    await tap(page, 'en', 'logSet');
    await expect.poll(async () => (await doneCount(page))).toBe(i + 1);
    /* Spaced by more than the double-tap guard's window: two identical sets a few
       milliseconds apart are the same sequence as one press reported twice, and no
       guard can tell them apart. The sync assertion below is what this test is for. */
    if (i === 0) await page.waitForTimeout(1_200);
  }
  expect(await doneCount(page), 'both sets are on the device while offline').toBe(2);

  await context.setOffline(false);
  /* No write probe in this test: the app's own debounce is what has to land, so wait
     for it with the app's settle, not with a probe that was never installed. */
  await settle(page);
  expect(await doneCount(page), 'coming back online does not duplicate them').toBe(2);

  await page.reload();
  await expect.poll(async () => (await doneCount(page))).toBe(2);
});

test('a session started from the plan lands on the same screen and logs the same way', async ({ page }) => {
  await seed(page, {
    ...emptySnapshot(),
    settings: { ...emptySnapshot().settings, onboarded: true, planId: 'full-body-3', planDay: 0, defaultWeight: 20, defaultReps: 10 } as any,
  } as any);

  await action(page, 'en', 'startPlan').click();
  await expect(page.locator('.ld-session-main'), 'the plan session opens on the session screen').toBeVisible();
  /* The write is debounced by the store, so the device is read until it lands rather
     than at the instant the screen changes. */
  await expect.poll(async () => (await readSnapshot(page))?.active ?? null, { timeout: 5_000 }).not.toBeNull();

  await tap(page, 'en', 'logSet');
  await expect.poll(async () => (await firstDone(page))?.done ?? false).toBe(true);
  expect(await doneCount(page), 'and a set logs in it').toBe(1);
});

test('a free session from Quick start works the same way', async ({ page }) => {
  await seed(page, { ...emptySnapshot(), settings: { ...emptySnapshot().settings, onboarded: true } });

  await action(page, 'en', 'quickStart').click();
  await expect(page.locator('.ld-session-main')).toBeVisible();

  await tap(page, 'en', 'logSet');
  await expect.poll(async () => (await firstDone(page))?.done ?? false).toBe(true);
  expect(await doneCount(page)).toBe(1);
});

test('a session logged before this change still feeds the numbers on the new screen', async ({ page }) => {
  /* Measured: Quick start with no plan opens on a warm-up set, and last time for a
     warm-up comes from warm-up sets, which this legacy session has none of. So the
     old log is read on the working set after it, which is where its numbers belong. */
  const old = finishedSession('old-log');
  await seed(page, {
    ...emptySnapshot(),
    settings: { ...emptySnapshot().settings, onboarded: true, defaultWeight: 20, defaultReps: 10 } as any,
    sessions: [old],
  } as any);

  await action(page, 'en', 'quickStart').click();
  await expect(page.locator('.ld-session-main')).toBeVisible();
  await expect(page.locator('.ld-session-meta'), 'the first set is a warm-up').toContainText(/warm-?up/i);
  await expect(readout(page, 'last-time'), 'a warm-up has no last time to read').toHaveCount(0);

  await tap(page, 'en', 'logSet');
  await expect.poll(async () => (await doneCount(page))).toBe(1);

  const last = readout(page, 'last-time');
  await expect(last, 'the old log feeds last time on the working set').toContainText('60');
  await expect(last).toContainText('8');
});
