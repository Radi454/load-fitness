import { test, expect } from '@playwright/test';
import { openGym } from './gym-helpers';
import { readSnapshot } from './load-helpers';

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

const exitButton = (page: import('@playwright/test').Page) =>
    page.locator('.lf-top').getByRole('button', { name: 'Exit focus mode', exact: true });

const dialog = (page: import('@playwright/test').Page) =>
    page.getByRole('dialog', { name: 'Exit focus mode?', exact: true });

/* The whole way in and out, including the confirm press: the screen asks, the host
   closes it, and the session is still running underneath. */
test('the session screen opens the focus mode, and leaving comes back to it', async ({ page }) => {
  await openGym(page, { measureSetTime: true, rest: 30 });

  await expect(page.locator(OLD)).toBeVisible();
  const entry = page.locator(ENTRY);
  await expect(entry, 'the session screen carries the way into focus mode').toBeVisible();
  await entry.click();

  await expect(page.locator(FOCUS)).toBeVisible();
  await expect(page.locator(FOCUS)).toHaveAttribute('data-phase', 'ready');
  /* The focus screen owns the phone: no shell header over it, and no tab bar. */
  await expect(page.locator('header.ld-mast')).toHaveCount(0);
  await expect(page.locator('nav.ld-bottomnav')).toHaveCount(0);

  /* A set is logged, so leaving has to be a decision. */
  await page.locator('.lf-primary').click();
  await expect(page.locator(FOCUS)).toHaveAttribute('data-phase', 'work');
  await page.locator('.lf-primary').click();
  await expect(page.locator(FOCUS)).toHaveAttribute('data-phase', 'rest');
  /* The receipt is drawn only after the single save path came back with the set on
     disk, so waiting for it is what makes «a set is logged» a fact and not a hope. */
  await expect(page.locator('.lf-receipt')).toBeVisible();

  await exitButton(page).click();
  await expect(dialog(page), 'the exit asks first when a set is logged').toBeVisible();
  await dialog(page).locator('button').last().click();

  await expect(page.locator(FOCUS)).toHaveCount(0);
  await expect(page.locator(OLD), 'the session screen is back, with the session still running').toBeVisible();
  await expect(page.locator('header.ld-mast'), 'and the shell is back around it').toBeVisible();
});

test('a reload in the middle of a focus session comes back to the focus screen', async ({ page }) => {
  await openGym(page, { measureSetTime: true, rest: 30 });
  await page.locator(ENTRY).click();
  await expect(page.locator(FOCUS)).toBeVisible();
  await page.locator('.lf-primary').click();
  await expect(page.locator(FOCUS)).toHaveAttribute('data-phase', 'work');
  /* The reload is the test's own action, so it waits for the write it is about to
     depend on: the screen says work the moment the tap lands, and the device says
     work a write later. Reloading before that is a race the test invented. */
  await expect.poll(async () => (await readSnapshot(page))?.active?.phase, { message: 'the started set reached the device' }).toBe('work');

  await page.reload();

  await expect(page.locator(FOCUS), 'the screen the person was on, not the session screen').toBeVisible();
  await expect(page.locator(FOCUS)).toHaveAttribute('data-phase', 'work');
  await expect(page.locator('header.ld-mast')).toHaveCount(0);
});

test('«stay» keeps the person in the focus mode', async ({ page }) => {
  await openGym(page, { measureSetTime: true, rest: 30 });

  await page.locator(ENTRY).click();
  await page.locator('.lf-primary').click();
  await page.locator('.lf-primary').click();
  await expect(page.locator('.lf-receipt')).toBeVisible();

  await exitButton(page).click();
  await expect(dialog(page)).toBeVisible();
  await dialog(page).getByRole('button', { name: 'Stay in focus mode', exact: true }).click();

  await expect(dialog(page)).toHaveCount(0);
  await expect(page.locator(FOCUS), 'still in the focus mode, with the session untouched').toBeVisible();
  await expect(page.locator(OLD)).toHaveCount(0);
});

test('leaving before anything is logged goes straight back', async ({ page }) => {
  await openGym(page, { measureSetTime: true, rest: 30 });

  await page.locator(ENTRY).click();
  await expect(page.locator(FOCUS)).toHaveAttribute('data-phase', 'ready');

  await exitButton(page).click();
  await expect(page.locator(FOCUS)).toHaveCount(0);
  await expect(page.locator(OLD)).toBeVisible();
});
