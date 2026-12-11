import { test, expect } from '@playwright/test';
import { emptySnapshot, finishedSession, seed } from './load-helpers';
import {
  chooseBodyweight,
  customValue,
  customValueAttempt,
  doneCount,
  firstDone,
  openGym,
  pick,
  readout,
  settingsOn,
  shown,
  tap,
} from './gym-helpers';

/* The numbers a set starts on: the defaults from Settings, then the last set for
 * that exercise in this session, then the previous session as a one-tap choice,
 * and the user's own choice over all of them. Also the unit switch and the warm-up
 * keeping its own numbers.
 *
 * Every number is read from the readout contract in tests/gym-helpers.ts and
 * confirmed against what landed on the device, so a screen that shows one number
 * and writes another fails here.
 */

test('the first set starts on the defaults from Settings', async ({ page }) => {
  await openGym(page, { defaultWeight: 20, defaultReps: 10 });

  expect(await shown(page, 'weight'), 'the weight default from Settings').toBe(20);
  expect(await shown(page, 'reps'), 'the reps default from Settings').toBe(10);
});

test('25 x 8 is what the next set for the same exercise starts on, and the settings stay 20 x 10', async ({ page }) => {
  await openGym(page, { defaultWeight: 20, defaultReps: 10, sets: 3 });

  await pick(page, 'en', 'weight', '25');
  await pick(page, 'en', 'reps', '8');
  await tap(page, 'en', 'logSet');
  await expect.poll(async () => (await firstDone(page))?.done ?? false).toBe(true);

  expect(await shown(page, 'weight'), 'the next set starts on the weight just logged').toBe(25);
  expect(await shown(page, 'reps'), 'and on the reps just logged').toBe(8);

  /* Editing a set is not a change to the person's defaults. */
  const settings = await settingsOn(page);
  expect(settings.defaultWeight, 'the weight default was left alone').toBe(20);
  expect(settings.defaultReps, 'the reps default was left alone').toBe(10);
});

test('last time is one tap and puts the previous session numbers in this set', async ({ page }) => {
  await openGym(page, { defaultWeight: 20, defaultReps: 10, previous: finishedSession('last-time') });

  const last = readout(page, 'last-time');
  await expect(last, 'the last time this exercise was done is offered').toBeVisible();
  await expect(last).toContainText('60');
  await expect(last).toContainText('8');

  await last.click();
  expect(await shown(page, 'weight'), 'one tap takes the weight from last time').toBe(60);
  expect(await shown(page, 'reps'), 'one tap takes the reps from last time').toBe(8);
});

test('a fractional weight can be typed and is what gets logged', async ({ page }) => {
  await openGym(page, { defaultWeight: 20, defaultReps: 10 });

  await customValue(page, 'en', 'weight', '17.5');
  expect(await shown(page, 'weight'), 'the typed weight is the set weight').toBe(17.5);

  await tap(page, 'en', 'logSet');
  await expect.poll(async () => (await firstDone(page))?.done ?? false).toBe(true);
  expect((await firstDone(page))?.weight, 'the fraction reached the device, not a rounded number').toBe(17.5);
});

test('a rep count the list does not offer can be typed', async ({ page }) => {
  await openGym(page, { defaultWeight: 20, defaultReps: 10 });

  await customValue(page, 'en', 'reps', '13');
  expect(await shown(page, 'reps'), 'the typed count is the set count').toBe(13);

  await tap(page, 'en', 'logSet');
  await expect.poll(async () => (await firstDone(page))?.done ?? false).toBe(true);
  expect((await firstDone(page))?.reps).toBe(13);
});

test('bodyweight is a choice on a bodyweight exercise and logs no external load', async ({ page }) => {
  await openGym(page, { exercise: 'push-up', defaultWeight: 0, defaultReps: 10 });

  /* The choice lives in the weight list on this screen; chooseBodyweight finds it
     there or on the screen, whichever the screen does. */
  await chooseBodyweight(page, 'en');

  await tap(page, 'en', 'logSet');
  await expect.poll(async () => (await firstDone(page))?.done ?? false).toBe(true);
  expect((await firstDone(page))?.weight, 'bodyweight carries no added load').toBe(0);
});

