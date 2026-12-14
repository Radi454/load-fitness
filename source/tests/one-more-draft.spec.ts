import { test, expect, type Page } from '@playwright/test';
import { appReady, emptySnapshot, readSnapshot, seed } from './load-helpers';
import type { Snapshot } from './load-helpers';

/* Ibrahim's item 3, on the build he will open: Home and Gym at 20, 30, 45 and 60
 * minutes (14 December 2026).
 *
 *   «Home + Beginner + 20 دقيقة بيطلع 41، Shorten بيقف عند 28 بسبب حد تمرينين في
 *    trimToMinutes، وToday بيرجع 41. وحّد المسودة بين Plans وToday وQuick start
 *    وبعد reload. احترم الوقت أو وضّح أقل مدة ممكنة قبل البدء من غير إلغاء الراحة
 *    والإحماء. اختبر Home/Gym × 20/30/45/60.»
 *
 * What each case proves, in his words:
 *   - the same draft on اليوم and in both خططي cards: same minutes, same exercises,
 *     which is «وحّد المسودة»;
 *   - the session «بداية سريعة» writes is that draft, exercise for exercise, and so
 *     is the one «ابدأ التمرين» writes on اليوم;
 *   - the same draft again on a fresh load, with nothing written to make it so;
 *   - the time met, or «أقل مدة ممكنة» on screen before the start, carrying the same
 *     number the card shows.
 *
 * The numbers are read through the [data-draft-*] contract the screens carry, so a
 * redesign can move every pixel without silently deleting a test, and the profile's
 * language does not change what a test reads.
 */

const GYM = ['barbell', 'dumbbell', 'bench', 'machine', 'cable', 'pullup-bar', 'kettlebell', 'band', 'bodyweight'];
const HOME = ['dumbbell', 'bench', 'pullup-bar', 'band', 'kettlebell', 'bodyweight'];

type Case = { label: string; equipment: string[]; place: 'gym' | 'home'; minutes: number; planId: string | null };

const CASES: Case[] = [
    { label: 'Home · 20 minutes', equipment: HOME, place: 'home', minutes: 20, planId: null },
    { label: 'Home · 30 minutes', equipment: HOME, place: 'home', minutes: 30, planId: null },
    { label: 'Home · 45 minutes', equipment: HOME, place: 'home', minutes: 45, planId: null },
    { label: 'Home · 60 minutes', equipment: HOME, place: 'home', minutes: 60, planId: null },
    { label: 'Gym · 20 minutes', equipment: GYM, place: 'gym', minutes: 20, planId: null },
    { label: 'Gym · 30 minutes', equipment: GYM, place: 'gym', minutes: 30, planId: null },
    { label: 'Gym · 45 minutes', equipment: GYM, place: 'gym', minutes: 45, planId: null },
    { label: 'Gym · 60 minutes', equipment: GYM, place: 'gym', minutes: 60, planId: null },
];

function profile(c: Case): Snapshot {
    return emptySnapshot({
        settings: {
            ...emptySnapshot().settings,
            lang: 'ar',
            place: c.place,
            equipment: c.equipment,
            level: 'beginner',
            timeMin: c.minutes,
            onboarded: true,
            planId: c.planId,
            planDay: 0,
        },
    });
}

type Shown = { minutes: number; fits: boolean; exercises: number; ex: string[] };

/** The draft as a screen draws it. */
async function shown(locator: ReturnType<Page['locator']>): Promise<Shown> {
    const minutes = await locator.getAttribute('data-draft-minutes');
    expect(minutes, 'the draft contract is on the element').not.toBeNull();
    return {
        minutes: Number(minutes),
        fits: (await locator.getAttribute('data-draft-fits')) === '1',
        exercises: Number(await locator.getAttribute('data-draft-exercises')),
        ex: (await locator.getAttribute('data-draft-ex') || '').split(',').filter(Boolean),
    };
}

/** اليوم's card. */
const todayCard = (page: Page) => page.locator('.gb-session-m [data-draft-minutes]').first();
/** خططي's next-session card. */
const plansCard = (page: Page) => page.locator('.gb-session-m [data-draft-minutes]').first();
/** خططي's edit card. */
const plansNote = (page: Page) => page.locator('.ld-note-fine[data-draft-minutes]').first();

async function openToday(page: Page): Promise<Shown> {
    await page.goto('./#today');
    await appReady(page);
    await expect(todayCard(page)).toBeVisible();
    return shown(todayCard(page));
}

async function openPlans(page: Page): Promise<{ card: Shown; note: Shown }> {
    await page.getByRole('button', { name: 'خططي' }).click();
    await expect(plansNote(page)).toBeVisible();
    return { card: await shown(plansCard(page)), note: await shown(plansNote(page)) };
}

/** What the device wrote when a session started: which exercises, how many sets
 *  each, its rest and its rep target. Two doors agree when these are equal. */
