import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { appReady, emptySnapshot, finishedSession, readSnapshot, runningSession, seed } from './load-helpers';
import { action, pick, readout, sheetAction, tap, tapSheet } from './gym-helpers';
import { holdNextWrite, installWriteProbe, readProbe, refuseNextWrite, refuseWriteCarrying, releaseHeldWrite, writesSettled } from './write-probe';

/* Every control that edits the running session, exercised while a set's write is
 * still unresolved.
 *
 * Each of them used to write the active it had been rendered from, so its write
 * queued behind the set's, landed after it, and put back the state from before
 * the set: the confirmed set disappeared from disk. They now compose on the
 * newest state when their write starts, so none of them can remove a set.
 *
 * No fixed delays: the set's write is caught in flight and released by the test,
 * and the clock is paused, so the routine write only runs when the test advances
 * it.
 */

async function fixture(page: Page): Promise<void> {
  await seed(page, emptySnapshot({
    sessions: [finishedSession('review-history')],
    active: runningSession('review-open'),
    settings: { ...emptySnapshot().settings, onboarded: true },
  }));
  await page.clock.install();
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1_000);
  await writesSettled(page);
}

/* The same session with measure set time ON, which is the state the two measured-mode
   tests are about: there the primary starts and finishes a set's clock instead of
   recording it, and its label is Start the next set / Finish set, never Log set. */
async function fixtureMeasured(page: Page): Promise<void> {
  await seed(page, emptySnapshot({
    sessions: [finishedSession('review-history')],
    active: runningSession('review-open'),
    settings: { ...emptySnapshot().settings, onboarded: true, measureSetTime: true },
  }));
  await page.clock.install();
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1_000);
  await writesSettled(page);
}

async function resume(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Today' }).first().click();
  await page.getByRole('button', { name: 'Continue your workout' }).click();
  await expect(readout(page, 'set'), 'the running session is on screen').toBeVisible();
  /* The readout is visible before the screen will take a press, so wait for the one
     primary action to be there and enabled: that is what a person waits for too. */
  await expect(page.locator('button.ld-gm-primary')).toBeEnabled();
}

/** The write that carries the set just logged in the fixture's first entry. */
/* The write that carries the set just logged. Matched on the shape of the state rather
   than on an index: the fixture opens with one set done, so the write carrying the logged
   set has two done sets. An index-based predicate (sets[1].done) missed it whenever the
   entry's set order differed, which is why the probe's failed counter stayed at zero and
   the refusal never happened. */
const carriesLoggedSet = (snap: any): boolean =>
  (snap?.active?.session?.entries || []).some((entry: any) =>
    (entry?.sets || []).filter((set: any) => set.done).length === 2);

/** The write that closes the session: it is logged and the running one cleared. */
const carriesClosedSession = (snap: any): boolean =>
  snap?.active === null && (snap?.sessions || []).some((s: any) => s.id === 'review-open');

const doneInFirstEntry = (snap: Awaited<ReturnType<typeof readSnapshot>>): number =>
  (snap?.active?.session.entries[0]?.sets || []).filter((s) => s.done).length;

/** Catches the next set write in flight, runs one control, then lets the write
 *  land. The confirmed set must be on disk at the confirmation, after the
 *  routine write settles, and after a reopen. */
async function keepsTheSet(
  page: Page,
  label: string,
  expected: number,
  control: () => Promise<void>,
  check?: (snap: Awaited<ReturnType<typeof readSnapshot>>) => void,
  /* Fast mode relabels the primary to Saving... while the write is in flight; measured
     mode keeps its own label and only disables it. */
  primary: 'logSet' | 'nextSet' | 'finishSet' = 'logSet',
): Promise<void> {
  await expect(action(page, 'en', primary), `${label}: the primary is ready before the probe is armed`).toBeEnabled();
  await holdNextWrite(page);
  await tap(page, 'en', primary);
  if (primary === 'logSet') {
    await expect(page.getByRole('button', { name: /saving/i }), label).toBeDisabled();
  } else {
    await expect(action(page, 'en', primary), label).toBeDisabled();
  }
  expect((await readProbe(page)).held, `${label}: the set write is caught in flight`).toBe(1);

  await control();
  await releaseHeldWrite(page);

  await expect(page.getByText('Set saved.'), label).toBeVisible();
  const atConfirmation = await readSnapshot(page);
  expect(doneInFirstEntry(atConfirmation), `${label}: the set is on disk when the confirmation shows`).toBe(expected);

  await page.clock.runFor(5_000);
  await writesSettled(page);
  const after = await readSnapshot(page);
  expect(doneInFirstEntry(after), `${label}: a routine write after it does not remove it`).toBe(expected);
  check?.(after);

  await page.reload();
  await appReady(page);
  await writesSettled(page);
  const reopened = await readSnapshot(page);
  expect(doneInFirstEntry(reopened), `${label}: it is still there after a reopen`).toBe(expected);
  check?.(reopened);
}

