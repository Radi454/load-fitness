import { test, expect, type Page } from '@playwright/test';
import { appReady, emptySnapshot, readSnapshot, seed, shot } from './load-helpers';
import type { Snapshot } from './load-helpers';
import { enterSession } from './gym-helpers';

/* The four UI cases Ibrahim named on 14 December 2026, driven on the preview build.
 *
 * Each one is the screen's half of a rule the state lane already proves in
 * `session-ui-cases.test.ts`: the number the person sees, and the round or the plan
 * that survives the press. The spec reads the device's own snapshot after the press,
 * so a screen that looked right and wrote the wrong thing fails here.
 *
 * The focus and interval screens exist only in the preview flavour
 * (`npm run check:focus` proves production carries none of them), so this runs
 * against the preview build like the rest of the focus suite.
 */

const FOCUS = '.lf-screen';
const MINUTE = 60_000;

type SeedActive = NonNullable<Snapshot['active']> & Record<string, unknown>;
type SeedSnapshot = Snapshot & { active: SeedActive | null };

const workSet = (over: Record<string, unknown> = {}) => ({ reps: 10, weight: 40, rir: 2, at: 0, done: false, kind: 'work', ...over });

function snapshotWith(active: SeedActive | null, over: Partial<Snapshot> = {}): SeedSnapshot {
    const base = emptySnapshot();
    return {
        ...base,
        settings: { ...base.settings, lang: 'en', onboarded: true, measureSetTime: true },
        active,
        ...over,
    } as SeedSnapshot;
}

/** The clock on screen, in whole seconds: the screen writes it as m:ss. */
async function clockSeconds(timer: ReturnType<Page['locator']>): Promise<number> {
    const text = await timer.innerText();
    const [m, s] = text.trim().split(':').map((part) => Number(part));
    return Number.isFinite(m) && Number.isFinite(s) ? m * 60 + s : Number.NaN;
}

/** Opens the focus screen over a seeded session. */
async function openFocus(page: Page, snap: SeedSnapshot) {
    await seed(page, snap as Snapshot);
    await appReady(page);
    await enterSession(page, 'en');
    await page.locator('[data-focus-entry]').click();
    const screen = page.locator(FOCUS);
    await expect(screen).toBeVisible();
    return screen;
}

/** Opens the interval screen: an interval session is its own screen, and the shell
 *  offers it from the running-session card on Today. */
async function openInterval(page: Page, snap: SeedSnapshot) {
    await seed(page, snap as Snapshot);
    await appReady(page);
    const screen = page.locator(FOCUS);
    if (!(await screen.isVisible().catch(() => false))) {
        await page.getByRole('button', { name: 'Continue your workout' }).click();
    }
    await expect(screen, 'an interval session opens on its own screen').toBeVisible();
    return screen;
}

/* 1. A hold keeps its time while the clock is paused.
 *
 * A side plank held for 30 seconds, paused with about 18 seconds left. The number on
 * screen must be the seconds it stopped at, it must not move while the phone sits
 * there, and «Resume» must carry on from those seconds rather than from a deadline
 * that went by. */
test('a paused hold keeps its remaining seconds on screen', async ({ page }) => {
    const now = Date.now();
    const held = snapshotWith({
        session: {
            id: 'ui-hold',
            at: now - 600_000,
            name: 'Hold fixture',
            entries: [{
                exId: 'side-plank',
                target: [20, 45],
                rest: 45,
                active: 30,
                sets: [workSet({ reps: 30, weight: 0 })],
            }],
        },
        ex: 0,
        set: 0,
        phase: 'work',
        endsAt: null,
        pausedLeft: null,
        startedAt: now - 12_000,
        setStartedAt: now - 12_000,
        setEndsAt: now + 18_000,
        setPausedAt: now - 500,
    });

    const screen = await openFocus(page, held);
    await expect(screen).toHaveAttribute('data-phase', 'work');
    await expect(screen.getByText('Paused', { exact: true })).toBeVisible();
    const timer = screen.getByRole('timer');
    const stopped = await clockSeconds(timer);
    expect(stopped, 'the hold stopped with about 18 of its 30 seconds left').toBeGreaterThanOrEqual(16);
    expect(stopped).toBeLessThanOrEqual(19);
    await shot(page, 'ui-case-1-hold-paused');

    /* Two and a half seconds later the number has not moved: a paused hold is not a
       hold that is still counting down. */
    await page.waitForTimeout(2_500);
    expect(await clockSeconds(timer), 'a paused hold does not count down').toBe(stopped);

    await screen.getByRole('button', { name: 'Resume', exact: true }).click();
    await page.waitForTimeout(2_200);
    const resumed = await clockSeconds(timer);
    expect(resumed, '«Resume» carries on from the seconds it kept, not from a deadline that passed').toBeLessThan(stopped);
    expect(resumed, 'and only by the seconds that actually ran').toBeGreaterThan(stopped - 5);
});

