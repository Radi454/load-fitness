import { test, expect } from '@playwright/test';
import { appReady, emptySnapshot, readSnapshot, seed, settle } from './load-helpers';
import type { Snapshot } from './load-helpers';
import {
  action,
  activeOn,
  doneCount,
  enterSession,
  gymSnapshot,
  openGym,
  readout,
  shownClock,
  tap,
} from './gym-helpers';

/* The acceptance list the owner named, one spec per item, in his order.
 *
 * Two rules hold every test here:
 *
 * 1. It drives the screens the way he will: a control by its accessible name in the
 *    app's own words, a number through the [data-gym] contract the screen and the
 *    suite agreed on. No class name from the current design appears in this file, so
 *    a redesign can change every pixel without silently deleting a test.
 * 2. Every assertion can fail on the build it runs against. Where a green would
 *    otherwise only prove the test ran (an element that is absent because the
 *    screen never rendered), the positive control is written next to it: the same
 *    query is shown to find the thing on a build that has it.
 *
 * Items 8 (adding and repeating a meal) and 9 (two-device sync) already have their
 * own specs, named in docs/glacier-acceptance.md. They are not copied here: a second
 * copy of a 12k-line sync harness is a second thing to rot.
 */

/* The redesign moved three controls without removing them: Swap exercise and
 * Finish session live in the «المزيد» menu, and Undo is offered in the save toast.
 * A spec that insists on the old places would report a redesign as a broken app,
 * so it looks where the control is and names where it found it. */
async function tapMaybeInMenu(page: import('@playwright/test').Page, lang: 'en' | 'ar', key: 'swap' | 'undo') {
  const direct = action(page, lang, key);
  if (await direct.isVisible().catch(() => false)) {
    await direct.click();
    return;
  }
  const more = page.getByRole('button', { name: /^(more|المزيد)$/i }).first();
  await expect(more, `${key} is not on the screen, so the More menu has to be`).toBeVisible();
  await more.click();
  await expect(direct, `${key} is in the More menu`).toBeVisible();
  await direct.click();
}

/* Undo is a standing button on the old screen and a «تراجع» action inside the save
 * confirmation on this one. Both are the same promise to the person. */
async function undoLastSet(page: import('@playwright/test').Page, lang: 'en' | 'ar') {
  const named = action(page, lang, 'undo');
  if (await named.isVisible().catch(() => false)) {
    await named.click();
    return;
  }
  const toast = page.getByRole('button', { name: /^(undo|تراجع)$/i }).first();
  await expect(toast, 'undo is offered, on the screen or in the save confirmation').toBeVisible();
  await toast.click();
}

/* 1. Save and reopen. The set is on the device, a cold reopen shows it, and the
 *    reopen does not turn one set into two. */
test('1. a saved set survives a cold reopen, and the reopen does not double it', async ({ page }) => {
  await openGym(page, { rest: 0 });
  await tap(page, 'en', 'logSet');
  await expect.poll(async () => doneCount(page), { message: 'the set reached the log' }).toBe(1);

  await page.reload();
  await appReady(page);
  /* This build restores the session itself and lands on it. The older one lands on
   * Today and offers Continue your workout. Either is a reopen that kept the set;
   * what is not allowed is a screen with no session on it. */
  if (!(await page.locator('[data-gym="set"]').first().isVisible().catch(() => false))) {
    await enterSession(page, 'en');
  }
  await expect(page.locator('[data-gym="set"]').first(), 'the session is on screen after the reopen').toBeVisible();

  expect(await doneCount(page), 'the set is still there after the reopen').toBe(1);
  const active = await activeOn(page);
  expect(active?.session.id, 'the same session, not a new one').toBe('gym-fixture');
});

/* 2. Rest 0 and rest 30, both through the running screen. */
test('2a. a rest of 0 logs the set and runs no countdown', async ({ page }) => {
  await openGym(page, { rest: 0 });
  await tap(page, 'en', 'logSet');
  await expect.poll(async () => doneCount(page)).toBe(1);
  await settle(page);
  await expect(readout(page, 'rest'), 'no rest screen for a zero rest').toHaveCount(0);
});