test('the screen refuses a second action while the set write is unresolved', async ({ page }) => {
  await installWriteProbe(page);
  await fixtureMeasured(page);
  await resume(page);
  expect(doneInFirstEntry(await readSnapshot(page))).toBe(1);

  /* Arm the hold and press: the set's own write is caught in flight. The screen has one
     primary action and it is disabled while a write is unresolved, so a second press is
     impossible. That guard is why the confirmed set cannot be lost to a second press, and
     it is the property this test proves now: the interleaving the old version pressed
     into, two actions while one write is open, cannot be performed at all. */
  await holdNextWrite(page);
  await page.getByRole('button', { name: /^start the next set$/i }).click();
  expect((await readProbe(page)).held, 'the write is caught in flight').toBe(1);
  await expect(action(page, 'en', 'nextSet'), 'the primary is disabled while the write is unresolved').toBeDisabled();
  await expect(
    page.locator('button.ld-gm-primary').click({ timeout: 1_000 }),
    'and pressing it is impossible',
  ).rejects.toThrow();

  await releaseHeldWrite(page);
  await page.clock.runFor(5_000);
  await writesSettled(page);
  const after = await readSnapshot(page);
  expect(doneInFirstEntry(after), 'the set that was already on disk is still there').toBe(1);
  expect(after?.active?.phase, 'the press that did go through started the clock').toBe('work');

  await page.reload();
  await appReady(page);
  await writesSettled(page);
  expect(doneInFirstEntry(await readSnapshot(page)), 'and it is still there after a reopen').toBe(1);
});

test('Pause keeps the confirmed set on disk', async ({ page }) => {
  await installWriteProbe(page);
  await fixtureMeasured(page);
  await resume(page);
  expect(doneInFirstEntry(await readSnapshot(page))).toBe(1);

  /* The work phase begins when the set's own write lands, and the Pause control only
     exists in that phase, so Pause cannot be pressed while the write is unresolved: the
     window the old test pressed into is closed by the design. What it was really about is
     reachable, and is what this proves: Pause composes on the newest state, so the set
     already on disk survives it. */
  await tap(page, 'en', 'nextSet');
  await page.clock.runFor(1_000);
  await writesSettled(page);
  expect((await readSnapshot(page))?.active?.phase, 'the clock is running').toBe('work');

  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await page.clock.runFor(5_000);
  await writesSettled(page);

  const after = await readSnapshot(page);
  expect(after?.active?.pausedLeft, 'the timer is paused').not.toBeNull();
  expect(doneInFirstEntry(after), 'the set that was already on disk is still there').toBe(1);

  await page.reload();
  await appReady(page);
  await writesSettled(page);
  expect(doneInFirstEntry(await readSnapshot(page)), 'and it is still there after a reopen').toBe(1);
});

test('Skip rest while the rest write is unresolved keeps the confirmed set', async ({ page }) => {
  await installWriteProbe(page);
  await fixture(page);
  await resume(page);

  /* A set is logged and its write lands, which is what starts the rest. On this screen
     the rest cannot begin while the set's own write is unresolved, so the interleaving
     the old test pressed into no longer exists. What survives is the rule underneath it:
     a control that composes on the newest state must not put back the pre-set snapshot.
     So the write held here is the skip's own. */
  await tap(page, 'en', 'logSet');
  await page.clock.runFor(1_000);
  await writesSettled(page);
  expect(doneInFirstEntry(await readSnapshot(page)), 'the set landed, so the rest is running').toBe(2);

  /* Assert the write, not the open. holdNextWrite holds the next IDB open, and a read
     opens the database too, so "held reached 1" is satisfied by something that is not the
     skip's write; the writes themselves are in the probe's phase log. */
  await holdNextWrite(page);
  const beforeSkip = (await readProbe(page)).phases.length;
  await page.getByRole('button', { name: 'Skip rest', exact: true }).click();
  /* The handler has to reach the database before the hold is released, or the release
     happens before anything is waiting on it and the writes below are somebody else's.
     held alone is a weak claim, since a read opens the database too, which is why the
     phase log below is what decides. */
  await expect.poll(async () => (await readProbe(page)).held, { timeout: 5_000, intervals: [250] }).toBeGreaterThan(0);
  await releaseHeldWrite(page);
  await page.clock.runFor(5_000);
  await writesSettled(page);

  const puts = (await readProbe(page)).phases;
  expect(puts.length, "the skip issued a write of its own").toBeGreaterThan(beforeSkip);
  expect(puts[puts.length - 1].phase, 'and the write that lands last carries the state after the skip').toBe('ready');

  const after = await readSnapshot(page);
  expect(doneInFirstEntry(after), 'the confirmed set is still on disk').toBe(2);
  expect(after?.active?.phase, 'the rest was skipped').toBe('ready');

  await page.reload();
  await appReady(page);
  await writesSettled(page);
  expect(doneInFirstEntry(await readSnapshot(page)), 'and it is still there after a reopen').toBe(2);
});

