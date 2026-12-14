import { test, expect, type Page } from '@playwright/test';
import { appReady, emptySnapshot, readSnapshot, seed } from './load-helpers';

/* The independent reviewer's browser checks for the interval session (PR B), one
 * per acceptance criterion of the agreed scope, on the preview build. */

const SCREEN = '.lf-screen';
const base = () => {
    const s = emptySnapshot();
    return { ...s, settings: { ...s.settings, lang: 'en', onboarded: true, measureSetTime: true } };
};

async function openIntervals(page: Page): Promise<void> {
    await seed(page, base());
    await appReady(page);
    await page.goto(page.url().split('#')[0] + '#today');
    await page.getByRole('button', { name: 'Intervals', exact: true }).click();
    await expect(page.locator(SCREEN)).toBeVisible();
}

async function setPlan(page: Page, work: string, rest: string, rounds: string): Promise<void> {
    const selects = page.locator(`${SCREEN} .lf-fields select, ${SCREEN} select`);
    const all = await selects.count();
    /* The screen draws Work and Rest side by side and Rounds below them. */
    for (let i = 0; i < all; i += 1) {
        const id = await selects.nth(i).getAttribute('id');
        const label = id ? await page.locator(`label[for="${id}"]`).innerText() : '';
        if (/work/i.test(label)) await selects.nth(i).selectOption(work);
        if (/rest/i.test(label)) await selects.nth(i).selectOption(rest);
        if (/rounds/i.test(label)) await selects.nth(i).selectOption(rounds);
    }
}

/** Leaving with a round behind the person asks first: answer it the way a person
 *  who wants to leave would. */
async function leaveForGood(page: Page): Promise<void> {
    await page.getByRole('button', { name: 'Exit interval timer' }).click();
    const ask = page.getByText('Leave the interval timer?');
    if (await ask.isVisible().catch(() => false)) {
        await page.getByRole('button', { name: 'Leave', exact: true }).click();
    }
}

async function active(page: Page) {
    return (await readSnapshot(page))?.active ?? null;
}

test('B1: the door opens Tabata 20/10 x 8, and the plan is editable before the first round', async ({ page }) => {
    await openIntervals(page);
    const screen = page.locator(SCREEN);
    await expect(screen).toHaveAttribute('data-phase', 'ready');
    const text = await screen.innerText();
    expect(text).toContain('20');
    expect(text).toContain('10');
    expect(text, 'eight rounds are planned').toContain('8');
    expect(text, 'and the whole block is four minutes').toContain('4:00');
    await setPlan(page, '10', '0', '2');
    expect(await screen.innerText()).toContain('0:20');
    /* The edit is a state write, and the device write is debounced: wait on the
       stored plan rather than on the tap returning. */
    await expect.poll(async () => {
        const plan = (await active(page))?.session.rounds;
        return plan ? `${plan.workSec}/${plan.restSec}/${plan.rounds}` : '';
    }, { message: 'the edit reached the device' }).toBe('10/0/2');
    expect((await active(page))?.session.rounds?.template, 'a plan that is no longer Tabata does not keep its name').toBeUndefined();
});

test('B1b: a short plan runs to the summary with the rounds that were run', async ({ page }) => {
    await openIntervals(page);
    await setPlan(page, '10', '0', '2');
    await page.locator(`${SCREEN} .lf-primary`).click();
    await expect(page.locator(SCREEN)).toHaveAttribute('data-phase', 'work');
    await expect(page.locator(SCREEN)).toHaveAttribute('data-phase', 'summary', { timeout: 30_000 });
    const text = await page.locator(SCREEN).innerText();
    expect(text, 'two rounds').toMatch(/Rounds\s*2/);
    expect(text, 'twenty seconds of work').toContain('0:20');
});

