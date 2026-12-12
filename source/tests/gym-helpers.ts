import { expect, type Page } from '@playwright/test';
import { appReady, emptySnapshot, finishedSession, readSnapshot, seed } from './load-helpers';
import type { Active, Session, Snapshot } from './load-helpers';

/* One place where the gym-mode suite names a control, so the suite does not
 * hard-code a label in twenty tests.
 *
 * THE CONTRACT (agreed with the screen, not with the tests): the running session
 * exposes these readouts as elements carrying a data-gym attribute, so a test can
 * read a number without depending on class names or on how the number is laid out.
 *
 *   [data-gym="weight"]            the weight this set is set to, Latin digits
 *   [data-gym="reps"]              the reps this set is set to
 *   [data-gym="set"]               "set 2 of 4" for the current exercise
 *   [data-gym="last-time"]         the one-tap last-time choice, a button
 *   [data-gym="timer"]             the running clock, whichever phase is running
 *   [data-gym="rest-timer"]        the rest countdown while resting (see HOOK below)
 *   [data-gym="custom-input"]      the field inside the custom weight/reps sheet
 *   [data-gym="summary-session"]   total session time in the summary
 *   [data-gym="summary-set-time"]  summed measured set time in the summary
 *   [data-gym="summary-rest"]      computed rest time in the summary
 *
 * Everything else is found by its accessible name, in both languages, using the
 * words the request itself used. A missing readout fails with a message naming the
 * attribute, so a screen that has not adopted the contract says so instead of
 * passing quietly.
 */

export type Lang = 'ar' | 'en';

const L = {
  startSet: { en: /^start set$/i, ar: /^ابدأ المجموعة$/ },
  /* Measured mode: the first set reads Start set, and every ready set after it reads
     Start the next set, because there the press starts a clock rather than recording
     a set. The fast path keeps Log set for every set. */
  nextSet: { en: /^start the next set$/i, ar: /^ابدأ المجموعة التالية$/ },
  finishSet: { en: /^(finish set|end set|stop set)$/i, ar: /^(خلصت المجموعة|أنهيت المجموعة)$/ },
  logSet: { en: /^log set$/i, ar: /^(سجّل المجموعة|سجل المجموعة)$/ },
  confirmSet: { en: /^(confirm|confirm set|save set|keep set)$/i, ar: /^(تأكيد|أكّد|احفظ المجموعة)$/ },
  add30: { en: /^\+?\s*30\s*(s|sec|secs|seconds)?$/i, ar: /^\+\s*30/ },
  skipRest: { en: /^skip( rest)?$/i, ar: /^(تخطَّ|تخطي|تخطى)/ },
  /* Two presses, by the owner's decision: the screen's Finish session opens the
     summary, and the summary sheet's own Finish session closes the session. */
  finishSession: { en: /^(finish session|finish workout)$/i, ar: /^إنهاء الحصة$/ },
  resume: { en: /^continue your workout$/i, ar: /^كمّل تمرينك$/ },
  quickStart: { en: /^quick start$/i, ar: /^بداية سريعة$/ },
  /* Today's hero starts the session directly: no overview in between on this branch.
     The pre-session overview is a separate redesign deliverable.
     The design branch renamed this control: it read "Start next session" up to
     502332a and reads "Start workout" (startNow) from the design head on. The old
     name is deliberately NOT kept as a fallback: a pattern that matches either name
     would pass on a screen that still shows the old one and hide the next rename.
     The Today control names live here, in one place, because seven of them moved at
     once and finding that out one red at a time cost an hour. */
  startPlan: { en: /^start workout$/i, ar: /^ابدأ التمرين$/ },
  /* Today's week preview is NOT a Today control any more: it was a link to the Plans
     tab, and it still exists with the same name on the plan card, on #plans. A spec
     that drives it has to be on that route first. */
  weekPreview: { en: /^week preview$/i, ar: /^معاينة الأسبوع$/ },
  /* Today's own preview control, which only exists inside the active-session hero
     and opens the next session sheet, not the week sheet. */
  previewNext: { en: /^preview the next session$/i, ar: /^شوف الحصة الجاية$/ },
  /* Inside the running session: the control that opens the summary sheet. It is not
     the plan card's control, and it is not the last set's Finish session. */
  /* The running screen no longer carries a 'Session summary' control: the
     reference gives the set screen one primary action and puts swap, skip and
     finish behind ⋯. The summary is the same sheet, reached one step further in,
     and `tap(..., 'openSummary')` walks that path so every call site keeps
     reading as "open the summary". */
  openSummary: { en: /^finish session$/i, ar: /^إنهاء الحصة$/ },
  lastTime: { en: /^last time/i, ar: /^آخر مرة/ },
  customWeight: { en: /^custom weight$/i, ar: /^وزن مخصص$/ },
  customReps: { en: /^custom reps$/i, ar: /^عدد مخصص$/ },
  bodyweight: { en: /^body ?weight$/i, ar: /^وزن الجسم$/ },
  weight: { en: /^weight\b/i, ar: /^الوزن/ },
  reps: { en: /^reps\b/i, ar: /^(تكرارات|العدّات|عدّات)/ },
  customOk: { en: /^(ok|set|done|save|apply)$/i, ar: /^(تم|موافق|حفظ|تطبيق)$/ },
  today: { en: /^today$/i, ar: /^اليوم$/ },
  settings: { en: /^settings$/i, ar: /^الإعدادات$/ },
  workoutSection: { en: /^workout$/i, ar: /^التمرين$/ },
  defaultWeight: { en: /default weight/i, ar: /الوزن الافتراضي/ },
  defaultReps: { en: /default reps/i, ar: /العدّات الافتراضية/ },
  measureSetTime: { en: /measure set time/i, ar: /قياس وقت المجموعة/ },
  /* The three controls the acceptance list names by their own words. They are here
     for the same reason as the rest: one place to change when a screen renames one. */
  howTo: { en: /^how to do it$/i, ar: /^طريقة الأداء$/ },
  undo: { en: /^undo last set$/i, ar: /^رجّع آخر مجموعة$/ },
  swap: { en: /^swap exercise$/i, ar: /^بدّل التمرين$/ },
} as const;