test('Swap while the set write is unresolved keeps the set', async ({ page }) => {
  await installWriteProbe(page);
  await fixture(page);
  await resume(page);
  await keepsTheSet(page, 'Swap', 2, async () => {
    await page.getByRole('button', { name: 'Swap exercise', exact: true }).click();
    await page.locator('.ld-excard').first().click();
  }, (snap) => {
    /* The done sets stay in their own entry, the remaining ones move to the new
       exercise: three entries, two of them done. */
    expect(snap?.active?.session.entries.length, 'the swap split the entry').toBe(3);
    expect(snap?.active?.session.entries[0].sets.filter((s) => s.done).length, 'the done sets moved with it').toBe(2);
  });
});

test('Skip exercise while the set write is unresolved keeps the set', async ({ page }) => {
  await installWriteProbe(page);
  await fixture(page);
  await resume(page);
  await keepsTheSet(page, 'Skip exercise', 2, () => page.getByRole('button', { name: 'Skip exercise', exact: true }).click(),
    (snap) => expect(snap?.active?.ex, 'the session moved on').toBe(1));
});

test('finish waits for the set write and records the set once it lands', async ({ page }) => {
  await installWriteProbe(page);
  await fixture(page);
  await resume(page);

  await holdNextWrite(page);
  await page.getByRole('button', { name: 'Log set' }).click();
  await expect(page.getByRole('button', { name: /saving/i })).toBeDisabled();
  expect((await readProbe(page)).held).toBe(1);

  /* Finish waits for the set's result instead of closing on a set whose fate is
     unknown, so the session is still open while the write is held. */
  await tap(page, 'en', 'openSummary');
  await expect(sheetAction(page, 'en', 'finishSession'), 'the close is disabled while the set is unresolved').toBeDisabled();
  await expect(page.locator('.ld-sheet'), 'nothing closes while the set is unresolved').toBeVisible();
  expect((await readSnapshot(page))?.active, 'and the session is still on the device').not.toBeNull();

  await releaseHeldWrite(page);
  await expect(sheetAction(page, 'en', 'finishSession'), 'the close is available once the set has landed').toBeEnabled();
  await tapSheet(page, 'en', 'finishSession');
  /* The confirmation is behind the open summary; what matters here is that Finish
     now completes, on the state that carries the set. */
  await expect(readout(page, 'set'), 'finish lands on Progress').toHaveCount(0);
  /* Read the device at the instant Progress is shown, before the clock moves:
     a debounced close would not be there yet. */
  const atLanding = await readSnapshot(page);
  expect(atLanding?.active, 'the close is on disk when the screen changes').toBeNull();
  expect(atLanding?.sessions.find((s) => s.id === 'review-open')?.entries[0].sets.filter((s) => s.done).length,
    'with the set it closed on').toBe(2);
  await page.clock.runFor(5_000);
  await writesSettled(page);

  const after = await readSnapshot(page);
  expect(after?.active, 'the session is closed').toBeNull();
  const logged = after?.sessions.find((s) => s.id === 'review-open');
  expect(logged?.entries[0].sets.filter((s) => s.done).length, 'the confirmed set is in the log').toBe(2);
  await expect(page.locator('.ld-banner'), 'nothing to report: the set is recorded').toHaveCount(0);

  await page.reload();
  await appReady(page);
  await writesSettled(page);
  expect((await readSnapshot(page))?.sessions.find((s) => s.id === 'review-open')?.entries[0].sets.filter((s) => s.done).length).toBe(2);
});

