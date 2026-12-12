import { test, expect } from '@playwright/test';
import { appReady, readSnapshot } from './load-helpers';
import {
  action,
  doneCount,
  enterSession,
  firstDone,
  openGym,
  readout,
  shown,
  shownClock,
  tap,
  tapSheet,
} from './gym-helpers';

/* The two ways a set is logged and the clocks around them.
 *
 * Measured: start the set, finish it, confirm it, and the rest starts by itself.
 * Fast: one tap logs the set and starts the rest.
 *
 * The clocks are read from stored timestamps, so a reload during a set, during the
 * rest, or after a save has to come back to the same place with the clock still
 * running. That is what the close-and-reopen tests pin: a ticking counter in
 * component state cannot survive a reload, and a set's time cannot be recovered
 * from one.
 */

test('measured mode: start, finish, confirm, and the set is saved with its own time', async ({ page }) => {
  await openGym(page, { measureSetTime: true, rest: 30 });

  await tap(page, 'en', 'startSet');
  await expect(readout(page, 'timer'), 'the set clock is running').toBeVisible();
  await page.waitForTimeout(1_500);

  await tap(page, 'en', 'finishSet');
  await tap(page, 'en', 'confirmSet');

  await expect.poll(async () => (await firstDone(page))?.done ?? false).toBe(true);
  const set = (await firstDone(page))!;
  expect(set.at, 'the set carries the time it finished at').toBeGreaterThan(0);

  await expect(readout(page, 'rest'), 'the rest starts without another tap').toBeVisible();

  /* Measured mode: the ready set after this one offers to start the next set, not to
     log one, because the press starts a clock. */
  await tap(page, 'en', 'skipRest');
  await expect(action(page, 'en', 'nextSet'), 'the next set is started, not logged').toBeVisible();
});

test('fast mode logs the set in one tap and starts the rest', async ({ page }) => {
  await openGym(page, { measureSetTime: false, rest: 30 });

  await tap(page, 'en', 'logSet');
  await expect.poll(async () => (await firstDone(page))?.done ?? false).toBe(true);
  await expect(readout(page, 'rest'), 'the rest starts on the same tap').toBeVisible();
});

test('a rest of 0 moves straight on with no countdown', async ({ page }) => {
  await openGym(page, { rest: 0 });

  await tap(page, 'en', 'logSet');
  await expect.poll(async () => (await firstDone(page))?.done ?? false).toBe(true);

  await expect(readout(page, 'rest'), 'nothing is counting down').toHaveCount(0);
  await expect(action(page, 'en', 'logSet'), 'the next set is ready to log').toBeEnabled();
});

test('a rest of 30 counts down, and +30 adds half a minute to it', async ({ page }) => {
  await openGym(page, { rest: 30 });

  await tap(page, 'en', 'logSet');
  /* The phase turns to rest when the set's write lands, so wait for the countdown to be
     on screen before reading it rather than reading at the instant of the tap. */
  await expect(readout(page, 'rest'), 'the rest is counting down').toBeVisible();
  const first = await shownClock(page, 'rest');
  expect(first, 'the rest starts at its full length').toBeGreaterThan(25);
  expect(first).toBeLessThanOrEqual(30);

  await tap(page, 'en', 'add30');
  const extended = await shownClock(page, 'rest');
  expect(extended, 'thirty seconds were added to what was left').toBeGreaterThan(first + 20);
});

test('skipping the rest ends it and leaves the next set ready', async ({ page }) => {
  await openGym(page, { rest: 30 });

  await tap(page, 'en', 'logSet');
  await expect(readout(page, 'rest')).toBeVisible();
  await tap(page, 'en', 'skipRest');

  await expect(readout(page, 'rest'), 'the countdown is gone').toHaveCount(0);
  await expect(action(page, 'en', 'logSet'), 'the next set is ready').toBeEnabled();
});

test('the last set offers finishing the session, and finishing writes it to the log', async ({ page }) => {
  await openGym(page, { sets: 1, rest: 30 });

  await tap(page, 'en', 'logSet');
  await expect.poll(async () => (await firstDone(page))?.done ?? false).toBe(true);

  /* Two presses, by the owner's decision, and nothing opens by itself: the primary on a
     completed session reads Finish session and opens the summary, and the summary's own
     Finish session is what closes the session. */
  await expect(readout(page, 'summary-session'), 'nothing opens by itself').toHaveCount(0);
  await tap(page, 'en', 'finishSession');
  await expect(readout(page, 'summary-session'), 'the primary opens the summary').toBeVisible();
  await tapSheet(page, 'en', 'finishSession');
  await expect.poll(async () => (await readSnapshot(page))?.active ?? null).toBeNull();
  const log = (await readSnapshot(page))?.sessions ?? [];
  expect(log.some((s) => s.id === 'gym-fixture'), 'the finished session is in the log').toBe(true);
});

test('closing during a measured set comes back to the same set with the clock still running', async ({ page }) => {
  await openGym(page, { measureSetTime: true, rest: 30 });

  await tap(page, 'en', 'startSet');
  await page.waitForTimeout(1_500);

  await page.reload();
  await appReady(page);
  await enterSession(page, 'en');

  const active = (await readSnapshot(page))?.active;
  expect(active?.set, 'still on the same set').toBe(0);
  expect(active?.phase, 'the set is still running').toBe('work');
  const left = await shownClock(page, 'timer');
  expect(left, 'the clock came back with time left on it').toBeGreaterThan(0);
});

test('closing during the rest comes back to the rest that is still running', async ({ page }) => {
  await openGym(page, { rest: 30 });

  await tap(page, 'en', 'logSet');
  /* The rest has to reach storage before the app is closed, or the reload races the
     write and the reopen is judged on a snapshot the press never got to. This is the
     precondition, not the assertion: what the test is about is the reopen below. If
     the rest never lands, this fails here and says so. */
  await expect
    .poll(async () => (await readSnapshot(page))?.active?.phase ?? '', {
      message: 'the rest reached storage before the app was closed',
    })
    .toBe('rest');
  await page.reload();
  await appReady(page);
  await enterSession(page, 'en');

  const active = (await readSnapshot(page))?.active;
  expect(active?.phase, 'still resting').toBe('rest');
  const left = await shownClock(page, 'rest');
  expect(left, 'the rest did not restart from the top').toBeLessThanOrEqual(30);
  expect(left, 'and it did not end while the app was closed').toBeGreaterThan(0);
});

test('closing after a set was saved keeps it, and a second reopen does not duplicate it', async ({ page }) => {
  await openGym(page, { rest: 30 });

  await tap(page, 'en', 'logSet');
  await expect.poll(async () => (await firstDone(page))?.done ?? false).toBe(true);

  await page.reload();
  await appReady(page);
  await enterSession(page, 'en');
  expect(await doneCount(page), 'the saved set is still there').toBe(1);

  await page.reload();
  await appReady(page);
  expect(await doneCount(page), 'and reopening again does not duplicate it').toBe(1);
});