export type LabelKey = keyof typeof L;

export function action(page: Page, lang: Lang, key: LabelKey) {
  return page.getByRole('button', { name: L[key][lang] }).first();
}

/** A control inside the open sheet, for the names that exist on both the screen and the sheet. */
export function sheetAction(page: Page, lang: Lang, key: LabelKey) {
  return page.locator('.ld-sheet').getByRole('button', { name: L[key][lang] }).first();
}

/** The swap sheet. Swap lives in the ⋯ menu now, beside skip and finish, so a spec
 *  that used to press a 'Swap exercise' button on the screen walks the menu. */
export async function openSwap(page: Page, lang: Lang = 'en'): Promise<void> {
  await page.getByRole('button', { name: lang === 'ar' ? /^المزيد$/ : /^more$/i }).first().click();
  const row = page.locator('.ld-sheet').last().getByRole('button', { name: lang === 'ar' ? /^بدّل التمرين$/ : /^swap exercise$/i }).first();
  await expect(row, 'the ⋯ menu offers Swap exercise').toBeVisible();
  await row.click();
  await expect(page.locator('.ld-exlist'), 'the swap list is open').toBeVisible();
}

/** The skip control. It lives in the ⋯ menu now, beside swap and finish. */
export async function openSkip(page: Page, lang: Lang = 'en'): Promise<void> {
  await page.getByRole('button', { name: lang === 'ar' ? /^المزيد$/ : /^more$/i }).first().click();
  const row = page.locator('.ld-sheet').last().getByRole('button', { name: lang === 'ar' ? /^تخطّي التمرين$/ : /^skip exercise$/i }).first();
  await expect(row, 'the ⋯ menu offers Skip exercise').toBeVisible();
  await row.click();
}

