import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { appReady, emptySnapshot, finishedSession, readSnapshot, runningSession, seed } from './load-helpers';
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

async function resume(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Today' }).first().click();
  await page.getByRole('button', { name: 'Continue your workout' }).click();
  await expect(page.locator('.ld-session-main')).toBeVisible();
}

/** The write that carries the set just logged in the fixture's first entry. */
const carriesLoggedSet = (snap: any): boolean => snap?.active?.session?.entries?.[0]?.sets?.[1]?.done === true;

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
): Promise<void> {
  await holdNextWrite(page);
  await page.getByRole('button', { name: 'Log set' }).click();
  await expect(page.getByRole('button', { name: /saving/i }), label).toBeDisabled();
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

test('Start set while the set write is unresolved keeps the set', async ({ page }) => {
  await installWriteProbe(page);
  await fixture(page);
  await resume(page);
  expect(doneInFirstEntry(await readSnapshot(page))).toBe(1);
  await keepsTheSet(page, 'Start set', 2, () => page.getByRole('button', { name: 'Start set', exact: true }).click(),
    (snap) => expect(snap?.active?.phase, 'the timer started').toBe('work'));
});

test('Pause while the set write is unresolved keeps the set', async ({ page }) => {
  await installWriteProbe(page);
  await fixture(page);
  await resume(page);
  await page.getByRole('button', { name: 'Start set', exact: true }).click();
  await page.clock.runFor(1_000);
  await writesSettled(page);
  expect((await readSnapshot(page))?.active?.phase).toBe('work');
  await keepsTheSet(page, 'Pause', 2, () => page.getByRole('button', { name: 'Pause', exact: true }).click(),
    (snap) => expect(snap?.active?.pausedLeft, 'the timer is paused').not.toBeNull());
});

test('Skip rest while the set write is unresolved keeps the set', async ({ page }) => {
  await installWriteProbe(page);
  await fixture(page);
  await resume(page);
  await page.getByRole('button', { name: 'Log set' }).click();
  await expect(page.getByText('Set saved.')).toBeVisible();
  await page.clock.runFor(1_000);
  await writesSettled(page);
  expect(doneInFirstEntry(await readSnapshot(page))).toBe(2);
  await keepsTheSet(page, 'Skip rest', 3, () => page.getByRole('button', { name: 'Skip rest', exact: true }).click(),
    (snap) => expect(snap?.active?.phase, 'the rest was skipped').toBe('ready'));
});

test('Swap while the set write is unresolved keeps the set', async ({ page }) => {
  await installWriteProbe(page);
  await fixture(page);
  await resume(page);
  await keepsTheSet(page, 'Swap', 2, async () => {
    await page.getByRole('button', { name: 'Swap', exact: true }).click();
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
  await page.getByRole('button', { name: 'Finish', exact: true }).click();
  await page.getByRole('button', { name: 'Finish workout', exact: true }).click();
  await expect(page.locator('.ld-session-main'), 'nothing closes while the set is unresolved').toBeVisible();
  expect((await readSnapshot(page))?.active, 'and the session is still on the device').not.toBeNull();

  await releaseHeldWrite(page);
  /* The confirmation is behind the open summary; what matters here is that Finish
     now completes, on the state that carries the set. */
  await expect(page.locator('.ld-session-main'), 'finish lands on Progress').toHaveCount(0);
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

  await page.getByRole('button', { name: 'Finish', exact: true }).click();
  await page.getByRole('button', { name: 'Finish workout', exact: true }).click();
  await expect(page.locator('.ld-session-main'), 'it lands on Progress').toHaveCount(0);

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
  await page.getByRole('button', { name: 'Finish', exact: true }).click();
  await page.getByRole('button', { name: 'Finish workout', exact: true }).click();

  await expect(page.locator('.ld-banner'), 'the user is told the workout is still open')
    .toContainText('Could not close the workout');
  await expect(page.locator('.ld-session-main'), 'and stays on the session').toBeVisible();
  await page.clock.runFor(5_000);
  await writesSettled(page);
  const open = await readSnapshot(page);
  expect(open?.active, 'the session is still open on the device').not.toBeNull();
  expect(open?.sessions.filter((s) => s.id === 'review-open').length, 'and it was not logged').toBe(0);

  /* One retry closes it, and only once. */
  await page.getByRole('button', { name: 'Finish', exact: true }).click();
  await page.getByRole('button', { name: 'Finish workout', exact: true }).click();
  await expect(page.locator('.ld-session-main'), 'the retry lands on Progress').toHaveCount(0);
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

    /* Finish is taken while the set is unresolved; the set's own put is refused,
       and Finish waits for that result before it closes anything. */
    await page.getByRole('button', { name: 'Finish', exact: true }).click();
    await page.getByRole('button', { name: 'Finish workout', exact: true }).click();
    await refuseWriteCarrying(page, carriesLoggedSet);
    await releaseHeldWrite(page);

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
  await page.getByRole('button', { name: 'Finish', exact: true }).click();
  await page.getByRole('button', { name: 'Finish workout', exact: true }).click();
  await page.clock.runFor(5_000);
  await writesSettled(page);

  await expect(page.locator('.ld-banner'), 'the notice is on the screen the user is on')
    .toContainText('That set is not in the log');
  const after = await readSnapshot(page);
  expect(after?.active).toBeNull();
  expect(after?.sessions.find((s) => s.id === 'review-open')?.entries[0].sets.filter((s) => s.done).length).toBe(1);
});

for (const stepper of ['Reps +', 'Weight +']) {
  test(`the ${stepper.replace(' +', '').toLowerCase()} stepper while the set write is unresolved writes nothing`, async ({ page }) => {
    await installWriteProbe(page);
    await fixture(page);
    await resume(page);
    const loggedReps = 8;

    await holdNextWrite(page);
    await page.getByRole('button', { name: 'Log set' }).click();
    await expect(page.getByRole('button', { name: /saving/i })).toBeDisabled();
    const held = await readProbe(page);

    /* The steppers edit the inputs, not the store: no write, so nothing to erase. */
    await page.getByRole('button', { name: stepper, exact: true }).click();
    expect((await readProbe(page)).started, 'the stepper started no write').toBe(held.started);

    await releaseHeldWrite(page);
    await expect(page.getByText('Set saved.')).toBeVisible();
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
  await expect(page.locator('.ld-banner')).toContainText('Could not save');
  await expect(page.getByText('Set saved.'), 'no confirmation for a set that was not written').toHaveCount(0);
  await page.clock.runFor(5_000);
  await writesSettled(page);
  const after = await readSnapshot(page);
  expect(doneInFirstEntry(after), 'the refused set is not on disk').toBe(1);
  expect(after?.active?.set).toBe(before?.active?.set);
});