test('a rep count is a whole number, and a fraction is refused rather than rounded', async ({ page }) => {
  await openGym(page, { defaultWeight: 20, defaultReps: 10 });

  const attempt = await customValueAttempt(page, 'en', 'reps', '13.5');
  /* Either the field refuses the fraction or the confirm refuses it; what must not
     happen is a half rep reaching the set, silently rounded. */
  const shownReps = await shown(page, 'reps');
  expect(Number.isInteger(shownReps), `the set carries whole reps, got ${shownReps} (entry accepted: ${attempt.accepted}, field "${attempt.fieldValue}")`).toBe(true);

  await tap(page, 'en', 'logSet');
  await expect.poll(async () => (await firstDone(page))?.done ?? false).toBe(true);
  const logged = (await firstDone(page))!.reps;
  expect(Number.isInteger(logged), `a fraction reached the log as ${logged}`).toBe(true);
});

test('a fractional rep count is refused, and the set is not written with a different number', async ({ page }) => {
  /* The owner's ruling: reps are integers, and a fraction must not become a whole number
     by rounding. Typing 13.5 must leave the set's count alone; it must not arrive as 13,
     14 or 135. The field filters digits and validReps refuses, so either the confirm is
     refused or the entry cannot be completed, and in both cases the draft is untouched. */
  await openGym(page, { defaultWeight: 20, defaultReps: 10 });

  const attempt = await customValueAttempt(page, 'en', 'reps', '13.5');
  const shownReps = await shown(page, 'reps');
  expect(
    shownReps,
    `a fraction changed the set count (entry accepted: ${attempt.accepted}, field held "${attempt.fieldValue}")`,
  ).toBe(10);

  await tap(page, 'en', 'logSet');
  await expect.poll(async () => (await firstDone(page))?.done ?? false).toBe(true);
  expect((await firstDone(page))!.reps, 'the set was written with a number nobody typed').toBe(10);
});

test('a weight is shown in the unit on screen and stored in kilograms', async ({ page }) => {
  /* Settings hold kilograms and the screen shows pounds: 20 kg is 44.1 lb. The earlier
     version of this test seeded 45 and expected 45, which conflated "45 lb" with "45 in
     settings" and measured the fixture rather than the app. */
  await openGym(page, { unit: 'lb', defaultWeight: 20, defaultReps: 10 });

  const shownLb = await shown(page, 'weight');
  expect(shownLb, '20 kg on a screen in pounds').toBeGreaterThan(43.9);
  expect(shownLb, '20 kg on a screen in pounds').toBeLessThan(44.3);

  /* Picking a pound number stores the same load in kilograms. */
  await pick(page, 'en', 'weight', '45');
  expect(await shown(page, 'weight'), 'the set shows the pounds that were picked').toBe(45);

  await tap(page, 'en', 'logSet');
  await expect.poll(async () => (await firstDone(page))?.done ?? false).toBe(true);
  const kg = (await firstDone(page))!.weight;
  expect(kg, '45 lb is stored in kilograms').toBeGreaterThan(20.3);
  expect(kg, '45 lb is stored in kilograms').toBeLessThan(20.5);
});

test('a default weight picked in pounds is stored in kilograms in Settings', async ({ page }) => {
  /* The Settings card is the other place a unit can be crossed, and it has its own
     picker: 45 lb picked there must land in settings.defaultWeight as kilograms. */
  await seed(page, {
    ...emptySnapshot(),
    settings: { ...emptySnapshot().settings, onboarded: true, unit: 'lb', defaultWeight: 20, defaultReps: 10 } as any,
  } as any);

  await page.getByRole('button', { name: /^(settings|الإعدادات)$/i }).first().click();
  const field = page.getByRole('button', { name: /^default weight/i }).first();
  await expect(field, 'the workout defaults are on the Settings screen').toBeVisible();
  await field.click();

  const sheet = page.locator('.ld-sheet').last();
  const option = sheet.getByRole('button', { name: /^\s*45\s*lb?\s*$/i }).first();
  await expect(option, 'the pounds list offers 45').toBeVisible();
  await option.click();

  await expect.poll(async () => (await settingsOn(page)).defaultWeight as number).toBeGreaterThan(20.3);
  const kg = (await settingsOn(page)).defaultWeight as number;
  expect(kg, '45 lb in Settings is stored as kilograms, not as 45').toBeLessThan(20.5);
});

test('a warm-up set keeps its own numbers and the working sets keep the defaults', async ({ page }) => {
  await openGym(page, { warmupFirst: true, defaultWeight: 20, defaultReps: 10 });

  await pick(page, 'en', 'weight', '10');
  await tap(page, 'en', 'logSet');
  await expect.poll(async () => (await firstDone(page))?.done ?? false).toBe(true);

  expect(await shown(page, 'weight'), 'the working set starts on the default, not on the warm-up').toBe(20);
  expect(await shown(page, 'reps'), 'the working set starts on the default reps').toBe(10);
  expect(await doneCount(page), 'one set was logged').toBe(1);
});