export async function tapSheet(page: Page, lang: Lang, key: LabelKey): Promise<void> {
  const control = sheetAction(page, lang, key);
  await expect(control, `${key} is in the open sheet`).toBeVisible();
  await control.click();
}

export async function tap(page: Page, lang: Lang, key: LabelKey): Promise<void> {
  if (key === 'openSummary') {
    await page.getByRole('button', { name: lang === 'ar' ? /^المزيد$/ : /^more$/i }).first().click();
    const row = page.locator('.ld-sheet').last().getByRole('button', { name: L.openSummary[lang] }).first();
    await expect(row, 'the ⋯ menu offers Finish session, which opens the summary').toBeVisible();
    await row.click();
    return;
  }
  const control = action(page, lang, key);
  await expect(control, `${key} is on screen`).toBeVisible();
  await expect(control, `${key} is enabled`).toBeEnabled();
  await control.click();
}

/* ---------------- numbers on screen ---------------- */

export type Readout = 'weight' | 'reps' | 'set' | 'last-time' | 'timer' | 'rest' | 'summary-session' | 'summary-set-time' | 'summary-rest';

/* The spec-facing name and the attribute value are not always the same string, and
   that is deliberate, so do not "fix" it by renaming the call sites.
   'rest' means the countdown. The countdown's element carries data-gym="rest-timer"
   because the primary and the countdown used to share the value 'rest': the primary
   carries the phase, so during a rest it reads 'rest' on the bar. A spec asking for
   the rest countdown must land on the countdown, not on the bar, or an assertion
   that "the rest is counting down" only proves that the bar is visible. One place
   to change when a hook moves again, and the call sites stay as they read. */
const HOOK: Partial<Record<Readout, string>> = { rest: 'rest-timer' };

export function readout(page: Page, what: Readout) {
  return page.locator(`[data-gym="${HOOK[what] ?? what}"]`).first();
}

/** The first number in a readout. Fails loudly when the readout is not there. */
export async function shown(page: Page, what: Readout): Promise<number> {
  const loc = readout(page, what);
  if (!(await loc.count())) {
    throw new Error(`the screen has no [data-gym="${what}"] readout: the contract in tests/gym-helpers.ts names it`);
  }
  const text = await loc.innerText();
  const found = text.match(/\d+(?:\.\d+)?/g);
  if (!found) throw new Error(`no Latin number in the ${what} readout: "${text}"`);
  return Number(found[0]);
}

/**
 * Opens the list behind the weight or reps control. The custom entry and, on an
 * exercise that takes one, the bodyweight choice live inside that list, so every
 * choice starts here.
 */
export async function openList(page: Page, lang: Lang, which: 'weight' | 'reps') {
  await action(page, lang, which).click();
  const sheet = page.locator('.ld-sheet').last();
  await expect(sheet, `the ${which} list is open`).toBeVisible();
  return sheet;
}

/**
 * A clock readout as a number of seconds. fmtClock renders m:ss, so "0:01" is one
 * second and its first number is zero: reading a clock with the plain number reader
 * reports every clock under a minute as zero, which is a bug in the reader and not in
 * the screen.
 */
export async function shownClock(page: Page, what: Readout): Promise<number> {
  const loc = readout(page, what);
  if (!(await loc.count())) {
    throw new Error(`the screen has no [data-gym="${what}"] readout: the contract in tests/gym-helpers.ts names it`);
  }
  const text = (await loc.innerText()).trim();
  const clock = text.match(/^(\d+):(\d{1,2})$/);
  if (clock) return Number(clock[1]) * 60 + Number(clock[2]);
  const plain = text.match(/\d+(?:\.\d+)?/);
  if (!plain) throw new Error(`no number in the ${what} readout: "${text}"`);
  return Number(plain[0]);
}

/** Picks a number from the list the weight or reps control opens. */
export async function pick(page: Page, lang: Lang, which: 'weight' | 'reps', value: string): Promise<void> {
  const sheet = await openList(page, lang, which);
  const escaped = value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const exact = new RegExp(`^\\s*${escaped}\\s*(kg|lb|كجم|رطل)?\\s*$`, 'i');
  const option = sheet
    .getByRole('option', { name: exact })
    .or(sheet.getByRole('button', { name: exact }))
    .or(page.getByRole('option', { name: exact }))
    .first();
  await expect(option, `${which} ${value} is offered in the list`).toBeVisible();
  await option.click();
}

