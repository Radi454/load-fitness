import { test, expect } from '@playwright/test';
import {
  DEFAULT_SETTINGS,
  appReady,
  digest,
  emptySnapshot,
  finishedSession,
  readSnapshot,
  runningSession,
  seed,
  settle,
} from './load-helpers';

/* P0 acceptance test.
 *
 * Contract under test: in the production build, URL parameters that exist for
 * development must not change app state. A link alone must never erase a log,
 * reset setup, or inject records, and whatever the app does accept from the URL
 * must never be persisted.
 *
 * Against the build at 24b9a58 (assets/app.c7925760d2b8.js) every test in the
 * first describe block fails: ?dev=1&fresh=1 clears the log and the open
 * session and persists the cleared snapshot. After the fix they must pass.
 */

test.describe('P0: development URL parameters must not change app state', () => {
  test('?dev=1&fresh=1 does not erase the log, the open session or setup', async ({ page }) => {
    await seed(page, emptySnapshot({ sessions: [finishedSession()], active: runningSession() }));

    const before = digest(await readSnapshot(page));
    expect(before?.sessions).toEqual(['fixture-finished']);
    expect(before?.active).toEqual({ id: 'fixture-running', ex: 0, set: 1 });
    // Baseline: the seeded state really is what the app is showing.
    await expect(page.getByRole('button', { name: 'Continue your workout' })).toBeVisible();

    await page.goto('?dev=1&fresh=1');
    await appReady(page);
    await settle(page);

    // Nothing erased in memory, and nothing erased on disk.
    expect(digest(await readSnapshot(page))).toEqual(before);
    await expect(page.getByRole('button', { name: 'Continue your workout' })).toBeVisible();

    // Still there after a plain reload.
    await page.goto('./');
    await appReady(page);
    expect(digest(await readSnapshot(page))).toEqual(before);
    await expect(page.getByRole('button', { name: 'Continue your workout' })).toBeVisible();
  });

  test('?dev=1&seed=1 does not inject sample sessions into a real log', async ({ page }) => {
    await seed(page, emptySnapshot({ sessions: [finishedSession()] }));
    const before = digest(await readSnapshot(page));

    await page.goto('?dev=1&onboarded=1&seed=1');
    await appReady(page);
    await settle(page);

    expect(digest(await readSnapshot(page))).toEqual(before);
  });

  test('?dev=1&seed=1 does not inject sample sessions into an empty log', async ({ page }) => {
    await seed(page, emptySnapshot());

    await page.goto('?dev=1&onboarded=1&seed=1');
    await appReady(page);
    await settle(page);

    // A link must not put synthetic sessions in someone's log.
    expect((await readSnapshot(page))?.sessions ?? []).toEqual([]);
  });

  test('?dev=1&onboarded=1 does not mark a new profile as set up', async ({ page }) => {
    await seed(page, emptySnapshot({ settings: { ...DEFAULT_SETTINGS, onboarded: false } }));

    await page.goto('?dev=1&onboarded=1');
    await appReady(page);
    await settle(page);

    const after = await readSnapshot(page);
    expect(after?.settings.onboarded).toBe(false);
    // The first-run setup is still the thing on screen.
    await expect(page.getByRole('button', { name: 'Skip' })).toBeVisible();
  });

  test('a development link is not needed for anything: no dialog or prompt appears', async ({ page }) => {
    // Guards the "with no confirmation" half of the finding: the fix must not
    // replace the silent wipe with a confirm() that a link can still trigger.
    const dialogs: string[] = [];
    page.on('dialog', async (d) => {
      dialogs.push(d.type());
      await d.dismiss();
    });

    await seed(page, emptySnapshot({ sessions: [finishedSession()], active: runningSession() }));
    await page.goto('?dev=1&fresh=1');
    await appReady(page);
    await settle(page);

    expect(dialogs).toEqual([]);
    expect((await readSnapshot(page))?.sessions.map((s) => s.id)).toEqual(['fixture-finished']);
  });

  test('?lang= / ?theme= do not persist a settings change', async ({ page }) => {
    /* Enabled after the fix: ?lang= and ?theme= were development parameters and
     * are now compiled out of the production build with the rest of them, so a
     * link cannot change the stored language or theme. The in-app switch in
     * Settings is the supported way to change them.
     * (At 24b9a58 this failed: ?lang=en&theme=dark on an Arabic, system-theme
     * profile left lang=en and theme=dark in IndexedDB.) */
    await seed(page, emptySnapshot());
    const before = digest(await readSnapshot(page));

    await page.goto('?lang=ar&theme=dark');
    await appReady(page);
    await settle(page);

    expect(digest(await readSnapshot(page))).toEqual(before);
  });
});

test.describe('P0: the legitimate erase path still works', () => {
  test('erase in Settings needs a second tap and then really clears the log', async ({ page }) => {
    await seed(page, emptySnapshot({ sessions: [finishedSession()] }));

    await page.goto('#settings');
    await appReady(page);

    await page.getByRole('button', { name: 'Erase training data' }).click();
    await settle(page);
    // First tap only arms the button.
    expect((await readSnapshot(page))?.sessions).toHaveLength(1);
    await expect(page.getByRole('button', { name: 'Tap again to erase' })).toBeVisible();

    await page.getByRole('button', { name: 'Tap again to erase' }).click();
    await expect
      .poll(async () => (await readSnapshot(page))?.sessions.length ?? -1, { timeout: 10_000 })
      .toBe(0);
  });
});