async function writtenSession(page: Page) {
    await page.waitForURL(/#session/);
    await expect.poll(async () => (await readSnapshot(page))?.active ?? null).toBeTruthy();
    const active = (await readSnapshot(page))!.active!;
    return {
        entries: active.session.entries.map((e) => ({ exId: e.exId, sets: e.sets.length, rest: e.rest, target: e.target })),
        planId: active.session.planId ?? null,
        planDay: active.session.planDay ?? null,
    };
}

for (const c of CASES) {
    test(`${c.label}: one draft on Today and Plans, and the same session from either door`, async ({ page }) => {
        await seed(page, profile(c));

        /* اليوم */
        const today = await openToday(page);
        expect(today.exercises, 'a session has something to do').toBeGreaterThanOrEqual(2);
        expect(today.ex.length, 'the contract lists the exercises the card counts').toBe(today.exercises);

        /* «احترم الوقت أو وضّح أقل مدة ممكنة قبل البدء» */
        if (today.fits) {
            expect(today.minutes, 'a session that says it fits does fit the time picked').toBeLessThanOrEqual(c.minutes);
            await expect(page.locator('[data-draft-short="1"]'), 'no minimum note is needed').toHaveCount(0);
        } else {
            expect(today.minutes, 'a session that does not fit is over the time picked').toBeGreaterThan(c.minutes);
            const note = page.locator('[data-draft-short="1"]').first();
            await expect(note, 'the shortest possible time is on screen before the start').toBeVisible();
            await expect(note, 'and it is the number the card shows').toContainText(String(today.minutes));
        }

        /* خططي: the same draft, on the next-session card and in the edit card */
        const plans = await openPlans(page);
        expect(plans.card, 'the next-session card shows the same draft').toEqual(today);
        expect(plans.note, 'the edit card shows the same draft').toEqual(today);

        /* Door one: «بداية سريعة» in خططي. */
        await page.getByRole('button', { name: 'بداية سريعة' }).first().click();
        const fromPlans = await writtenSession(page);
        expect(fromPlans.entries.map((e) => e.exId), 'the session is the draft the card drew').toEqual(today.ex);
        expect(fromPlans.planId, 'a composed session is not a plan day').toBeNull();

        /* A fresh load: the same draft, and nothing written to make it so. */
        await seed(page, profile(c));
        const reloaded = await openToday(page);
        expect(reloaded, 'the same draft after a reload').toEqual(today);
        expect((await readSnapshot(page))?.planDraft ?? null, 'a draft nobody changed is not written to the device').toBeNull();

        /* Door two: «ابدأ التمرين» on اليوم. */
        await page.getByRole('button', { name: 'ابدأ التمرين' }).first().click();
        const fromToday = await writtenSession(page);
        expect(fromToday.entries, 'both doors start the same session, exercise for exercise').toEqual(fromPlans.entries);
    });
}

test('Home · 20 minutes with a plan: the plan day is the draft, and it says 22 is the shortest', async ({ page }) => {
    await seed(page, profile({ ...CASES[0], planId: 'full-body-3' }));

    const today = await openToday(page);
    expect(today.minutes, 'the plan day fitted to 20 minutes').toBe(22);
    expect(today.fits).toBe(false);
    await expect(page.locator('[data-draft-short="1"]').first()).toContainText('22');

    const plans = await openPlans(page);
    expect(plans.card, 'خططي shows the plan day, not a second session').toEqual(today);
    expect(plans.note).toEqual(today);

    /* The plan day is what starts, and it carries the plan, so finishing it moves
       the plan on. */
    await page.getByRole('button', { name: 'ابدأ الحصة التالية' }).first().click();
    const started = await writtenSession(page);
    expect(started.planId).toBe('full-body-3');
    expect(started.planDay).toBe(0);
    expect(started.entries.map((e) => e.exId)).toEqual(['goblet-squat', 'incline-dumbbell-press']);
});

test('a draft composed in خططي is the draft on اليوم and after a reload', async ({ page }) => {
    await seed(page, profile(CASES[2]));
    const before = await openToday(page);

    await openPlans(page);
    /* «الصدر» is on by default; pressing it composes the draft from the back only. */
    await page.getByRole('button', { name: 'الصدر' }).first().click();
    await expect.poll(async () => (await readSnapshot(page))?.planDraft?.focus ?? null).toEqual(['back']);
    const composed = await shown(plansNote(page));
    expect(composed.ex, 'a different set of muscles is a different session').not.toEqual(before.ex);

    const onToday = await openToday(page);
    expect(onToday, 'اليوم shows the session خططي composed').toEqual(composed);

    await page.reload();
    await appReady(page);
    expect(await shown(todayCard(page)), 'and it is still that draft after a reload').toEqual(composed);
    expect((await readSnapshot(page))?.planDraft?.focus, 'the composed draft is what the device kept').toEqual(['back']);
});