/**
 * Closes whatever sheet is open, without choosing anything. The header × is the control
 * that closes it: the scrim sits under the sheet, so a forced click on the scrim lands on
 * the sheet and leaves it open, which is a stall and not a close.
 */
export async function closeSheet(page: Page): Promise<void> {
  const sheet = page.locator('.ld-sheet').last();
  if (!(await sheet.isVisible().catch(() => false))) return;
  const header = sheet.getByRole('button', { name: /^close$/i }).first();
  if (await header.isVisible().catch(() => false)) {
    await header.click();
  } else {
    await page.keyboard.press('Escape');
  }
  await expect(sheet, 'the sheet is closed').toHaveCount(0);
}

/** The custom entry inside the open list, which is a button the lane added for it. */
function customEntry(page: Page, lang: Lang, which: 'weight' | 'reps') {
  const sheet = page.locator('.ld-sheet').last();
  return sheet.getByRole('button', { name: L[which === 'weight' ? 'customWeight' : 'customReps'][lang] }).first();
}

function customField(page: Page) {
  return page
    .locator('[data-gym="custom-input"]')
    .or(page.locator('.ld-sheet input[type="number"], dialog input[type="number"]'))
    .first();
}

/**
 * Types a value the list does not offer: 17.5 kg, or a rep count of 13. The custom
 * entry is inside the weight or reps list, so this opens the list first and then the
 * entry, which is one more press than choosing a number that is already offered.
 */
export async function customValue(page: Page, lang: Lang, which: 'weight' | 'reps', value: string): Promise<void> {
  await openList(page, lang, which);
  const entry = customEntry(page, lang, which);
  await expect(entry, 'the list offers a custom entry').toBeVisible();
  await entry.click();
  const field = customField(page);
  await expect(field, 'the custom field is open').toBeVisible();
  await field.fill(value);
  await tap(page, lang, 'customOk');
}

/**
 * The same path, but it does not require the entry to be accepted: it fills the
 * field, presses confirm only if confirm is enabled, and reports what happened. Used
 * where the point of the test is that the value is refused.
 */
export async function customValueAttempt(
  page: Page,
  lang: Lang,
  which: 'weight' | 'reps',
  value: string,
): Promise<{ accepted: boolean; fieldValue: string; invalid: boolean; confirmDisabled: boolean }> {
  await openList(page, lang, which);
  const entry = customEntry(page, lang, which);
  await expect(entry, 'the list offers a custom entry').toBeVisible();
  await entry.click();
  const field = customField(page);
  await expect(field, 'the custom field is open').toBeVisible();
  await field.fill(value);
  const fieldValue = await field.inputValue();
  const invalid = (await field.getAttribute('aria-invalid')) === 'true';
  const ok = action(page, lang, 'customOk');
  const confirmDisabled = !(await ok.isEnabled().catch(() => false));
  if (!confirmDisabled) await ok.click();
  else await closeSheet(page);
  return { accepted: !confirmDisabled, fieldValue, invalid, confirmDisabled };
}

/** Bodyweight, when the exercise takes it: on the screen, or inside the weight list. */
export async function chooseBodyweight(page: Page, lang: Lang): Promise<void> {
  const onScreen = action(page, lang, 'bodyweight');
  if (await onScreen.count() && (await onScreen.isVisible().catch(() => false))) {
    await onScreen.click();
    return;
  }
  const sheet = await openList(page, lang, 'weight');
  const option = sheet.getByRole('button', { name: L.bodyweight[lang] }).first();
  await expect(option, 'the weight list offers bodyweight').toBeVisible();
  await option.click();
}

/* ---------------- the fixture ---------------- */