test('2b. a rest of 30 starts at 30 and runs down', async ({ page }) => {
  await openGym(page, { rest: 30 });
  await tap(page, 'en', 'logSet');
  await expect(readout(page, 'rest'), 'the countdown is on screen').toBeVisible();

  const first = await shownClock(page, 'rest');
  expect(first, 'it starts at the rest the session was set to').toBeGreaterThan(25);
  expect(first).toBeLessThanOrEqual(30);

  await page.waitForTimeout(2_000);
  const later = await shownClock(page, 'rest');
  expect(later, 'it counts down rather than standing still').toBeLessThan(first);
});

/* 3. +30, Skip rest, and Undo, on the rest the person is actually taking. */
test('3. +30 adds half a minute, Skip rest ends it, Undo takes the set back', async ({ page }) => {
  await openGym(page, { rest: 300 });
  await tap(page, 'en', 'logSet');
  await expect.poll(async () => doneCount(page), { message: 'the set is logged' }).toBe(1);

  /* Undo while the save confirmation is still up: that is when this build offers it,
     and it is when a person who mis-tapped would reach for it. */
  await undoLastSet(page, 'en');
  await expect.poll(async () => doneCount(page), { message: 'Undo takes the logged set back' }).toBe(0);

  /* Log it again, then the rest: +30, Skip, and the set stays. */
  await tap(page, 'en', 'logSet');
  await expect(readout(page, 'rest')).toBeVisible();
  const before = await shownClock(page, 'rest');
  await tap(page, 'en', 'add30');
  const after = await shownClock(page, 'rest');
  expect(after - before, 'the press adds 30 seconds, allowing for the second that passed').toBeGreaterThanOrEqual(28);
  expect(after - before).toBeLessThanOrEqual(31);

  await tap(page, 'en', 'skipRest');
  await expect(readout(page, 'rest'), 'Skip rest ends the countdown').toHaveCount(0);
  expect(await doneCount(page), 'the set survives the rest it started').toBe(1);
});

/* 4. Rapid presses. One set per intention, however fast the presses land. */
test('4. three presses in a row log one set, not three', async ({ page }) => {
  await openGym(page, { rest: 300 });
  /* Three presses dispatched in one tick, on the button the screen is showing, so
     they land before the app can re-render: that is the press a person's thumb
     makes, and it is the case a per-click test cannot reach. The button is found
     by its accessible name, so a redesign that keeps the words keeps the test. */
  const pressed = await page.evaluate(() => {
    const btn = Array.from(document.querySelectorAll('button'))
      .find((b) => /^log set$/i.test((b.textContent || '').trim())) as HTMLButtonElement | undefined;
    if (!btn) throw new Error('no Log set button on the session screen');
    btn.click();
    btn.click();
    btn.click();
    return true;
  });
  expect(pressed, 'the press found the control it is about').toBe(true);

  await expect.poll(async () => doneCount(page), { message: 'the first press logged the set' }).toBe(1);
  await settle(page);
  expect(await doneCount(page), 'the presses that landed on a pending write logged nothing more').toBe(1);
});

/* 5. The info panel opens and closes without touching the session behind it. */
test('5. opening and closing the info panel leaves the session exactly as it was', async ({ page }) => {
  await openGym(page, { rest: 300 });
  await tap(page, 'en', 'logSet');
  await expect(readout(page, 'rest')).toBeVisible();
  const restBefore = await shownClock(page, 'rest');

  await tap(page, 'en', 'howTo');
  const dialog = page.locator('[role="dialog"]');
  await expect(dialog, 'the panel is open').toBeVisible();
  await expect(dialog, 'it is the panel for this exercise').toContainText(/bench press/i);

  /* The scrim is a full-screen button that answers to the same name and sits
     behind the panel, so the last match is the sheet's own ×. If the redesign
     renames it, Escape is the way out that every sheet keeps. */
  const close = dialog.getByRole('button', { name: /^(close|×|قفل)$/i }).last();
  await close.click({ timeout: 5_000 }).catch(async () => { await page.keyboard.press('Escape'); });
  await expect(dialog, 'the panel is closed').toHaveCount(0);

  expect(await doneCount(page), 'the logged set is untouched').toBe(1);
  const restAfter = await shownClock(page, 'rest');
  expect(restAfter, 'the rest kept running while the panel was open').toBeLessThanOrEqual(restBefore);
  expect(restAfter, 'and it was not restarted').toBeGreaterThan(0);
});

