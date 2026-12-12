import { test, expect } from '@playwright/test';
import { activeOn, enterSession, openGym } from './gym-helpers';

/* The shell rule: a running session owns the screen. The tab bar is not in the DOM
 * while a session is running, and the way out is a labelled control that returns to
 * اليوم with the session still open.
 *
 * Both halves are asserted against a positive control in the same test, so a green
 * cannot come from a query that never finds anything: the same navigation query has
 * to find the bar on a tabbed screen before its absence in the session means
 * anything.
 */
test('the tab bar is out of the DOM in a session, and the labelled way back returns to Today with the session open', async ({ page }) => {
  await openGym(page, { rest: 0 });

  /* Positive control: the bar is there on a tabbed screen. */
  await page.evaluate(() => { window.location.hash = 'today'; });
  await page.waitForTimeout(500);
  expect(await page.getByRole('navigation').count(), 'the tab bar exists on a tabbed screen').toBeGreaterThan(0);

  await enterSession(page, 'en');
  expect(await page.getByRole('navigation').count(), 'no tab bar in the DOM during a session').toBe(0);

  const back = page.getByRole('button', { name: /^(back|رجوع)$/i }).first();
  await expect(back, 'a labelled way back out of the session').toBeVisible();
  await back.click();

  await expect(page.getByRole('navigation').first(), 'the way back lands on a tabbed screen').toBeVisible();
  const active = await activeOn(page);
  expect(active?.session.id, 'and the session is still open, not dropped').toBe('gym-fixture');
});
