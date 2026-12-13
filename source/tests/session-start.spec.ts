import { test, expect } from '@playwright/test';
import { appReady, emptySnapshot, readSnapshot, seed } from './load-helpers';
import { clearRefusals, installWriteProbe, readProbe, refuseWriteCarrying, writesSettled } from './write-probe';

/* Starting a session navigates on the write, not on the intent.
 *
 * The start used to call setActive and go to the session screen without reading the
 * result. A device that refused the write left the person on a screen showing a
 * session that was never on disk: logging a set there wrote into a snapshot the
 * device had already refused, and a reopen found nothing at all.
 *
 * The probe refuses the put that carries the new session, so this fails if the
 * screen appears on a start that did not land, and it checks the refusal really
 * happened (a run where the predicate never matched would pass for the wrong
 * reason).
 */

const carriesStart = (snap: any): boolean => !!snap?.active;

test('a start the device refused does not open the session screen', async ({ page }) => {
  await installWriteProbe(page);
  await seed(page, emptySnapshot({ settings: { ...emptySnapshot().settings, onboarded: true } }));
  await page.clock.install();
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1_000);
  await writesSettled(page);

  await refuseWriteCarrying(page, carriesStart);
  await page.getByRole('button', { name: 'Quick start' }).click();
  await page.clock.runFor(5_000);
  await writesSettled(page);

  const probe = await readProbe(page);
  expect(probe.failed, 'the write carrying the new session was refused').toBeGreaterThan(0);
  expect(probe.failWhenHits, 'the predicate matched the start itself').toBeGreaterThan(0);

  await expect(page.locator('.ld-session-main'), 'no session screen for a session that is not on disk').toHaveCount(0);
  await expect(page.locator('.ld-banner'), 'the person is told the start did not save')
    .toContainText('could not be started');
  expect((await readSnapshot(page))?.active, 'nothing was written').toBeNull();

  /* The same tap, this time on a device that takes the write: the screen follows it. */
  await clearRefusals(page);
  await page.getByRole('button', { name: 'Quick start' }).click();
  await page.clock.runFor(5_000);
  await writesSettled(page);
  await expect(page.locator('.ld-session-main')).toBeVisible();
  await expect(page.locator('.ld-banner'), 'the notice left with the start that landed').toHaveCount(0);
  await page.reload();
  await appReady(page);
  expect((await readSnapshot(page))?.active, 'and the started session survives a reopen').not.toBeNull();
});