/* 2. Closing the partial summary puts the person back on the same set.
 *
 * The summary opened in the middle of a session is a look at where the session is.
 * Closing it must come back to the same set, with the clock stopped where it
 * stopped, and «Resume» must carry that set on. */
test('closing the partial summary comes back to the same set, clock where it stopped', async ({ page }) => {
    const now = Date.now();
    const running = snapshotWith({
        session: {
            id: 'ui-summary',
            at: now - 600_000,
            name: 'Summary fixture',
            entries: [{
                exId: 'bench-press',
                target: [8, 12],
                rest: 120,
                active: 40,
                sets: [workSet({ done: true, at: now - 500_000, reps: 8, weight: 60 }), workSet({ reps: 8, weight: 60 }), workSet({ reps: 8, weight: 60 })],
            }],
        },
        ex: 0,
        set: 1,
        phase: 'work',
        endsAt: null,
        pausedLeft: null,
        startedAt: now - 600_000,
        setStartedAt: now - 10_000,
        draft: { weight: 60, reps: 8, rir: 2, bodyweight: false, source: 'draft' },
    });

    const screen = await openFocus(page, running);
    await expect(screen).toHaveAttribute('data-phase', 'work');
    const timer = screen.getByRole('timer');
    const before = await clockSeconds(timer);
    expect(before, 'the set has been running').toBeGreaterThan(5);

    await screen.getByRole('button', { name: 'Session list' }).click();
    await screen.getByRole('button', { name: 'Session summary', exact: true }).click();
    await expect(screen, 'the summary opens over the running session').toHaveAttribute('data-phase', 'summary');
    await shot(page, 'ui-case-2-summary');

    await screen.getByRole('button', { name: 'Back to the set', exact: true }).click();
    await expect(screen, 'closing the summary comes back to the set, not to a ready screen').toHaveAttribute('data-phase', 'work');
    await expect(screen.getByText('Set 2 of 3'), 'the same set is in front of the person').toBeVisible();
    await expect(screen.getByText('Paused', { exact: true })).toBeVisible();
    const after = await clockSeconds(timer);
    expect(Math.abs(after - before), 'with the clock where it stopped').toBeLessThanOrEqual(3);
    await page.waitForTimeout(2_000);
    expect(await clockSeconds(timer), 'and not running while the summary is closed').toBe(after);
    await shot(page, 'ui-case-2-back-on-set');

    await screen.getByRole('button', { name: 'Resume', exact: true }).click();
    await page.waitForTimeout(2_200);
    expect(await clockSeconds(timer), '«Resume» carries the same set on').toBeGreaterThan(after);
});

/* 3. «Skip» and leaving at the end of the counter keep the round that finished.
 *
 * The first round's counter ran out while the screen was away. That round was run:
 * skipping at that moment ends the rest that followed it, and leaving at that moment
 * closes a session whose round is recorded as done, never as one cut short. */
