import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { appReady, emptySnapshot, readSnapshot, seed } from './load-helpers';
import { tap, tapSheet } from './gym-helpers';

/* Regression: a workout session survives closing and reopening the app and comes
 * back on the same set. This is the behaviour the plan asks to pin before any
 * nutrition work lands (M0: "add a test that passes on the current workout
 * share"). It passes on the build at 24b9a58.
 *
 * The session screen keeps the container the assertions below name. What moved is
 * the close: the running screen opens the summary sheet and the sheet's own
 * 'Finish session' closes the session and writes it, so the close is two presses
 * and neither of them is the old Finish / Finish workout pair. */

/** Opens the summary sheet, then presses the sheet's own Finish session. */
async function closeSession(page: Page): Promise<void> {
  await tap(page, 'en', 'openSummary');
  await tapSheet(page, 'en', 'finishSession');
}

test.describe('Workout session regression', () => {
  test('start a session, log a set, reopen, land on the same set', async ({ page }) => {
    await seed(page, emptySnapshot());
    await appReady(page);

    // Start a session from Today. The button is disabled until the suggestion is
    // built, so wait for the state rather than clicking into a disabled control.
    const quickStart = page.getByRole('button', { name: 'Quick start' });
    await expect(quickStart).toBeEnabled();
    await quickStart.click();
    await expect(page.locator('.ld-session-main')).toBeVisible();

    const exercise = await page.locator('.ld-session-exname').innerText();
    await expect(page.locator('.ld-session-meta')).toContainText('Set 1');

    /* Log the first set. The confirmation toast is a transient overlay, so the
       test waits on the state it stands for (the write landing on disk) instead
       of on the toast being on screen at the moment it looks. */
    const logSet = page.getByRole('button', { name: 'Log set' });
    await expect(logSet).toBeEnabled();
    await logSet.click();

    // The write is real, not just a UI state: position and set flag are on disk.
    await expect.poll(async () => (await readSnapshot(page))?.active?.set ?? -1, { timeout: 10_000 }).toBe(1);
    const written = await readSnapshot(page);
    expect(written?.active?.session.entries[0].sets[0].done).toBe(true);

    // Close (full reload) and reopen.
    await page.goto('./');
    await appReady(page);
    await expect(page.getByRole('button', { name: 'Continue your workout' })).toBeVisible();

    // Back in the session, on the same exercise and the next set.
    await page.getByRole('button', { name: 'Continue your workout' }).click();
    await expect(page.locator('.ld-session-main')).toBeVisible();
    await expect(page.locator('.ld-session-exname')).toHaveText(exercise);
    await expect(page.locator('.ld-session-meta')).toContainText('Set 2');

    /* The first set started its rest, and a rest is not a set: the screen offers
       the rest's own control and no set action until it is over. Ending it is how
       the user gets to the next set, and it is the only step this path gained. */
    await tap(page, 'en', 'skipRest');

    // A second set still logs after the reopen, and lands on disk too.
    const logSecond = page.getByRole('button', { name: 'Log set' });
    await expect(logSecond).toBeEnabled();
    await logSecond.click();
    await expect.poll(async () => (await readSnapshot(page))?.active?.set ?? -1, { timeout: 10_000 }).toBe(2);
    const second = await readSnapshot(page);
    expect(second?.active?.session.entries[0].sets[1].done).toBe(true);
  });

  test('finishing a session writes it to the log and clears the open session', async ({ page }) => {
    await seed(page, emptySnapshot());

    await page.getByRole('button', { name: 'Quick start' }).click();
    await expect(page.locator('.ld-session-main')).toBeVisible();
    await page.getByRole('button', { name: 'Log set' }).click();
    await expect.poll(async () => (await readSnapshot(page))?.active?.set ?? -1, { timeout: 10_000 }).toBe(1);

    await closeSession(page);

    await expect.poll(async () => (await readSnapshot(page))?.sessions.length ?? -1, { timeout: 10_000 }).toBe(1);
    const after = await readSnapshot(page);
    expect(after?.active).toBeNull();
    expect(after?.sessions[0].entries[0].sets.filter((s) => s.done)).toHaveLength(1);
  });
});
