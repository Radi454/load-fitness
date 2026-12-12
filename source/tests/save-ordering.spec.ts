import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { appReady, emptySnapshot, finishedSession, readSnapshot, runningSession, seed } from './load-helpers';
import { holdNextWrite, installWriteProbe, readProbe, refuseNextWrite, releaseHeldWrite, writesSettled } from './write-probe';
import { enterSession, pick, readout, shown, tap } from './gym-helpers';

/* Save ordering.
 *
 * The app writes one snapshot to IndexedDB. It used to have two paths: a 250 ms
 * debounced write, and a direct write when a set is confirmed. A set logged
 * right after Quick start confirmed "Set saved." and then the older debounced
 * write, which carried a snapshot from before the set, landed on top of it.
 *
 * These tests drive the debounce with Playwright's fake clock, so nothing here
 * waits a fixed time. A deferred write is released by advancing the clock, and
 * the test then waits until no IndexedDB open or put is in flight.
 *
 * The screen these tests drive is the gym-mode session screen (features/workout/ui),
 * and the fixture is the fast path: measure set time is off, so the primary action
 * records the set and reads Log set for every set. The weight and reps are pickers
 * now, and a weight the picker does not offer is typed inside the picker's sheet, so
 * a set gets its numbers through tests/gym-helpers.ts rather than through stepper
 * buttons that are no longer on the screen. What each test asserts about the write,
 * the pending window, the refusal and the retry is unchanged.
 */

/** Stops time. A deferred write only runs when the test advances the clock, so
 *  nothing depends on how long a click or a read takes. Then lets the boot write
 *  land, so the next write a test catches in flight is its own. */
async function freezeClock(page: Page): Promise<void> {
  await page.clock.install();
  const now = await page.evaluate(() => Date.now());
  await page.clock.pauseAt(now + 1_000);
  await page.clock.runFor(5_000);
  await expect.poll(async () => {
    const probe = await readProbe(page);
    return probe.started > 0 && probe.settled >= probe.started;
  }, { timeout: 15_000 }).toBe(true);
  await writesSettled(page);
}

async function startAndLogSet(page: Page): Promise<string> {
  await page.getByRole('button', { name: 'Quick start' }).click();
  await expect(page.locator('.ld-session-main')).toBeVisible();
  const exercise = await page.locator('.ld-session-exname').innerText();
  await expect(readout(page, 'set')).toContainText('Set 1');
  /* Give the set real numbers, so "its data" is checkable on disk: 10 kg from the
     weight picker, which is the only way a weight reaches a set on this screen.
     The picker writes a draft, so the number is polled on the readout that shows it
     instead of being read at the instant the sheet closes. */
  await pick(page, 'en', 'weight', '10');
  await expect.poll(async () => shown(page, 'weight'), 'the picked weight is the one on the set').toBe(10);
  await tap(page, 'en', 'logSet');
  /* Wait on the set landing on the device, not on the confirmation: the flash
     clears after 1.2 s, so it is a race, and the position on disk is the fact it
     was standing in for. */
  await expect.poll(
    async () => (await readSnapshot(page))?.active?.session.entries[0].sets[0].done,
    'the set is on disk',
  ).toBe(true);
  return exercise;
}

/** A session in progress at set 2, with one set already logged, and a history. */
function runningFixture() {
  /* The screen keeps the numbers for the set the person is on in the running
     session, and seeds them when it opens one. The fixture carries the draft it
     would seed, so opening the screen writes nothing of its own and every write
     these tests see is the one they caused. */
  const active = {
    ...runningSession('review-open'),
    draft: { weight: 60, reps: 8, rir: 2, bodyweight: false, source: 'draft' },
  };
  return emptySnapshot({
    sessions: [finishedSession('review-history')],
    active: active as ReturnType<typeof runningSession>,
    settings: { ...emptySnapshot().settings, onboarded: true },
  });
}

async function openSession(page: Page): Promise<void> {
  await enterSession(page, 'en');
}

/** Leaves a running rest. The bar is absent until the rest is over, and Skip rest is
 *  the control that ends it early, so a test that needs the primary clears it first. */
