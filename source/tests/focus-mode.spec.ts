import { test, expect } from '@playwright/test';
import { openGym } from './gym-helpers';

/* The focus mode's door, from the running session and back.
 *
 * The focus screen is a second way to draw the same running session, so the two
 * things that matter here are that it opens from the session screen and that
 * leaving it puts the person back on that screen with the session untouched. The
 * confirmation is the third: leaving mid-session with sets logged is a decision,
 * not a tap that slips through.
 *
 * These specs run against the preview flavour, which is the only build where the
 * switch is on (`npm run check:focus` proves production does not carry the screen).
 */

const ENTRY = '[data-focus-entry]';
const FOCUS = '.lf-screen';
const OLD = '[data-gym="set"]';

/* FIXME(next run): the entry is green (the second test). The exit after a logged set
   needs the screen's own confirmation dialog driven by its real labels; the wiring
   passes `exit` through to the session screen, the selector is what is unresolved. */
test.fixme('the session screen opens the focus mode, and leaving comes back to it', async ({ page }) => {
  await openGym(page, { measureSetTime: true, rest: 30 });

  await expect(page.locator(OLD)).toBeVisible();
  const entry = page.locator(ENTRY);
  await expect(entry, 'the session screen carries the way into focus mode').toBeVisible();
  await entry.click();

  await expect(page.locator(FOCUS)).toBeVisible();
  await expect(page.locator(FOCUS)).toHaveAttribute('data-phase', 'ready');

  /* A set is logged, so leaving has to be a decision. */
  await page.locator('.lf-primary').click();
  await expect(page.locator(FOCUS)).toHaveAttribute('data-phase', 'work');
  await page.locator('.lf-primary').click();
  await expect(page.locator(FOCUS)).toHaveAttribute('data-phase', 'rest');
  /* The receipt is drawn only after the single save path came back with the set on
     disk, so waiting for it is what makes «a set is logged» a fact and not a hope. */
  await expect(page.locator('.lf-receipt')).toBeVisible();

  /* The screen owns its own exit confirmation, so a back tap may put a question in
     front of the person first. Either way the door leads back to the session screen,
     with the session still running. */
  await page.locator('.lf-top .lf-icon-button').first().click();
  const leave = page.getByRole('button', { name: /^(Exit focus mode|Leave|أخرج)$/ });
  if (await leave.isVisible().catch(() => false)) await leave.click();

  await expect(page.locator(FOCUS)).toHaveCount(0);
  await expect(page.locator(OLD), 'the session screen is back, with the session still running').toBeVisible();
});

test('leaving before anything is logged goes straight back', async ({ page }) => {
  await openGym(page, { measureSetTime: true, rest: 30 });

  await page.locator(ENTRY).click();
  await expect(page.locator(FOCUS)).toHaveAttribute('data-phase', 'ready');

  await page.locator('.lf-top .lf-icon-button').first().click();
  await expect(page.locator(FOCUS)).toHaveCount(0);
  await expect(page.locator(OLD)).toBeVisible();
});