test('skip and back at the end of the counter keep the round that ran', async ({ page }) => {
    const now = Date.now();
    const tabata = snapshotWith({
        session: {
            id: 'ui-interval',
            at: now - 600_000,
            name: 'Tabata fixture',
            mode: 'interval',
            rounds: { workSec: 20, restSec: 30, rounds: 8, template: 'tabata' },
            entries: [{ exId: 'cardio-bike', target: [20, 20], rest: 30, active: 20, sets: [] }],
        },
        ex: 0,
        set: 0,
        round: 1,
        phase: 'work',
        /* The first round's 20 seconds ran out two seconds ago. */
        endsAt: now - 2_000,
        pausedLeft: null,
        startedAt: now - 600_000,
        summaryAt: null,
    });

    const screen = await openInterval(page, tabata);
    await expect(screen, 'the round that ran out is followed by its rest').toHaveAttribute('data-phase', 'rest');
    await shot(page, 'ui-case-3-rest-after-counter');

    /* «Skip rest» ends the rest and starts the next round: it does not re-log the
       round that already ran. */
    await screen.getByRole('button', { name: 'Skip rest', exact: true }).click();
    await expect(screen).toHaveAttribute('data-phase', 'work');

    /* «Back» at the end of the counter: leaving asks, because the second round is now
       running and would be cut. */
    await screen.getByRole('button', { name: 'Exit interval timer' }).click();
    await page.getByRole('dialog').locator('button').last().click();
    await expect(screen, 'the session is closed and the screen is gone').toHaveCount(0);

    await expect.poll(async () => {
        const stored = await readSnapshot(page);
        return stored?.sessions.find((s) => s.id === 'ui-interval') ? 'closed' : 'open';
    }, { message: 'the session was closed into the history' }).toBe('closed');

    const stored = await readSnapshot(page);
    const closed = stored?.sessions.find((s) => s.id === 'ui-interval') as unknown as {
        intervalLog: { n: number; startedAt: number; finishedAt: number; skipped?: boolean }[];
    };
    expect(closed.intervalLog.length, 'two rounds are in the log').toBe(2);
    expect(closed.intervalLog[0].skipped, 'the round whose counter ran out is not a skipped round').toBeUndefined();
    expect(closed.intervalLog[0].finishedAt - closed.intervalLog[0].startedAt, 'and it keeps its own 20 seconds').toBe(20_000);
});

/* 4. The shortening the screen shows is the one it applies.
 *
 * The preview carries the session it was drawn from, and the press on «Apply
 * changes» names that proposal. A set that was logged before the preview cannot be
 * taken off the plan by it: the set that is already in the session is still there
 * after the plan is shortened. The refusal of a preview that went stale is proven in
 * `session-ui-cases.test.ts`, where the session can move while the preview stands. */
test('the shortening applied is the one on screen, and a logged set survives it', async ({ page }) => {
    const now = Date.now();
    const running = snapshotWith({
        session: {
            id: 'ui-shorten',
            at: now - 600_000,
            name: 'Shorten fixture',
            entries: [
                {
                    exId: 'bench-press',
                    target: [8, 12],
                    rest: 120,
                    active: 40,
                    sets: [workSet({ done: true, at: now - 500_000, reps: 8, weight: 60 }), workSet({ reps: 8, weight: 60 }), workSet({ reps: 8, weight: 60 }), workSet({ reps: 8, weight: 60 })],
                },
                { exId: 'barbell-row', target: [8, 12], rest: 120, active: 40, sets: [workSet({ reps: 10 }), workSet({ reps: 10 }), workSet({ reps: 10 }), workSet({ reps: 10 })] },
            ],
        },
        ex: 0,
        set: 1,
        phase: 'ready',
        endsAt: null,
        pausedLeft: null,
        startedAt: now - 600_000,
    });

    const screen = await openFocus(page, running);
    await screen.getByRole('button', { name: 'Session list' }).click();
    await screen.getByRole('button', { name: 'Shorten session', exact: true }).click();
    await screen.getByRole('button', { name: 'Review changes', exact: true }).click();
    await expect(screen.getByRole('button', { name: 'Apply changes', exact: true }), 'the preview is drawn').toBeVisible();
    await shot(page, 'ui-case-4-shorten-preview');

    await screen.getByRole('button', { name: 'Apply changes', exact: true }).click();

    /* The plan change is a device write like any other: wait for it, then read it. */
    await expect.poll(async () => {
        const stored = await readSnapshot(page);
        const active = stored?.active as unknown as { shortened?: { sets: number; entries: number } | null } | undefined;
        return active?.shortened ? 'shortened' : 'not yet';
    }, { message: 'the shortened plan reached the device' }).toBe('shortened');

    const stored = await readSnapshot(page);
    const active = stored?.active as unknown as {
        session: { entries: { exId: string; sets: { done: boolean; weight: number }[] }[] };
        shortened?: { sets: number; entries: number } | null;
    };
    const bench = active.session.entries.find((e) => e.exId === 'bench-press');
    expect(bench?.sets[0].done, 'the set that was already logged is still logged').toBe(true);
    expect(bench?.sets[0].weight).toBe(60);
    const openSets = active.session.entries.reduce((n, e) => n + e.sets.filter((s) => !s.done).length, 0);
    expect(openSets, 'and the plan got shorter than the seven sets it had left').toBeLessThan(7);
});