async function clearRest(page: Page): Promise<void> {
  const skip = page.getByRole('button', { name: 'Skip rest', exact: true });
  if (!(await skip.isVisible().catch(() => false))) return;
  await skip.click();
  await expect(page.locator('.ld-gm-primary'), 'the primary is back once the rest is over').toBeVisible();
}

async function chooseUnits(page: Page, value: 'kg' | 'lb'): Promise<void> {
  await page.getByRole('button', { name: 'Settings' }).first().click();
  const units = page.getByRole('group', { name: 'Units' });
  await units.getByRole('button', { name: value, exact: true }).click();
  await expect(units.getByRole('button', { name: value, exact: true })).toHaveAttribute('aria-pressed', 'true');
}

test.describe('Save ordering', () => {
  test('a set logged immediately after quick start is on disk and survives a reopen', async ({ page }) => {
    await installWriteProbe(page);
    await seed(page, emptySnapshot());
    await freezeClock(page);
    await writesSettled(page);

    const exercise = await startAndLogSet(page);

    /* Release any deferred write, then wait for every write to finish. On a build
       where the deferred write carries an older snapshot, it lands here. */
    await page.clock.runFor(5_000);
    const probe = await writesSettled(page);

    const written = await readSnapshot(page);
    expect(written?.active?.set, 'the logged set is the position on disk').toBe(1);
    const first = written?.active?.session.entries[0].sets[0];
    expect(first?.done, 'the set is recorded on disk').toBe(true);
    expect(first?.reps).toBeGreaterThan(0);
    expect(first?.weight, 'the weight typed into the set is on disk').toBe(10);
    expect(typeof first?.rir).toBe('number');
    expect(probe.maxConcurrent, 'writes never overlap').toBeLessThanOrEqual(1);

    /* Close and reopen. */
    await page.goto('./');
    await appReady(page);
    await expect(page.getByRole('button', { name: 'Continue your workout' })).toBeVisible();

    const reopened = await readSnapshot(page);
    expect(reopened?.active?.set, 'the same set is still the position on disk').toBe(1);
    expect(reopened?.active?.session.entries[0].sets[0]).toMatchObject({
      done: true, reps: first?.reps, weight: first?.weight, rir: first?.rir,
    });

    await page.getByRole('button', { name: 'Continue your workout' }).click();
    await expect(page.locator('.ld-session-main')).toBeVisible();
    await expect(page.locator('.ld-session-exname')).toHaveText(exercise);
    await expect(readout(page, 'set')).toContainText('Set 2');
  });

  test('an earlier edit that has not been drawn yet is not lost when the deferred write is cancelled', async ({ page }) => {
    await installWriteProbe(page);
    await seed(page, emptySnapshot());
    await freezeClock(page);
    await writesSettled(page);

    /* One edit that only a deferred write would carry, then the set, all before
       the clock moves: the set's own write takes over the waiting one. */
    await page.getByRole('button', { name: 'Settings' }).first().click();
    await page.getByRole('group', { name: 'Units' }).getByRole('button', { name: 'lb', exact: true }).click();
    await page.getByRole('button', { name: 'Today' }).first().click();
    await expect(page.getByRole('button', { name: 'Quick start' })).toBeVisible();
    await startAndLogSet(page);

    await page.clock.runFor(5_000);
    await writesSettled(page);

    const written = await readSnapshot(page);
    expect(written?.settings.unit, 'the waiting edit reached the disk').toBe('lb');
    expect(written?.active?.set).toBe(1);
    expect(written?.active?.session.entries[0].sets[0].done).toBe(true);

    await page.goto('./');
    await appReady(page);
    const reopened = await readSnapshot(page);
    expect(reopened?.settings.unit).toBe('lb');
    expect(reopened?.active?.set).toBe(1);
    await expect(page.getByRole('button', { name: 'Continue your workout' })).toBeVisible();
  });

  test('a write that fails says so, keeps the disk as it was, and the set can be logged again', async ({ page }) => {
    await installWriteProbe(page);
    await seed(page, emptySnapshot());
    await freezeClock(page);
    await writesSettled(page);

    await page.getByRole('button', { name: 'Quick start' }).click();
    await expect(page.locator('.ld-session-main')).toBeVisible();
    /* Quick start writes the new session straight away, so the refusal is armed
       after it: the next put is the set's own. */
    await writesSettled(page);
    await refuseNextWrite(page, 1);
    await page.getByRole('button', { name: 'Log set' }).click();

    /* No false confirmation, and the failure is on screen. */
    await expect(page.locator('.ld-banner')).toContainText('Could not save');
    await expect(page.getByText('Set saved.')).toHaveCount(0);

    await page.clock.runFor(5_000);
    const probe = await writesSettled(page);
    expect(probe.failed, 'the refused write was reported as failed').toBeGreaterThanOrEqual(1);

    const afterFailure = await readSnapshot(page);
    expect(afterFailure?.active?.set, 'the failed write left the position alone').toBe(0);
    expect(afterFailure?.active?.session.entries[0].sets[0].done, 'the failed set is not on disk').toBe(false);

    /* A refused set is not offered a Retry that could clear the notice without
       recording it: the banner says the set is not recorded, and Log set is the
       action that records it. */
    await expect(page.locator('.ld-banner').getByRole('button')).toHaveCount(0);

    /* Logging the same set again goes through. */
    await page.getByRole('button', { name: 'Log set' }).click();
    await expect.poll(
      async () => (await readSnapshot(page))?.active?.session.entries[0].sets[0].done,
      'the retry put the set on disk',
    ).toBe(true);
    await page.clock.runFor(5_000);
    await writesSettled(page);

    const afterRetry = await readSnapshot(page);
    expect(afterRetry?.active?.set).toBe(1);
    expect(afterRetry?.active?.session.entries[0].sets[0].done).toBe(true);
    await expect(page.locator('.ld-banner')).toHaveCount(0);
  });
  test('a set whose write fails is not recorded, and a newer edit still saves on its own', async ({ page }) => {
    await installWriteProbe(page);
    await seed(page, emptySnapshot());
    await freezeClock(page);
    await writesSettled(page);
    expect((await readSnapshot(page))?.settings.unit).toBe('kg');

    await page.getByRole('button', { name: 'Quick start' }).click();
    await expect(page.locator('.ld-session-main')).toBeVisible();
    const exercise = await page.locator('.ld-session-exname').innerText();
    await pick(page, 'en', 'weight', '10');
    await expect.poll(async () => shown(page, 'weight'), 'the picked weight is on the set').toBe(10);

    /* Catch the set's write in flight. */
    const preCommit = await readProbe(page);
    await holdNextWrite(page);
    await page.getByRole('button', { name: 'Log set' }).click();

    /* While it is in flight: the app says it is saving, never that it saved, and
       nothing has reached the disk. */
    await expect(page.getByRole('button', { name: 'Saving…' })).toBeVisible();
    await expect(page.getByText('Set saved.')).toHaveCount(0);
    const inFlight = await readProbe(page);
    expect(inFlight.held, 'the set write is caught in flight').toBe(1);
    expect(inFlight.settled, 'no write has finished yet').toBe(preCommit.settled);

    /* A visible edit while the set is in flight. */
    await page.getByRole('button', { name: 'Settings' }).first().click();
    const units = page.getByRole('group', { name: 'Units' });
    await units.getByRole('button', { name: 'lb', exact: true }).click();
    await expect(units.getByRole('button', { name: 'lb', exact: true })).toHaveAttribute('aria-pressed', 'true');
    expect((await readProbe(page)).settled, 'the unit edit has not been written either').toBe(preCommit.settled);

    /* The set's write is refused: the armed abort takes the put this held write
       is about to issue, so the refusal is the set's own write and not another. */
    await refuseNextWrite(page, 1);
    await releaseHeldWrite(page);
    await expect(page.locator('.ld-banner')).toContainText('Could not save');

    /* Back on the session: the position did not move, no rest timer started, the
       set is ready to log again. */
    await page.getByRole('button', { name: 'Today' }).first().click();
    await page.getByRole('button', { name: 'Continue your workout' }).click();
    await expect(page.locator('.ld-session-main')).toBeVisible();
    await expect(page.locator('.ld-session-exname')).toHaveText(exercise);
    await expect(readout(page, 'set')).toContainText('Set 1');
    await expect(page.locator('.ld-timer'), 'the refused set started no rest').toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Log set' })).toBeVisible();
    await expect(page.getByText('Set saved.')).toHaveCount(0);

    /* The newer edit saves on its own. */
    await page.clock.runFor(5_000);
    await writesSettled(page);
    const afterEdit = await readSnapshot(page);
    expect(afterEdit?.settings.unit).toBe('lb');
    expect(afterEdit?.active?.set, 'the failed set did not move the position').toBe(0);
    expect(afterEdit?.active?.session.entries[0].sets[0].done).toBe(false);

    /* Reopen with no set retry: the unit persisted, the set never landed. */
    await page.goto('./');
    await appReady(page);
    const reopened = await readSnapshot(page);
    expect(reopened?.settings.unit).toBe('lb');
    expect(reopened?.active?.set).toBe(0);
    expect(reopened?.active?.session.entries[0].sets[0].done, 'the failed set never lands').toBe(false);
    expect(reopened?.sessions).toHaveLength(0);

    /* A later routine save does not revive it. */
    await page.getByRole('button', { name: 'Settings' }).first().click();
    await page.clock.install().catch(() => undefined);
    const now = await page.evaluate(() => Date.now());
    await page.clock.pauseAt(now + 1_000);
    const beforeRoutine = await readProbe(page);
    await page.getByRole('button', { name: 'Sound cues' }).first().click();
    await page.clock.runFor(5_000);
    const afterRoutineProbe = await writesSettled(page);
    expect(afterRoutineProbe.started, 'the routine save really wrote').toBeGreaterThan(beforeRoutine.started);
    const afterRoutine = await readSnapshot(page);
    expect(afterRoutine?.active?.session.entries[0].sets[0].done, 'a routine save does not revive it').toBe(false);
    expect(afterRoutine?.active?.set).toBe(0);

    /* An explicit retry: the set is polled onto the device, not the confirmation. */
    await page.getByRole('button', { name: 'Today' }).first().click();
    await page.getByRole('button', { name: 'Continue your workout' }).click();
    await expect(readout(page, 'set')).toContainText('Set 1');
    await page.getByRole('button', { name: 'Log set' }).click();
    await expect.poll(
      async () => (await readSnapshot(page))?.active?.session.entries[0].sets[0].done,
      'the retry put the set on disk',
    ).toBe(true);
    await writesSettled(page);
    const retried = await readSnapshot(page);
    expect(retried?.active?.set).toBe(1);
    expect(retried?.active?.session.entries[0].sets.filter((s) => s.done)).toHaveLength(1);

    /* Reopen: exactly one completed set, and a further save keeps it. */
    await page.goto('./');
    await appReady(page);
    const oneSet = await readSnapshot(page);
    expect(oneSet?.active?.session.entries[0].sets.filter((s) => s.done)).toHaveLength(1);
    await page.getByRole('button', { name: 'Continue your workout' }).click();
    /* The set logged before the reopen started a rest, and the rest outlives the
       page: leave it before the primary is expected. */
    await clearRest(page);
    await page.getByRole('button', { name: 'Log set' }).click();
    await expect.poll(
      async () => (await readSnapshot(page))?.active?.session.entries[0].sets.filter((x) => x.done).length,
      'the second set is on disk',
    ).toBe(2);
    await writesSettled(page);
    const twoSets = await readSnapshot(page);
    expect(twoSets?.active?.session.entries[0].sets.filter((s) => s.done)).toHaveLength(2);
  });
  test('a second set cannot start while the first set write is unresolved, and the refused set never lands', async ({ page }) => {
    await installWriteProbe(page);
    await seed(page, runningFixture());
    await freezeClock(page);
    await writesSettled(page);

    const original = await readSnapshot(page);
    expect(original?.active?.set, 'the fixture sits on set 2').toBe(1);
    await openSession(page);
    await expect(readout(page, 'set')).toContainText('Set 2');

    /* Catch set A's write in flight. */
    await holdNextWrite(page);
    await page.getByRole('button', { name: 'Log set' }).click();
    await expect(page.getByRole('button', { name: /saving/i })).toBeDisabled();
    await expect(page.getByText('Set saved.')).toHaveCount(0);
    const held = await readProbe(page);
    expect(held.held, 'the set write is caught in flight').toBe(1);

    /* While it is unresolved: a newer ordinary edit, then a second set. The edit
       is built from the settled state, so the pending set cannot come back in
       through it, and the second set is blocked at the store. */
    await chooseUnits(page, 'lb');
    await openSession(page);
    await expect(readout(page, 'set'), 'the settled position, not the pending one').toContainText('Set 2');
    await expect(page.getByRole('button', { name: /saving/i }), 'a second set is blocked while the first is unresolved').toBeDisabled();
    expect((await readProbe(page)).started, 'no second set write was attempted').toBe(held.started);
    expect((await readSnapshot(page))?.active, 'nothing of the pending set is on disk').toEqual(original?.active);

    /* A is refused. The screen says so, and the set is not there. */
    await refuseNextWrite(page, 1);
    await releaseHeldWrite(page);
    await expect(page.locator('.ld-banner'), 'the refusal is on screen').toContainText('Could not save');
    await expect(readout(page, 'set'), 'the refused set did not move the position').toContainText('Set 2');

    await page.clock.runFor(5_000);
    await writesSettled(page);
    const afterFailure = await readSnapshot(page);
    expect(afterFailure?.active, 'the refused set never reached the disk').toEqual(original?.active);
    expect(afterFailure?.settings.unit, 'the newer edit saved on its own').toBe('lb');

    /* Close and reopen: the newer edit is there, the refused set is not. */
    await page.goto('./');
    await appReady(page);
    await writesSettled(page);
    const reopened = await readSnapshot(page);
    expect(reopened?.settings.unit).toBe('lb');
    expect(reopened?.active).toEqual(original?.active);
    expect(reopened?.active?.session.entries[0].sets.map((s) => s.done)).toEqual([true, false, false]);

    /* Logging the set now puts exactly that set on disk. */
    await openSession(page);
    await expect(readout(page, 'set')).toContainText('Set 2');
    await page.getByRole('button', { name: 'Log set' }).click();
    await expect.poll(
      async () => (await readSnapshot(page))?.active?.session.entries[0].sets.filter((x) => x.done).length,
      'the set is on disk',
    ).toBe(2);
    await writesSettled(page);
    const logged = await readSnapshot(page);
    expect(logged?.active?.set).toBe(2);
    expect(logged?.active?.session.entries[0].sets.map((s) => s.done)).toEqual([true, true, false]);
  });

  test('two refused sets in a row leave the disk as it was, and an ordinary save after them carries neither', async ({ page }) => {
    await installWriteProbe(page);
    await seed(page, runningFixture());
    await freezeClock(page);
    await writesSettled(page);

    const original = await readSnapshot(page);
    await openSession(page);

    /* First attempt: the set's own put is aborted. The boot write has landed and
       the clock is paused, so the next put is the set's. */
    await refuseNextWrite(page, 1);
    await page.getByRole('button', { name: 'Log set' }).click();
    await expect(page.locator('.ld-banner')).toContainText('Could not save');
    await page.clock.runFor(5_000);
    await writesSettled(page);
    expect((await readSnapshot(page))?.active).toEqual(original?.active);

    /* Second attempt: refused too. */
    await refuseNextWrite(page, 1);
    await page.getByRole('button', { name: 'Log set' }).click();
    await expect(page.locator('.ld-banner')).toContainText('Could not save');
    await page.clock.runFor(5_000);
    await writesSettled(page);
    const afterRefusals = await readSnapshot(page);
    expect(afterRefusals?.active, 'neither refused set is on disk').toEqual(original?.active);
    expect(afterRefusals?.active?.session.entries[0].sets.map((s) => s.done)).toEqual([true, false, false]);

    /* An ordinary write after them carries neither set. */
    await chooseUnits(page, 'lb');
    await page.getByRole('button', { name: 'Sound cues' }).first().click();
    await page.clock.runFor(5_000);
    await writesSettled(page);
    const afterOrdinary = await readSnapshot(page);
    expect(afterOrdinary?.settings.unit).toBe('lb');
    expect(afterOrdinary?.active, 'a routine save does not revive a refused set').toEqual(original?.active);

    await page.goto('./');
    await appReady(page);
    await writesSettled(page);
    const reopened = await readSnapshot(page);
    expect(reopened?.settings.unit).toBe('lb');
    expect(reopened?.active).toEqual(original?.active);
  });
});