export type GymOptions = {
  lang?: Lang;
  unit?: 'kg' | 'lb';
  defaultWeight?: number;
  defaultReps?: number;
  measureSetTime?: boolean;
  sets?: number;
  rest?: number;
  exercise?: string;
  warmupFirst?: boolean;
  secondExercise?: boolean;
  previous?: Session | null;
};

const workSet = (reps: number, weight: number) => ({ reps, weight, rir: 2, at: 0, done: false, kind: 'work' as const });

/** A session in progress on the exercise the test names, with the settings the test names. */
export function gymActive(o: GymOptions = {}): Active {
  const sets = o.sets ?? 4;
  const exercise = o.exercise ?? 'bench-press';
  const rest = o.rest ?? 30;
  const entries = [
    {
      exId: exercise,
      target: [8, 12] as [number, number],
      rest,
      active: 40,
      sets: Array.from({ length: sets }, (_, i) =>
        i === 0 && o.warmupFirst ? { ...workSet(10, 0), kind: 'warmup' as const } : workSet(o.defaultReps ?? 10, 0),
      ),
    },
  ];
  if (o.secondExercise) {
    entries.push({ exId: 'barbell-row', target: [8, 12] as [number, number], rest, active: 40, sets: [workSet(10, 0), workSet(10, 0)] });
  }
  const session: Session = { id: 'gym-fixture', at: Date.now() - 300_000, name: 'Gym fixture', entries };
  return { session, ex: 0, set: 0, phase: 'ready', endsAt: null, pausedLeft: null, startedAt: Date.now() - 300_000 };
}

export function gymSnapshot(o: GymOptions = {}): Snapshot {
  const base = emptySnapshot();
  const settings = {
    ...base.settings,
    lang: o.lang ?? 'en',
    unit: o.unit ?? 'kg',
    onboarded: true,
    defaultWeight: o.defaultWeight ?? 20,
    defaultReps: o.defaultReps ?? 10,
    measureSetTime: o.measureSetTime ?? false,
  } as typeof base.settings;
  return {
    ...base,
    settings,
    sessions: o.previous ? [o.previous] : [],
    active: gymActive(o),
  } as Snapshot;
}

/** Seeds the fixture, reopens onto it and lands on the running session. */
export async function openGym(page: Page, o: GymOptions = {}): Promise<void> {
  await seed(page, gymSnapshot(o));
  await enterSession(page, o.lang ?? 'en');
}

/** From wherever the app is, gets back onto the running session. */
export async function enterSession(page: Page, lang: Lang = 'en'): Promise<void> {
  const session = page.locator('[data-gym="set"]').first();
  /* This shell lands straight on the running session: a reload mid-session reopens
     the session screen itself, with no tab bar in the DOM and no "Continue your
     workout" control to press. Requiring that control made a correct reopen look
     like a failure. So the landing the app gives is accepted, and the way in is only
     looked for when the session screen is not already up. */
  if (await session.isVisible().catch(() => false)) return;
  const resume = action(page, lang, 'resume');
  if (!(await resume.isVisible().catch(() => false))) {
    await action(page, lang, 'today').click().catch(() => undefined);
  }
  await expect(resume, 'the running session is offered').toBeVisible();
  await resume.click();
  await expect(session, 'the session screen is open').toBeVisible();
}

/* ---------------- what is actually on the device ---------------- */

export async function activeOn(page: Page): Promise<Active | null> {
  return (await readSnapshot(page))?.active ?? null;
}

export async function setsOn(page: Page): Promise<{ reps: number; weight: number; kind: string; done: boolean; at: number }[]> {
  const active = await activeOn(page);
  return active ? active.session.entries.flatMap((e) => e.sets) : [];
}

export async function doneCount(page: Page): Promise<number> {
  return (await setsOn(page)).filter((s) => s.done).length;
}

export async function firstDone(page: Page) {
  return (await setsOn(page)).find((s) => s.done) ?? null;
}

export async function settingsOn(page: Page): Promise<Record<string, unknown>> {
  return ((await readSnapshot(page))?.settings ?? {}) as unknown as Record<string, unknown>;
}

export { appReady, finishedSession, readSnapshot, seed };