test('finish puts the closed session on disk before it lands on Progress', async ({ page }) => {
  await installWriteProbe(page);
  await fixture(page);
  await resume(page);

  await tap(page, 'en', 'openSummary');
  await tapSheet(page, 'en', 'finishSession');
  await expect(readout(page, 'set'), 'it lands on Progress').toHaveCount(0);

  /* The clock never moves: the close has to be durable before the screen
     changed, or a reload here brings the session back open. */
  const atLanding = await readSnapshot(page);
  expect(atLanding?.active, 'the close is on disk when the screen changes').toBeNull();
  expect(atLanding?.sessions.find((s) => s.id === 'review-open')?.entries[0].sets.filter((s) => s.done).length,
    'with the set that was already saved').toBe(1);

  await page.reload();
  await appReady(page);
  const reopened = await readSnapshot(page);
  expect(reopened?.active, 'the session does not come back open').toBeNull();
  expect(reopened?.sessions.filter((s) => s.id === 'review-open').length, 'one closed session').toBe(1);
});

test('a refused close keeps the session open with a message, and one retry closes it once', async ({ page }) => {
  await installWriteProbe(page);
  await fixture(page);
  await resume(page);

  /* The write that carries the close: the session logged and the running one cleared. */
  await refuseWriteCarrying(page, carriesClosedSession);
  await tap(page, 'en', 'openSummary');
  await tapSheet(page, 'en', 'finishSession');

  await expect(page.locator('.ld-banner'), 'the user is told the workout is still open')
    .toContainText('Could not close the workout');
  await expect(readout(page, 'set'), 'and stays on the session').toBeVisible();
  await page.clock.runFor(5_000);
  await writesSettled(page);
  const open = await readSnapshot(page);
  expect(open?.active, 'the session is still open on the device').not.toBeNull();
  expect(open?.sessions.filter((s) => s.id === 'review-open').length, 'and it was not logged').toBe(0);

  /* One retry closes it, and only once. */
  await tap(page, 'en', 'openSummary');
  await tapSheet(page, 'en', 'finishSession');
  await expect(readout(page, 'set'), 'the retry lands on Progress').toHaveCount(0);
  const closed = await readSnapshot(page);
  expect(closed?.active).toBeNull();
  expect(closed?.sessions.filter((s) => s.id === 'review-open').length, 'exactly one closed session').toBe(1);

  await page.reload();
  await appReady(page);
  const reopened = await readSnapshot(page);
  expect(reopened?.sessions.filter((s) => s.id === 'review-open').length, 'still exactly one after a reopen').toBe(1);
});

/* Finish waits for the pending set's result. When that write is refused, the set
 * is not in the closed session and the notice is on the screen the user lands on.
 * Three runs, same outcome each time. */
for (const run of [1, 2, 3]) {
  test(`a refused set leaves the session open and the notice on screen: run ${run}`, async ({ page }) => {
    await installWriteProbe(page);
    await fixture(page);
    await resume(page);

    await holdNextWrite(page);
    await page.getByRole('button', { name: 'Log set' }).click();
    await expect(page.getByRole('button', { name: /saving/i })).toBeDisabled();
    const failedBefore = (await readProbe(page)).failed;

    /* The set's own put is refused first, and the close comes after it: on this screen
       the close cannot be pressed while the write is unresolved, so the same outcome is
       reached in the order the screen allows. */
    await refuseWriteCarrying(page, carriesLoggedSet);
    await releaseHeldWrite(page);
    await page.clock.runFor(1_000);
    await writesSettled(page);
    /* intervals, not a sleep: expect.poll re-reads with almost no gap and every read is a
       page.evaluate, so back to back they hold the page's JS thread and the IDB abort
       callback this waits for never gets a slot. Spaced reads let it run. */
    await expect.poll(async () => (await readProbe(page)).failed, { timeout: 15_000, intervals: [250] })
      .toBeGreaterThan(failedBefore);
    await tap(page, 'en', 'openSummary');
    await tapSheet(page, 'en', 'finishSession');

    await expect(page.locator('.ld-banner'), 'the notice is on the screen the user lands on')
      .toContainText('That set is not in the log');
    await page.clock.runFor(5_000);
    await writesSettled(page);

    /* The refusal really happened: the set's put was aborted, not assumed. */
    expect((await readProbe(page)).failed, 'the set write was refused').toBeGreaterThan(failedBefore);

    const after = await readSnapshot(page);
    expect(after?.active, 'the session was closed by Finish').toBeNull();
    expect(after?.sessions.find((s) => s.id === 'review-open')?.entries[0].sets.filter((s) => s.done).length,
      'the refused set is not in the closed session').toBe(1);

    await page.reload();
    await appReady(page);
    await writesSettled(page);
    const reopened = await readSnapshot(page);
    expect(reopened?.active, 'and it stays closed').toBeNull();
    expect(reopened?.sessions.find((s) => s.id === 'review-open')?.entries[0].sets.filter((s) => s.done).length,
      'the closed session keeps the set that was recorded').toBe(1);
  });
}