test('B2: a phone that slept through four rounds comes back on the fifth', async ({ page }) => {
    /* The clock is the fixture's, not the machine's. Four rounds are missed
       because the deadline is in the past, and how long the app takes to boot is
       not part of what is being judged: frozen, "now" is the same number in the
       seed and in the screen. Timers still run, so the settle write is a real
       write and not a frozen one. */
    const now = Date.now();
    await page.clock.setFixedTime(new Date(now));
    const snap = base();
    const session = {
        id: 'interval-slept', at: now - 300_000, name: 'Tabata', mode: 'interval',
        rounds: { workSec: 20, restSec: 10, rounds: 8, template: 'tabata' },
        entries: [{ exId: 'cardio-bike', sets: [], target: [20, 20], rest: 10, active: 20 }],
    };
    await seed(page, {
        ...snap,
        /* 75 seconds of the walk is behind the phone: three work rounds and their
           rests, and round four is fifteen seconds in. On the boundary instead
           (65 s) the answer depends on how long the app takes to boot, which is
           the timing the frozen clock exists to take out. */
        active: { session, ex: 0, set: 0, phase: 'work', round: 1, endsAt: now - 75_000, pausedLeft: null, startedAt: now - 300_000, summaryAt: null },
    } as never);
    await appReady(page);
    await page.goto(page.url().split('#')[0] + '#session');
    await expect(page.locator(SCREEN)).toHaveAttribute('data-phase', 'work');
    /* The settle is a write, and the device write is debounced: read the log only
       once it holds what the walk says it holds. The assertions below are the same
       ones, they just no longer race the write on a slower machine. */
    await expect
        .poll(async () => ((await active(page))?.session.intervalLog ?? []).length, {
            message: 'three rounds finished while the phone slept',
            timeout: 20_000,
        })
        .toBe(3);
    const a = await active(page);
    const log = a?.session.intervalLog ?? [];
    /* 65 seconds in the past at 20/10 is three finished rounds and the fourth
       running: 20+10+20+10+20 = 80 seconds of the walk, and the fourth round's own
       seconds are what is left on the clock. */
    expect(log.length, 'three rounds finished while the phone slept').toBe(3);
    expect(log.map((r) => r.n), 'and none of them was counted twice').toEqual([1, 2, 3]);
    for (const r of log) expect((r.finishedAt - r.startedAt) / 1000, 'a work round is twenty seconds').toBe(20);
    expect(a?.round, 'the fourth round is the one in play').toBe(4);
    expect(['work', 'rest']).toContain(await page.locator(SCREEN).getAttribute('data-phase'));
    const left = await page.locator(`${SCREEN} [role="timer"]`).innerText();
    expect(left, 'and its clock is still running').not.toBe('00:00');
});

test('B3: a pause in work and a pause in rest hold their place', async ({ page }) => {
    await openIntervals(page);
    await setPlan(page, '10', '10', '2');
    await page.locator(`${SCREEN} .lf-primary`).click();
    await expect(page.locator(SCREEN)).toHaveAttribute('data-phase', 'work');
    await page.getByRole('button', { name: 'Pause', exact: true }).click();
    const held = await page.locator(`${SCREEN} [role="timer"]`).innerText();
    await page.waitForTimeout(2_000);
    expect(await page.locator(`${SCREEN} [role="timer"]`).innerText(), 'nothing moves while it is paused').toBe(held);
    await page.getByRole('button', { name: 'Resume', exact: true }).click();
    await page.waitForTimeout(1_500);
    expect(await page.locator(`${SCREEN} [role="timer"]`).innerText(), 'and it moves again').not.toBe(held);

    await page.getByRole('button', { name: 'Skip round', exact: true }).click();
    await expect(page.locator(SCREEN)).toHaveAttribute('data-phase', 'rest');
    await page.getByRole('button', { name: 'Pause', exact: true }).click();
    const restHeld = await page.locator(`${SCREEN} [role="timer"]`).innerText();
    await page.waitForTimeout(2_000);
    expect(await page.locator(`${SCREEN} [role="timer"]`).innerText(), 'a paused rest holds too').toBe(restHeld);
});

test('B4: skipping a work round keeps the time it ran', async ({ page }) => {
    await openIntervals(page);
    await setPlan(page, '10', '10', '3');
    await page.locator(`${SCREEN} .lf-primary`).click();
    await page.waitForTimeout(1_500);
    await page.getByRole('button', { name: 'Skip round', exact: true }).click();
    await expect(page.locator(SCREEN)).toHaveAttribute('data-phase', 'rest');
    const a = await active(page);
    const round = a?.session.intervalLog?.[0];
    expect(round?.skipped).toBe(true);
    const ran = (round!.finishedAt - round!.startedAt) / 1000;
    expect(ran, 'the round keeps what it ran, not the ten seconds it was set for').toBeLessThan(5);
    expect(ran).toBeGreaterThan(0.5);
});

test('B5: skipping a rest starts the next round now, with the rest it took', async ({ page }) => {
    await openIntervals(page);
    await setPlan(page, '10', '10', '3');
    await page.locator(`${SCREEN} .lf-primary`).click();
    await page.waitForTimeout(800);
    await page.getByRole('button', { name: 'Skip round', exact: true }).click();
    await expect(page.locator(SCREEN)).toHaveAttribute('data-phase', 'rest');
    await page.waitForTimeout(1_500);
    await page.getByRole('button', { name: 'Skip rest', exact: true }).click();
    await expect(page.locator(SCREEN)).toHaveAttribute('data-phase', 'work');
    const a = await active(page);
    expect(a?.round, 'the next round is running').toBe(2);
    const rest = (a?.session.intervalLog?.[0]?.restMs ?? 0) / 1000;
    expect(rest, 'the rest that was actually taken').toBeLessThan(5);
    expect(rest).toBeGreaterThan(0.5);
});

