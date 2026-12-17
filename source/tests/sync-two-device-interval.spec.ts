import { test, expect } from '@playwright/test';
import type { Browser, Page } from '@playwright/test';
import { appReady, readSnapshot } from './load-helpers';
import { openGym, tap, tapSheet } from './gym-helpers';
import { summaryOf } from '../src/lib/session-state';
import type { Device } from './sync-helpers';
import {
    BASE_URL,
    SKIP,
    account,
    apiRows,
    outboxName,
    device as deviceWithAccount,
    emptyAccount,
    outbox as outboxFor,
    serverRounds,
    serverSessionPlan,
    serverSessionRow,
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
const PHASE = { work: 'work', rest: 'rest', summary: 'summary' };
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
    await expect(screen).toHaveAttribute('data-phase', PHASE.work);

    /* Round one is run the way the preset says: its 20 s of work to the deadline, then
       its 10 s of rest to the deadline. Nothing here skips it, so the round that
       arrives on the other device is a round that finished by itself, with the rest
       that was actually taken after it. */
    await expect(screen, 'the first round ends on its own deadline').toHaveAttribute('data-phase', PHASE.rest, { timeout: 30_000 });
    await expect(screen, 'and the rest after it ends on its own too').toHaveAttribute('data-phase', PHASE.work, { timeout: 20_000 });

    /* The rest of the rounds are skipped so the run does not wait four minutes. A
       skipped round is still a round that happened, and it says so. */
    for (let step = 0; step < 40; step += 1) {
        const phase = await screen.getAttribute('data-phase');
        if (phase === PHASE.summary) break;
        if (phase === PHASE.work) await screen.getByRole('button', { name: SKIP_ROUND }).click();
        else await screen.getByRole('button', { name: SKIP_REST }).click();
        await page.waitForTimeout(120);
    }
    await expect(screen, 'eight rounds later the summary is up').toHaveAttribute('data-phase', PHASE.summary);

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
        /* The first round ran its own deadline out, and so did the rest after it: the
           times on the server are the session's, not the plan's. */
        expect(first.skipped, 'the first round finished by itself').toBe(false);
        expect(first.finished_at - first.started_at, 'the first round ran its 20 s').toBeGreaterThan(18_000);
        expect(first.finished_at - first.started_at, 'and no longer than that').toBeLessThan(26_000);
        expect(first.rest_ms, 'the rest after it was measured, not skipped').toBeGreaterThan(8_000);
        expect(first.rest_ms, 'and it was the 10 s the plan asked for').toBeLessThan(13_000);
        /* The rounds after it were ended with «تخطّى», and a round that was cut short
           says so: the flag is the difference between "this is what I did" and "this is
           where I stopped". */
        expect(rounds.slice(1).every((r) => r.skipped), 'the rounds that were cut short say so').toBe(true);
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
        /* `skipped` is only written when a round was cut short, so an absent flag is
           the round that finished by itself. */
        expect(session?.intervalLog?.[0].skipped ?? false, 'the round that finished by itself is not marked cut').toBe(false);
        expect(session?.intervalLog?.filter((r) => r.skipped).length, 'a cut round stayed cut').toBe(7);
        expect(session?.intervalLog?.[0].restMs, 'the measured rest crossed with the round').toBe(rounds[0].rest_ms);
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

/** The work and rest the server holds for the sets of one session. */
async function serverSetTiming(sessionId: string): Promise<{ started_at: number | null; finished_at: number | null; rest_ms: number | null }[]> {
    return withDb(async (client) => {
        const rows = await client.query(
            `select s.started_at, s.finished_at, s.rest_ms
               from public.workout_sets s
               join public.workout_entries e on e.id = s.entry_id
              where e.session_id = $1::uuid and s.deleted_at is null
              order by e.position, s.position`,
            [sessionId],
        );
        return rows.rows.map((r) => ({
            started_at: r.started_at === null ? null : Number(r.started_at),
            finished_at: r.finished_at === null ? null : Number(r.finished_at),
            rest_ms: r.rest_ms === null ? null : Number(r.rest_ms),
        }));
    });
}

test('a measured weights workout keeps its work and rest on the other device', async ({ browser }) => {
    await emptyAccount();
    const phone = await device(browser, 'phone');
    const laptop = await device(browser, 'laptop');
    try {
        /* The measured path, through the screen: start the set, finish it, confirm it,
           and let the rest run for a moment before skipping it. Both clocks write
           their own stamps, which is the whole point of the path. */
        await openGym(phone.page, { measureSetTime: true, rest: 30 });
        await tap(phone.page, 'en', 'startSet');
        await phone.page.waitForTimeout(1500);
        await tap(phone.page, 'en', 'finishSet');
        await tap(phone.page, 'en', 'confirmSet');
        await expect.poll(async () => {
            const snap = await readSnapshot(phone.page);
            return snap?.active?.session.entries[0].sets.filter((x) => x.done).length ?? 0;
        }, { timeout: 15_000 }).toBe(1);
        await phone.page.waitForTimeout(1200);
        await tap(phone.page, 'en', 'skipRest');
        await tap(phone.page, 'en', 'openSummary');
        await tapSheet(phone.page, 'en', 'finishSession');

        await expect.poll(async () => (await serverSessions()).length, { timeout: 30_000 }).toBe(1);
        const [onServer] = await serverSessions();
        const sets = await serverSetTiming(onServer.id);
        expect(sets, 'one measured set travelled').toHaveLength(1);
        expect(sets[0].started_at, 'the set carries the moment it started').toBeGreaterThan(0);
        expect((sets[0].finished_at ?? 0) - (sets[0].started_at ?? 0), 'and the work it took').toBeGreaterThan(900);
        expect(sets[0].rest_ms, 'and the rest actually taken after it').toBeGreaterThan(500);

        /* The other device reads the same numbers, so a measured set is measured there
           too instead of «غير مقاس». */
        await laptop.page.reload();
        await appReady(laptop.page);
        await expect.poll(async () => (await readSnapshot(laptop.page))?.sessions.length ?? 0, { timeout: 30_000 }).toBe(1);
        const pulled = (await readSnapshot(laptop.page))!.sessions[0];
        const set = pulled.entries[0].sets[0];
        expect(set.startedAt, 'the work start crossed the wire').toBe(sets[0].started_at);
        expect(set.finishedAt, 'the work end crossed the wire').toBe(sets[0].finished_at);
        expect(set.restMs, 'the rest crossed the wire').toBe(sets[0].rest_ms);

        const summary = summaryOf(pulled, pulled.end ?? 0);
        expect(summary.measuredSets, 'the second device reads it as measured').toBe(1);
        expect(summary.unmeasuredSets, 'and not as an unmeasured set').toBe(0);
        expect(summary.restMs, 'with the rest in the summary').toBe(sets[0].rest_ms);
    } finally {
        await phone.close();
        await laptop.close();
    }
});

/** The delete the app queues for a session it has: the operation, put in this device's
 *  own outbox, so the app's own sync loop is what sends it. Same shape as the weights
 *  spec's helper: the app has no delete button on the history row, and the operation is
 *  what the screen would queue. */
async function queueDelete(device: Device, rowId: string): Promise<void> {
    const name = await outboxName(device.page, device.userId);
    await device.page.evaluate(
        async ({ name, id }) => {
            const db: IDBDatabase = await new Promise((resolve, reject) => {
                const req = indexedDB.open(name);
                req.onsuccess = () => resolve(req.result);
                req.onerror = () => reject(req.error);
            });
            const op = {
                op_id: crypto.randomUUID(),
                kind: 'delete',
                table: 'workout_sessions',
                row_id: id,
                payload: { id },
                base_rev: null,
                created_at: Date.now(),
                attempts: 0,
                state: 'pending',
                last_error: null,
            };
            await new Promise<void>((resolve, reject) => {
                const tx = db.transaction('outbox', 'readwrite');
                tx.objectStore('outbox').put(op);
                tx.oncomplete = () => resolve();
                tx.onerror = () => reject(tx.error);
            });
            db.close();
        },
        { name, id: rowId },
    );
}

/** Every round row the server holds for a session, tombstones included, so a delete can
 *  be told apart from a row that was never written. */
async function serverRoundRows(sessionId: string): Promise<{ n: number; deleted_at: string | null; rev: number }[]> {
    return withDb(async (client) => {
        const rows = await client.query(
            'select n, deleted_at, rev from public.workout_rounds where session_id = $1::uuid order by n',
            [sessionId],
        );
        return rows.rows.map((r) => ({ n: Number(r.n), deleted_at: r.deleted_at === null ? null : String(r.deleted_at), rev: Number(r.rev) }));
    });
}

test('a Tabata session deleted on one device is tombstoned with its rounds and leaves the other', async ({ browser }) => {
    await emptyAccount();
    const phone = await device(browser, 'phone');
    const laptop = await device(browser, 'laptop');
    try {
        await logTabata(phone.page);
        await expect.poll(async () => (await serverSessions()).length, { timeout: 30_000 }).toBe(1);
        const [uploaded] = await serverSessions();
        expect(await serverRounds(uploaded.id), 'the rounds are on the server').toHaveLength(8);

        /* Both devices have it before the delete, so the pull has something to remove. */
        await laptop.page.reload();
        await appReady(laptop.page);
        await expect.poll(async () => (await readSnapshot(laptop.page))?.sessions.length ?? 0, { timeout: 30_000 }).toBe(1);

        /* The delete the app queues for this session, sent by the phone's own sync loop. */
        await queueDelete(phone, uploaded.id);
        await expect.poll(async () => (await serverSessionRow(uploaded.id))?.deleted_at ?? null, { timeout: 30_000 }).not.toBeNull();

        /* The session is a tombstone and its rounds went the same way: kept, stamped,
           one revision each. Nothing was destroyed on the server. */
        const rows = await serverRoundRows(uploaded.id);
        expect(rows, 'the round rows are kept').toHaveLength(8);
        expect(rows.every((r) => r.deleted_at !== null), 'every round carries a tombstone').toBe(true);
        expect(rows.every((r) => r.rev === 2), 'a tombstone is one revision').toBe(true);

        /* The device that deleted it drops its own copy, and the other device pulls the
           tombstone instead of keeping the workout. */
        await expect.poll(async () => (await readSnapshot(phone.page))?.sessions.length ?? 0, { timeout: 30_000 }).toBe(0);
        await laptop.page.reload();
        await appReady(laptop.page);
        await expect.poll(async () => (await readSnapshot(laptop.page))?.sessions.length ?? 0, { timeout: 30_000 }).toBe(0);
        /* And no round of it comes back as a workout of its own: the rounds have no
           session to hang off, so nothing appears in the history. */
        const history = laptop.page.locator('.ld-listrow');
        await expect(history).toHaveCount(0);
    } finally {
        await phone.close();
        await laptop.close();
    }
});

test('another account cannot see the Tabata session or read a single round of it', async ({ browser }) => {
    await emptyAccount();
    const phone = await device(browser, 'phone');
    const other = await deviceWithAccount(browser, 'other', 'b');
    try {
        await logTabata(phone.page);
        await expect.poll(async () => (await serverSessions()).length, { timeout: 30_000 }).toBe(1);
        const [uploaded] = await serverSessions();
        expect(await serverRounds(uploaded.id)).toHaveLength(8);

        /* The other account's device pulls and shows nothing. */
        await other.page.reload();
        await appReady(other.page);
        await other.page.waitForTimeout(2000);
        expect((await readSnapshot(other.page))?.sessions ?? []).toHaveLength(0);

        /* And the API refuses it too, with the token that account's own session carries:
           a 200 with zero rows is row level security, an error is reported as -1 and
           fails this check rather than passing as "nothing". */
        const rounds = await apiRows(other.page, '/rest/v1/workout_rounds?select=n');
        expect(rounds.status).toBe(200);
        expect(rounds.rows, "the other account reads the rounds").toBe(0);
        const sessions = await apiRows(other.page, '/rest/v1/workout_sessions?select=id');
        expect([sessions.status, sessions.rows], "the other account reads the session").toEqual([200, 0]);

        /* The account that owns them still reads all eight. */
        const mine = await apiRows(phone.page, '/rest/v1/workout_rounds?select=n');
        expect([mine.status, mine.rows]).toEqual([200, 8]);
    } finally {
        await phone.close();
        await other.close();
    }
});