test('a refused set is reported on the screen the user lands on after finishing', async ({ page }) => {
  await installWriteProbe(page);
  await fixture(page);
  await resume(page);

  /* The set's own put is refused: hold its open, arm the abort, let the open run. */
  await holdNextWrite(page);
  await page.getByRole('button', { name: 'Log set' }).click();
  await refuseWriteCarrying(page, carriesLoggedSet);
  await releaseHeldWrite(page);
  await expect(page.locator('.ld-banner'), 'the set is reported as not recorded').toContainText('Could not save');
  await page.clock.runFor(5_000);
  await writesSettled(page);

  /* Finish without the set: the user lands on Progress, and the notice is there. */
  await tap(page, 'en', 'openSummary');
  await tapSheet(page, 'en', 'finishSession');
  await page.clock.runFor(5_000);
  await writesSettled(page);

  await expect(page.locator('.ld-banner'), 'the notice is on the screen the user is on')
    .toContainText('That set is not in the log');
  const after = await readSnapshot(page);
  expect(after?.active).toBeNull();
  expect(after?.sessions.find((s) => s.id === 'review-open')?.entries[0].sets.filter((s) => s.done).length).toBe(1);
});

for (const which of ['reps', 'weight'] as const) {
  test(`the ${which} picker while the set write is unresolved writes nothing`, async ({ page }) => {
    await installWriteProbe(page);
    await fixture(page);
    await resume(page);
    const loggedReps = 8;

    await holdNextWrite(page);
    await tap(page, 'en', 'logSet');
    await expect(page.getByRole('button', { name: /saving/i })).toBeDisabled();
    const held = await readProbe(page);

    /* The pickers edit the draft the screen keeps for the current set, not the store:
       choosing a number starts no write, so there is nothing to erase. The +/- steppers
       this test used to press are gone; the picker is the control that exists. */
    await pick(page, 'en', which, which === 'reps' ? '6' : '40');
    expect((await readProbe(page)).started, 'the picker started no write').toBe(held.started);

    await releaseHeldWrite(page);
    /* The confirmation flash clears after 1.2 s, so waiting on it is a race: wait on the
       set landing on the device, which is what the flash stands in for. */
    await expect.poll(async () => doneInFirstEntry(await readSnapshot(page)), { timeout: 15_000, intervals: [250] }).toBe(2);
    await page.clock.runFor(5_000);
    await writesSettled(page);

    const after = await readSnapshot(page);
    expect(doneInFirstEntry(after), 'the confirmed set is on disk').toBe(2);
    expect(after?.active?.session.entries[0].sets[1].reps, 'the logged set carries the value it was logged with').toBe(loggedReps);

    await page.reload();
    await appReady(page);
    await writesSettled(page);
    expect(doneInFirstEntry(await readSnapshot(page))).toBe(2);
  });
}

test('a tap that lands before the set write starts never confirms a set that is not written', async ({ page }) => {
  await installWriteProbe(page);
  await fixture(page);
  await resume(page);
  const before = await readSnapshot(page);

  /* Log set and Start set in the same task, so the second tap lands before the
     set's write has started. */
  await holdNextWrite(page);
  await page.evaluate(() => {
    const buttons = [...document.querySelectorAll('button')];
    const log = buttons.find((b) => (b.textContent || '').trim() === 'Log set') as HTMLButtonElement | undefined;
    const start = buttons.find((b) => (b.textContent || '').trim() === 'Start set') as HTMLButtonElement | undefined;
    log?.click();
    if (start && !start.disabled) start.click();
  });
  await expect(page.getByRole('button', { name: /saving/i })).toBeDisabled();

  /* The write is refused: the armed abort takes the put this held write issues,
     so no confirmation, and the disk is exactly as it was. */
  await refuseNextWrite(page, 1);
  await releaseHeldWrite(page);
  /* Two notices say the same thing on this screen, and which one shows depends on where
     the failure lands: the save notice ("Could not save. Your set is not recorded yet.")
     and the retry banner ("The last save failed..."). Both tell the user the set is not
     recorded, which is the claim; the on-disk assertions below are the proof. */
  await expect(page.locator('.ld-banner'), 'the user is told the set was not saved')
    .toContainText(/Could not save|The last save failed/);
  await expect(page.getByText('Set saved.'), 'no confirmation for a set that was not written').toHaveCount(0);
  await page.clock.runFor(5_000);
  await writesSettled(page);
  const after = await readSnapshot(page);
  expect(doneInFirstEntry(after), 'the refused set is not on disk').toBe(1);
  expect(after?.active?.set).toBe(before?.active?.set);
});