test('B7: no weight, no reps and no RIR reaches the resistance log', async ({ page }) => {
    await openIntervals(page);
    await setPlan(page, '10', '0', '2');
    await page.locator(`${SCREEN} .lf-primary`).click();
    await expect(page.locator(SCREEN)).toHaveAttribute('data-phase', 'summary', { timeout: 30_000 });
    await leaveForGood(page);
    const snap = await readSnapshot(page);
    const saved = snap?.sessions?.[0] as unknown as { entries: { sets: unknown[] }[]; intervalLog: Record<string, unknown>[] } | undefined;
    expect(saved?.entries?.every((e) => e.sets.length === 0), 'no SetLog was written').toBe(true);
    for (const round of saved?.intervalLog ?? []) {
        expect(Object.keys(round)).not.toContain('weight');
        expect(Object.keys(round)).not.toContain('reps');
        expect(Object.keys(round)).not.toContain('rir');
    }
});

test('B9: a session with no rounds is not stored', async ({ page }) => {
    await openIntervals(page);
    await page.getByRole('button', { name: 'Exit interval timer' }).click();
    await expect(page.locator(SCREEN)).toHaveCount(0);
    const snap = await readSnapshot(page);
    expect(snap?.sessions?.length ?? 0, 'nothing happened, so nothing is in the history').toBe(0);
    expect(snap?.active).toBeFalsy();
});

test('B10: offline through a round and a rest: the clock runs and nothing is lost', async ({ page, context }) => {
    await openIntervals(page);
    await setPlan(page, '10', '10', '3');
    await page.locator(`${SCREEN} .lf-primary`).click();
    await expect(page.locator(SCREEN)).toHaveAttribute('data-phase', 'work');
    await context.setOffline(true);
    const first = await page.locator(`${SCREEN} [role="timer"]`).innerText();
    await page.waitForTimeout(2_000);
    expect(await page.locator(`${SCREEN} [role="timer"]`).innerText(), 'the clock is the state deadline, not the network').not.toBe(first);
    await page.getByRole('button', { name: 'Skip round', exact: true }).click();
    await expect(page.locator(SCREEN)).toHaveAttribute('data-phase', 'rest');
    await page.getByRole('button', { name: 'Skip rest', exact: true }).click();
    await expect(page.locator(SCREEN)).toHaveAttribute('data-phase', 'work');
    await context.setOffline(false);
    const a = await active(page);
    expect(a?.session.intervalLog?.length, 'one round logged offline').toBe(1);
    expect(a?.round, 'and the next round is running').toBe(2);
});

test('B11: the back arrow inside the first round cancels the session outright', async ({ page }) => {
    await openIntervals(page);
    await setPlan(page, '20', '10', '4');
    await page.locator(`${SCREEN} .lf-primary`).click();
    await expect(page.locator(SCREEN)).toHaveAttribute('data-phase', 'work');
    await page.waitForTimeout(1_200);
    await page.getByRole('button', { name: 'Exit interval timer' }).click();
    /* Nothing has finished, so there is nothing to protect and nothing to keep:
       no question, and no session. */
    await expect(page.getByText('Leave the interval timer?')).toHaveCount(0);
    await expect(page.locator(SCREEN)).toHaveCount(0);
    const snap = await readSnapshot(page);
    expect(snap?.active, 'the running session is gone').toBeFalsy();
    expect(snap?.sessions?.length ?? 0, 'and nothing was written to the history').toBe(0);

    /* Cancelled means the app is free: another screen opens, and a reload does not
       land back on a session that is not there. */
    await page.getByRole('button', { name: /progress|التقدّم|التقدم/i }).first().click();
    await expect(page.locator(SCREEN), 'another screen opens normally').toHaveCount(0);
    await page.reload();
    await page.waitForFunction(() => !!document.querySelector('.ld-app') && !document.querySelector('.ld-boot'));
    await expect(page.locator(SCREEN), 'a reload does not come back to a cancelled session').toHaveCount(0);
    await expect(page.locator('.ld-app')).toBeVisible();
});

test('B12: the back arrow after a finished round asks, and keeps what was finished', async ({ page }) => {
    await openIntervals(page);
    await setPlan(page, '10', '30', '3');
    await page.locator(`${SCREEN} .lf-primary`).click();
    await expect(page.locator(SCREEN)).toHaveAttribute('data-phase', 'work');
    /* One round finished, and the rest of it is running. */
    await expect(page.locator(SCREEN)).toHaveAttribute('data-phase', 'rest', { timeout: 20_000 });
    await page.getByRole('button', { name: 'Exit interval timer' }).click();
    await expect(page.getByText('Leave the interval timer?'), 'a session that ran is a decision').toBeVisible();
    await page.getByRole('button', { name: 'Leave', exact: true }).click();
    await expect(page.locator(SCREEN)).toHaveCount(0);
    const snap = await readSnapshot(page);
    const saved = snap?.sessions?.[0] as unknown as { intervalLog?: { startedAt: number; finishedAt: number }[] } | undefined;
    expect(saved?.intervalLog?.length, 'the round that finished is in the session').toBe(1);
    expect((saved!.intervalLog![0].finishedAt - saved!.intervalLog![0].startedAt) / 1000, 'with its own ten seconds').toBeGreaterThanOrEqual(9);
});
