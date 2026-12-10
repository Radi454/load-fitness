import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { appReady, emptySnapshot, readSnapshot, seed } from './load-helpers';
import { installWriteProbe, readProbe, refuseNextWrite, writesSettled } from './write-probe';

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
 */

/** Stops time. A deferred write only runs when the test advances the clock, so
 *  nothing depends on how long a click or a read takes. */
async function freezeClock(page: Page): Promise<void> {
  await page.clock.install();
  const now = await page.evaluate(() => Date.now());
  await page.clock.pauseAt(now + 1_000);
}

async function startAndLogSet(page: Page): Promise<string> {
  await page.getByRole('button', { name: 'Quick start' }).click();
  await expect(page.locator('.ld-session-main')).toBeVisible();
  const exercise = await page.locator('.ld-session-exname').innerText();
  await expect(page.locator('.ld-session-meta')).toContainText('Set 1');
  /* Give the set real numbers, so "its data" is checkable on disk. */
  for (let i = 0; i < 4; i += 1) await page.getByRole('button', { name: 'Weight +' }).click();
  await page.getByRole('button', { name: 'Log set' }).click();
  await expect(page.getByText('Set saved.')).toBeVisible();
  return exercise;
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
    await expect(page.locator('.ld-session-meta')).toContainText('Set 2');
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

    await refuseNextWrite(page, 1);
    await page.getByRole('button', { name: 'Quick start' }).click();
    await expect(page.locator('.ld-session-main')).toBeVisible();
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

    /* Logging the same set again goes through. */
    await page.locator('.ld-banner').getByRole('button', { name: 'Retry' }).click();
    await expect(page.getByText('Set saved.')).toBeVisible();
    await page.clock.runFor(5_000);
    await writesSettled(page);

    const afterRetry = await readSnapshot(page);
    expect(afterRetry?.active?.set).toBe(1);
    expect(afterRetry?.active?.session.entries[0].sets[0].done).toBe(true);
    await expect(page.locator('.ld-banner')).toHaveCount(0);
  });
});
