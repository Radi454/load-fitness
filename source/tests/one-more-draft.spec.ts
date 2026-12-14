import { test, expect, type Page } from '@playwright/test';
import { appReady, emptySnapshot, readSnapshot, seed, settle, writeSnapshot } from './load-helpers';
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
 *   - the same number on اليوم and خططي and in the edit card, which is «وحّد المسودة»;
 *   - the same session from two different doors, compared by the exercises and sets
 *     that were actually written to the device, not by the label;
 *   - the same number again after a reload, without the app having to write anything;
 *   - the time met, or «أقل مدة ممكنة» on screen before the start, with the same
 *     number the card shows.
 *
 * The numbers are read through the [data-draft-*] contract the screens carry, so a
 * redesign can move every pixel without silently deleting a test, and the language
 * the profile is in does not change what a test reads.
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

/** The draft's number as اليوم draws it. */
const todayDraft = (page: Page) => page.locator('.gb-session-m [data-draft-minutes]').first();
/** The same number on the next-session card in خططي. */
const plansCard = (page: Page) => page.locator('.gb-session-m [data-draft-minutes]').first();
/** The same number in خططي's edit card. */
const plansNote = (page: Page) => page.locator('.ld-note-fine[data-draft-minutes]').first();

async function readNumber(locator: ReturnType<Page['locator']>): Promise<number> {
    const raw = await locator.getAttribute('data-draft-minutes');
    expect(raw, 'the draft contract is on the element').not.toBeNull();
    return Number(raw);
}

async function openToday(page: Page): Promise<void> {
    await page.goto('./#today');
    await appReady(page);
    await expect(todayDraft(page)).toBeVisible();
}

async function openPlans(page: Page): Promise<void> {
    await page.getByRole('button', { name: 'خططي' }).click();
    await expect(plansNote(page)).toBeVisible();
}

/** What the device actually wrote when a session started: the exercises and the
 *  sets each one carries. Two doors agree when these are equal. */
function writtenSession(snap: Snapshot | null) {
    const active = snap?.active;
    expect(active, 'a session was started and written').toBeTruthy();
    return active!.session.entries.map((e) => ({ exId: e.exId, sets: e.sets.length, rest: e.rest, target: e.target }));
}

/** Closes the open session the way a reload would find it, then opens اليوم again. */
async function clearSession(page: Page): Promise<void> {
    const snap = await readSnapshot(page);
    expect(snap).not.toBeNull();
    await writeSnapshot(page, { ...snap!, active: null, updatedAt: Date.now() });
    await openToday(page);
}

for (const c of CASES) {
    test(`${c.label}: one draft on Today and Plans, the same session from either door, and the same after a reload`, async ({ page }) => {
        await seed(page, profile(c));

        /* اليوم */
        const today = await readNumber(todayDraft(page));
        const fits = await page.locator('.gb-session-m [data-draft-fits]').first().getAttribute('data-draft-fits');
        const exercises = Number(await page.locator('.gb-session-m [data-draft-exercises]').first().getAttribute('data-draft-exercises'));
        expect(exercises).toBeGreaterThanOrEqual(2);

        /* «احترم الوقت أو وضّح أقل مدة ممكنة قبل البدء» */
        if (fits === '1') {
            expect(today, 'a session that says it fits does fit the time picked').toBeLessThanOrEqual(c.minutes);
            await expect(page.locator('[data-draft-short="1"]'), 'no minimum note is needed').toHaveCount(0);
        } else {
            expect(today, 'a session that does not fit is over the time picked').toBeGreaterThan(c.minutes);
            const note = page.locator('[data-draft-short="1"]').first();
            await expect(note, 'the shortest possible time is on screen before the start').toBeVisible();
            await expect(note, 'and it is the number the card shows').toContainText(String(today));
        }

        /* خططي: the same draft, twice (the next-session card and the edit card) */
        await openPlans(page);
        expect(await readNumber(plansCard(page)), 'the next-session card shows the same draft').toBe(today);
        expect(await readNumber(plansNote(page)), 'the edit card shows the same draft').toBe(today);

        /* Door one: «بداية سريعة» in خططي. */
        await page.getByRole('button', { name: 'بداية سريعة' }).first().click();
        await page.waitForURL(/#session/);
        await expect.poll(async () => (await readSnapshot(page))?.active ?? null).toBeTruthy();
        await settle(page);
        const fromPlans = writtenSession(await readSnapshot(page));
        expect(fromPlans.length, 'the session is the draft the card counted').toBe(exercises);

        /* The same draft after a reload, and nothing written to make it so. */
        await clearSession(page);
        expect(await readNumber(todayDraft(page)), 'the same number after a reload').toBe(today);
        expect((await readSnapshot(page))?.planDraft ?? null, 'a draft nobody changed is not written to the device').toBeNull();

        /* Door two: «ابدأ التمرين» on اليوم. */
        await page.getByRole('button', { name: 'ابدأ التمرين' }).first().click();
        await page.waitForURL(/#session/);
        await expect.poll(async () => (await readSnapshot(page))?.active ?? null).toBeTruthy();
        await settle(page);
        const fromToday = writtenSession(await readSnapshot(page));

        expect(fromToday, 'both doors start the same session, exercise for exercise').toEqual(fromPlans);
    });
}

test('Home · 20 minutes with a plan: the plan day is the draft, and it says 22 is the shortest', async ({ page }) => {
    await seed(page, profile({ ...CASES[0], planId: 'full-body-3' }));

    const today = await readNumber(todayDraft(page));
    expect(today, 'the plan day fitted to 20 minutes').toBe(22);
    await expect(page.locator('.gb-session-m [data-draft-fits]').first()).toHaveAttribute('data-draft-fits', '0');
    await expect(page.locator('[data-draft-short="1"]').first()).toContainText('22');

    await openPlans(page);
    expect(await readNumber(plansCard(page)), 'خططي shows the plan day, not a second session').toBe(22);
    expect(await readNumber(plansNote(page))).toBe(22);

    /* The plan day is what starts, and finishing it is what moves the plan on. */
    await page.getByRole('button', { name: 'ابدأ الحصة التالية' }).first().click();
    await page.waitForURL(/#session/);
    await expect.poll(async () => (await readSnapshot(page))?.active ?? null).toBeTruthy();
    await settle(page);
    const active = (await readSnapshot(page))!.active!;
    expect(active.session.planId).toBe('full-body-3');
    expect(active.session.planDay).toBe(0);
    expect(active.session.entries.map((e) => e.exId)).toEqual(['goblet-squat', 'incline-dumbbell-press']);
});

test('a draft composed in خططي is the draft on اليوم and after a reload', async ({ page }) => {
    await seed(page, profile(CASES[2]));
    const before = await readNumber(todayDraft(page));

    await openPlans(page);
    /* «الصدر» is on by default; pressing it composes the draft from the back only. */
    await page.getByRole('button', { name: 'الصدر' }).first().click();
    await expect.poll(async () => (await readSnapshot(page))?.planDraft?.focus ?? null).toEqual(['back']);
    await settle(page);
    const composed = await readNumber(plansNote(page));

    await openToday(page);
    expect(await readNumber(todayDraft(page)), 'اليوم shows the session خططي composed').toBe(composed);
    expect(composed, 'a different set of muscles is a different session').not.toBe(before);

    await page.reload();
    await appReady(page);
    expect(await readNumber(todayDraft(page)), 'and it is still that draft after a reload').toBe(composed);
    expect((await readSnapshot(page))?.planDraft?.focus, 'the composed draft is what the device kept').toEqual(['back']);
});
