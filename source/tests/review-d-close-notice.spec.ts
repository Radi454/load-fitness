import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { appReady, emptySnapshot, finishedSession, readSnapshot, runningSession, seed } from './load-helpers';
import { installWriteProbe, readProbe, refuseWriteCarrying, writesSettled } from './write-probe';

/* Reviewer D: the refused-close notice's lifecycle.
 *
 * The notice says the workout is still open. If the user then discards the session
 * instead of finishing it, nothing is open, so the notice must not stay on screen
 * claiming otherwise.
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

const carriesClose = (snap: any): boolean => snap?.active === null && (snap?.sessions || []).some((s: any) => s.id === 'review-open');

test('a refused-close notice does not survive the session being discarded', async ({ page }) => {
  await installWriteProbe(page);
  await fixture(page);
  await page.getByRole('button', { name: 'Today' }).first().click();
  await page.getByRole('button', { name: 'Continue your workout' }).click();
  await expect(page.locator('.ld-session-main')).toBeVisible();

  /* A close that is refused: the session stays open and the user is told. */
  await refuseWriteCarrying(page, carriesClose);
  await page.getByRole('button', { name: 'Finish', exact: true }).click();
  await page.getByRole('button', { name: 'Finish workout', exact: true }).click();
  await page.clock.runFor(5_000);
  await writesSettled(page);
  expect((await readProbe(page)).failed, 'the close write was refused').toBeGreaterThan(0);
  await expect(page.locator('.ld-banner'), 'the user is told the close did not save')
    .toContainText('still open');

  /* The user discards the session instead of finishing it. */
  await page.getByRole('button', { name: 'Finish', exact: true }).click();
  await page.getByRole('button', { name: 'Discard this session' }).click();
  await page.clock.runFor(5_000);
  await writesSettled(page);

  const after = await readSnapshot(page);
  expect(after?.active, 'the session was discarded').toBeNull();
  await expect(page.locator('.ld-banner'), 'nothing is open, so nothing says the workout is still open')
    .toHaveCount(0);
  await page.reload();
  await appReady(page);
  expect((await readSnapshot(page))?.active, 'and it stays discarded').toBeNull();
});
