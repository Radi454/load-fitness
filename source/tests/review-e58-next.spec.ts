import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { appReady, emptySnapshot, finishedSession, readSnapshot, runningSession, seed } from './load-helpers';
import { holdNextWrite, installWriteProbe, readProbe, refuseWriteCarrying, releaseHeldWrite, writesSettled } from './write-probe';

/* Reviewer D's checks for the close path, ordered on e58dbef.
 *
 * 1. Finish must be durable before it leaves the session. The existing finish test
 *    advances the clock before it reloads, which is exactly the gap: with the clock
 *    frozen, Finish lands on Progress and the close is still a debounced write, so a
 *    reload brings the session back open. Here nothing advances the clock.
 * 2. A refused-set notice must survive a close write that succeeds: the set is still
 *    not in the log, so the user still needs to know.
 * 3. A refused close write must keep the user on the session with a message, and the
 *    retry must close it exactly once.
 *
 * No fixed delays: the clock is paused and writes are caught by the probe.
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

async function finish(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Finish', exact: true }).click();
  await page.getByRole('button', { name: 'Finish workout', exact: true }).click();
}

type Snap = Awaited<ReturnType<typeof readSnapshot>>;
const closed = (snap: Snap) => snap?.sessions.find((s) => s.id === 'review-open');
const doneInFirstEntry = (snap: Snap) => (snap?.active?.session.entries[0]?.sets || []).filter((s) => s.done).length;

/** The write that carries the set just logged in the fixture's first entry. */
const carriesLoggedSet = (snap: any): boolean => snap?.active?.session?.entries?.[0]?.sets?.[1]?.done === true;
/** The write that closes the fixture's session. */
const carriesClose = (snap: any): boolean => snap?.active === null && (snap?.sessions || []).some((s: any) => s.id === 'review-open');

test('Finish is on the device before Progress is shown: a reload without advancing the clock keeps the session closed', async ({ page }) => {
  await installWriteProbe(page);
  await fixture(page);
  await resume(page);

  await finish(page);
  await expect(page.locator('.ld-session-main'), 'Finish lands on Progress').toHaveCount(0);

  /* Nothing advances the clock and nothing waits: what the user is shown must
     already be on the device. */
  const atLanding = await readSnapshot(page);
  expect(atLanding?.active, 'the closed session is off the device when Progress is shown').toBeNull();
  expect(closed(atLanding), 'and the closed session is in the log').toBeTruthy();

  await page.reload();
  await appReady(page);
  const reopened = await readSnapshot(page);
  expect(reopened?.active, 'a reload right after Finish does not bring the session back open').toBeNull();
  expect(closed(reopened), 'the closed session is still in the log').toBeTruthy();
});

test('a refused-set notice is not cleared by a close write that succeeds', async ({ page }) => {
  await installWriteProbe(page);
  await fixture(page);
  await resume(page);

  await holdNextWrite(page);
  await page.getByRole('button', { name: 'Log set' }).click();
  await expect(page.getByRole('button', { name: /saving/i })).toBeDisabled();
  await finish(page);
  await refuseWriteCarrying(page, carriesLoggedSet);
  await releaseHeldWrite(page);

  await expect(page.locator('.ld-banner'), 'the set is reported as not recorded')
    .toContainText('That set is not in the log');
  await page.clock.runFor(5_000);
  await writesSettled(page);

  const after = await readSnapshot(page);
  expect(after?.active, 'the session was closed').toBeNull();
  expect(after?.sessions.find((s) => s.id === 'review-open')?.entries[0].sets.filter((s) => s.done).length,
    'the refused set is not in the closed session').toBe(1);
  await expect(page.locator('.ld-banner'), 'the notice survives the close write landing')
    .toContainText('That set is not in the log');
});

test('a refused close write keeps the user on the session with a message, and a retry closes it exactly once', async ({ page }) => {
  await installWriteProbe(page);
  await fixture(page);
  await resume(page);

  const failedBefore = (await readProbe(page)).failed;
  await refuseWriteCarrying(page, carriesClose);
  await finish(page);
  await page.clock.runFor(5_000);
  await writesSettled(page);

  expect((await readProbe(page)).failed, 'the close write was really refused').toBeGreaterThan(failedBefore);
  await expect(page.locator('.ld-session-main'), 'the user stays on the session').toBeVisible();
  await expect(page.locator('.ld-banner'), 'and is told the close did not save').toBeVisible();
  expect((await readSnapshot(page))?.active, 'the session is still open on the device').not.toBeNull();

  await finish(page);
  await page.clock.runFor(5_000);
  await writesSettled(page);
  await expect(page.locator('.ld-session-main'), 'the retry closes it').toHaveCount(0);
  const after = await readSnapshot(page);
  expect(after?.active, 'the session is closed on the device').toBeNull();
  expect(after?.sessions.filter((s) => s.id === 'review-open').length, 'exactly one log entry').toBe(1);
});