/* 6. Equipment switch. What the session offers follows the equipment the person
 *    says they have, and the set already logged stays where it is. */
test('6. switching equipment off removes those exercises from the session and keeps the set', async ({ page }) => {
  await openGym(page, { rest: 0 });
  await tap(page, 'en', 'logSet');
  await expect.poll(async () => doneCount(page)).toBe(1);

  /* Positive control first: with a barbell in the list, a barbell exercise is
   * offered. Without this line, "not offered" would pass on a build whose swap
   * sheet never opens at all. */
  await tapMaybeInMenu(page, 'en', 'swap');
  const sheet = page.locator('[role="dialog"]');
  await expect(sheet, 'the swap list opens').toBeVisible();
  await expect(sheet.getByText(/incline barbell press/i).first(), 'a barbell alternative is offered while the barbell is owned').toHaveCount(1);
  await sheet.getByRole('button', { name: /^(close|×|قفل)$/i }).last().click();
  await expect(sheet).toHaveCount(0);

  /* Turn the barbell off in Settings, the way he would. */
  await action(page, 'en', 'settings').click();
  await page.getByRole('button', { name: /^barbell$/i }).first().click();
  /* The device write is debounced, so wait on the stored value rather than on the
     press returning: a read taken at the instant of the tap races the write. */
  await expect.poll(async () => (await readSnapshot(page))?.settings.equipment.includes('barbell') ?? true, {
    message: 'the barbell is off the profile',
    timeout: 10_000,
  }).toBe(false);

  await action(page, 'en', 'today').click();
  await enterSession(page, 'en');
  await tapMaybeInMenu(page, 'en', 'swap');
  await expect(page.locator('[role="dialog"]')).toBeVisible();
  await expect(page.getByText(/incline barbell press/i), 'the barbell alternative is gone once the barbell is off').toHaveCount(0);
  await expect(page.getByText(/dumbbell bench/i).first(), 'the list still renders the alternatives that remain').toHaveCount(1);
  expect(await doneCount(page), 'the set logged before the switch is still there').toBe(1);
});

/* 7. The upgrade on the same profile: a record written by the old build and a
 *    session in progress both have to be there after the new build opens. */
test('7. an old record and a session in progress survive the upgrade on the same profile', async ({ page }) => {
  const fresh = gymSnapshot({ rest: 30 });
  /* The shape the old build wrote: no `kind` on a set, no `measureSetTime` in the
     settings, and a session whose entries carry only what they used to. */
  const legacy = {
    id: 'legacy-1',
    at: Date.now() - 7 * 86_400_000,
    end: Date.now() - 7 * 86_400_000 + 2_700_000,
    name: 'Legacy session',
    entries: [
      {
        exId: 'bench-press',
        target: [8, 10],
        rest: 120,
        active: 40,
        sets: [
          { reps: 8, weight: 60, rir: 2, at: Date.now() - 7 * 86_400_000, done: true },
          { reps: 8, weight: 60, rir: 2, at: Date.now() - 7 * 86_400_000, done: true },
        ],
      },
    ],
  };
  const settings = { ...fresh.settings } as Record<string, unknown>;
  delete settings.measureSetTime;

  const oldProfile = {
    ...emptySnapshot(),
    settings,
    sessions: [legacy],
    active: fresh.active,
  } as unknown as Snapshot;

  await seed(page, oldProfile);
  await enterSession(page, 'en');

  const opened = await readSnapshot(page);
  expect(opened?.sessions.map((s) => s.id), 'the old record is still in the log').toEqual(['legacy-1']);
  expect(opened?.active?.session.id, 'the session in progress is still open').toBe('gym-fixture');
  expect(await doneCount(page), 'and it is still on the set it was on').toBe(0);

  /* The upgraded profile still writes. */
  await tap(page, 'en', 'logSet');
  await expect.poll(async () => doneCount(page), { message: 'the upgraded profile accepts a new set' }).toBe(1);
  const written = await readSnapshot(page);
  expect(written?.sessions.map((s) => s.id), 'writing did not drop the old record').toEqual(['legacy-1']);
});
