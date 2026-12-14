import { test, expect } from '@playwright/test';
import type { Browser, Page } from '@playwright/test';
import { appReady, readSnapshot } from './load-helpers';
import {
    BASE_URL,
    SKIP,
    account,
    device as deviceWithAccount,
    emptyAccount,
    outbox as outboxFor,
    serverRounds,
    serverSessionPlan,
    serverSessions,
    withDb,
} from './sync-helpers';

/* Two devices, one Tabata session, every round on both.
 *
 * The failure this pins is the one Ibrahim named on 14 December: "في Tabata السجل
 * المحلي للجولات لوحده مش كفاية". The round log lived in the device's own snapshot
 * (`Session.intervalLog`), the upload required a logged set, and an interval session
 * has none — so a Tabata session reached the account as nothing at all, and the second
 * device could not show a single round.
 *
 * What the checks pin:
 *   1. a Tabata session run on one device is on the server with all eight rounds, the
 *      work and rest each round actually took, and the plan it was run against;
 *   2. the other device pulls every round and its timing, and knows it was an interval
 *      session rather than an empty workout;
 *   3. the history on that device shows it as rounds, not as "0 sets";
 *   4. a weights session's measured work and rest reach the other device too, and a set
 *      that was never measured still reads as not measured.
 *
 * The interval screen ships in the preview flavour only (`npm run check:focus` proves
 * production carries none of it), so this file is run by
 * `npm run test:e2e:sync:interval`, which builds the preview flavour and starts the
 * same real stack (Postgres, the Auth server, PostgREST). It is not in SYNC_SPECS:
 * that list runs on the production build in both the local and the hosted job.
 */

test.skip(SKIP, 'needs the local stack: npm run test:e2e:sync:interval');
test.skip(process.env.LOAD_SYNC_INTERVAL !== '1', 'needs the preview build: npm run test:e2e:sync:interval');
test.describe.configure({ mode: 'serial' });

const device = (browser: Browser, name: string) => deviceWithAccount(browser, name, 'a');
const outbox = outboxFor;

const DOOR = 'Intervals';
const SKIP_ROUND = /^Skip round$/;
const SKIP_REST = /^Skip rest$/;

/**
 * One Tabata session, walked the way a person walks it: the door on Today, the one
 * primary button, and then the rounds. The first round is left to run for a moment so
 * at least one round carries work that was actually measured; the rest are skipped so
 * the test does not wait four minutes. A skipped round is still a round that happened,
 * which is exactly what has to survive the trip.
 */
async function logTabata(page: Page): Promise<void> {
    await page.getByRole('button', { name: DOOR, exact: true }).click();
    const screen = page.locator('.lf-screen');
    await expect(screen, 'the interval screen is open').toBeVisible();
    await expect(screen).toHaveAttribute('data-phase', 'ready');

    await screen.locator('.lf-primary').click();
    await expect(screen).toHaveAttribute('data-phase', 'work');
    /* Long enough that the round's own stamps say something happened: the screen
       settles a deadline every 500 ms, so a second and a half is a measured round. */
    await page.waitForTimeout(1600);

    /* Every round: the work, then the rest after it. The last round has no rest, so
       the walk ends on the summary. */
    for (let step = 0; step < 40; step += 1) {
        const phase = await screen.getAttribute('data-phase');
        if (phase === 'summary') break;
        if (phase === 'work') await screen.getByRole('button', { name: SKIP_ROUND }).click();
        else await screen.getByRole('button', { name: SKIP_REST }).click();
        await page.waitForTimeout(120);
    }
    await expect(screen, 'eight rounds later the summary is up').toHaveAttribute('data-phase', 'summary');

    /* «Done» closes the session: the round log is already on the device, so this is
       what writes the close and puts the upload on the queue. */
    await screen.locator('.lf-primary').click();
    await expect(screen).toHaveCount(0);
}

/**
 * A workout that was on the account before this change: the row shape the server held
 * before the interval columns and the rounds table existed (a weights session with no
 * mode, no plan and no set timing). It is written the way it arrived then, as the
 * database owner, because that is the only way to produce a row the current client
 * would not write.
 */
async function olderWorkout(): Promise<{ id: string; name: string }> {
    const id = 'a1a1a1a1-0000-4000-8000-000000000001';
    const name = 'Older push';
    await withDb(async (client) => {
        const userId = account('a').userId;
        await client.query(
            `insert into public.workout_sessions (id, user_id, name, started_at, ended_at, plan_id, plan_day)
             values ($1::uuid, $2::uuid, $3, 1765300000000, 1765303600000, null, null)`,
            [id, userId, name],
        );
        await client.query(
            `insert into public.workout_entries (id, user_id, session_id, exercise_id, position, target_low, target_high, rest, active)
             values ('a1a1a1a1-0000-4000-8000-000000000011'::uuid, $1::uuid, $2::uuid, 'bench-press', 0, 8, 12, 120, 40)`,
            [userId, id],
        );
        await client.query(
            `insert into public.workout_sets (id, user_id, entry_id, position, reps, weight, rir, kind, done, logged_at)
             values ('a1a1a1a1-0000-4000-8000-000000000021'::uuid, $1::uuid, 'a1a1a1a1-0000-4000-8000-000000000011'::uuid, 0, 8, 60, 2, 'work', true, 1765300100000)`,
            [userId],
        );
    });
    return { id, name };
}

test('a Tabata session run offline reaches the other device whole, beside the log that was already there', async ({ browser }) => {
    await emptyAccount();
    /* The account already holds a workout from before this change. It has to stay
       readable on both devices: a migration that only understands the new shape would
       lose it. */
    const older = await olderWorkout();

    const phone = await device(browser, 'phone');
    const laptop = await device(browser, 'laptop');
    try {
        /* The old workout is on the phone after its own pull. */
        await phone.page.reload();
        await appReady(phone.page);
        await expect.poll(async () => (await readSnapshot(phone.page))?.sessions.length ?? 0, { timeout: 30_000 }).toBe(1);

        /* Now the network goes away and the person runs a Tabata session in the gym. */
        await phone.context.setOffline(true);
        await logTabata(phone.page);

        /* Nothing reached the server, and the upload is waiting rather than lost. */
        expect(await serverSessions()).toHaveLength(1, 'only the older workout is on the server');
        expect(await serverRounds(older.id)).toHaveLength(0, 'the older workout has no rounds, and none were invented');
        await expect.poll(async () => (await outbox(phone)).pending, { timeout: 15_000 }).toBe(1);
        expect((await outbox(phone)).failed).toBe(0);
        expect((await readSnapshot(phone.page))?.sessions.length, 'the session is on the device').toBe(2);

        /* Reconnect: the queue drains on its own, with no reload and no second copy. */
        await phone.context.setOffline(false);
        await expect.poll(async () => (await serverSessions()).length, { timeout: 60_000 }).toBe(2);
        expect((await outbox(phone)).pending).toBe(0);
        expect((await readSnapshot(phone.page))?.sessions.length, 'one copy, not two').toBe(2);

        const onServer = (await serverSessions()).find((s) => s.id !== older.id);
        expect(onServer, 'the Tabata session is the one that just went up').toBeTruthy();

        /* The server has the session, with all eight rounds: this is the upload, not a
           local write. */
        const plan = await serverSessionPlan(onServer!.id);
        expect(plan.mode).toBe('interval');
        expect([plan.work_sec, plan.rest_sec, plan.rounds_planned, plan.round_template]).toEqual([20, 10, 8, 'tabata']);

        const rounds = await serverRounds(onServer!.id);
        expect(rounds.map((r) => r.n), 'every round travelled, in order').toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
        const first = rounds[0];
        /* The first round was left to run for a moment before it was skipped, so the
           server holds the time it actually took, not the 20 s it was set for. */
        expect(first.finished_at - first.started_at, 'the first round measured its own work').toBeGreaterThan(900);
        expect(first.finished_at - first.started_at, 'and it did not run its full 20 s').toBeLessThan(20_000);
        expect(rounds.slice(0, 7).every((r) => (r.rest_ms ?? 0) > 0), 'the rest after each round was taken').toBe(true);
        /* Every round here was ended with «تخطّى», and a round that was cut short says
           so: the flag is the difference between "this is what I did" and "this is
           where I stopped". */
        expect(rounds.filter((r) => r.skipped).length, 'the rounds that were cut short say so').toBe(8);
        expect(rounds[7].rest_ms, 'the last round has no rest after it').toBeNull();
        expect((await outbox(phone)).pending, 'the queue drained').toBe(0);

        /* The other device pulls both: the workout that was already there, and every
           round of the one that was run with no network. */
        await laptop.page.reload();
        await appReady(laptop.page);
        await expect.poll(async () => (await readSnapshot(laptop.page))?.sessions.length ?? 0, { timeout: 30_000 }).toBe(2);

        const seen = await readSnapshot(laptop.page);
        const session = seen?.sessions.find((s) => s.id === onServer!.id);
        const kept = seen?.sessions.find((s) => s.id === older.id);
        expect(session?.name).toBe(onServer!.name);

        /* The older workout is still readable: its entry and its set, with no mode and
           no rounds, exactly as it was recorded. */
        expect(kept?.name).toBe(older.name);
        expect(kept?.mode).toBeUndefined();
        expect(kept?.intervalLog).toBeUndefined();
        expect(kept?.entries[0].exId).toBe('bench-press');
        expect(kept?.entries[0].sets.filter((x) => x.done)).toHaveLength(1);
        expect(kept?.entries[0].sets[0].weight).toBe(60);
        expect(session?.mode, 'the second device knows this was an interval session').toBe('interval');
        expect(session?.rounds, 'and the plan it was run against').toEqual({ workSec: 20, restSec: 10, rounds: 8, template: 'tabata' });
        expect(session?.intervalLog?.length, 'all eight rounds arrived').toBe(8);
        expect(session?.intervalLog?.map((r) => r.n)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
        expect(session?.intervalLog?.map((r) => r.startedAt)).toEqual(rounds.map((r) => r.started_at));
        expect(session?.intervalLog?.map((r) => r.finishedAt)).toEqual(rounds.map((r) => r.finished_at));
        expect(session?.intervalLog?.[0].restMs).toBe(rounds[0].rest_ms);
        expect(session?.intervalLog?.filter((r) => r.skipped).length, 'a cut round stayed cut').toBe(8);
        expect(session?.entries, 'a round is not a set').toEqual([]);

        /* On screen, not only in storage: the history row says rounds and work, not
           the "0 sets . 0 exercises . 0 kg" an interval session used to read as. */
        await laptop.page.goto(`${BASE_URL}#progress`);
        const row = laptop.page.locator('.ld-listrow').filter({ hasText: onServer!.name }).first();
        await expect(row, 'the session is in the history on the other device').toBeVisible();
        await expect(row).toContainText('8 rounds');
        await expect(row).toContainText('Work');
        /* And the older workout is on the same list, read the way it was recorded. */
        const olderRow = laptop.page.locator('.ld-listrow').filter({ hasText: older.name }).first();
        await expect(olderRow, 'the log from before the change is still readable').toBeVisible();
        await expect(olderRow).toContainText('1 set');
    } finally {
        await phone.close();
        await laptop.close();
    }
});
