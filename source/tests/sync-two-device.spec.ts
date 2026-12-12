import { randomUUID } from 'node:crypto';
import { test, expect } from '@playwright/test';
import type { Browser, BrowserContext, Page } from '@playwright/test';
import { appReady, readSnapshot } from './load-helpers';
import { action, tap, tapSheet } from './gym-helpers';
import {
    DATABASE_URL,
    SKIP,
    device as deviceWithAccount,
    outbox as outboxFor,
    outboxName,
    withDb,
} from './sync-helpers';
import type { Device } from './sync-helpers';

/* Two devices, one database.
 *
 * Each device is its own browser context: its own IndexedDB, its own outbox, its
 * own cookie jar. They share exactly one thing, the server, which is what a phone
 * and a laptop share. The account is the seeded test account, so the rows both
 * devices read belong to the same person.
 *
 * The path is the gym screen's own, through tests/gym-helpers.ts: quick start, then the
 * session's one primary button, and the session is closed from its summary sheet, whose
 * own Finish session is what writes it. The assertions below are untouched by that path.
 *
 * What the checks pin:
 *   1. a workout logged on one device is on the other, and on screen;
 *   2. a workout logged with no network is on the device, stays there, and goes up
 *      when the device reconnects, without a reload and without a second copy;
 *   3. a session deleted on the server is tombstoned there, and the other device
 *      pulls the tombstone into its own rows instead of keeping the workout.
 *
 * Run it with `npm run test:e2e:sync`, which starts the stand-in server and a
 * throwaway Postgres. Without those two settings it skips, so the plain Playwright
 * job (which has neither) stays green.
 */

test.skip(SKIP, 'needs the local stack: npm run test:e2e:sync');
test.describe.configure({ mode: 'serial' });

/* Both devices sign in through Settings as the same account: the session comes from
 * the Auth server this run started, and the app is the only reader of it. */
const device = (browser: Browser, name: string) => deviceWithAccount(browser, name, 'a');

/** The rows are read as the database owner, so this is what the server holds, not what one device can see. */
async function serverSessions(): Promise<{ id: string; name: string; sets: number }[]> {
    return withDb(async (client) => {
        const rows = await client.query(`
            select s.id, s.name, count(t.id)::int as sets
              from public.workout_sessions s
              left join public.workout_entries e on e.session_id = s.id
              left join public.workout_sets t on t.entry_id = e.id and t.deleted_at is null
             group by s.id, s.name
             order by s.started_at`);
        return rows.rows;
    });
}

async function emptyAccount(): Promise<void> {
    await withDb((client) => client.query('truncate public.workout_sets, public.workout_entries, public.workout_sessions, public.op_ids'));
}

/** What is still waiting in this device's outbox, read from the app's own database. */
const outbox = outboxFor;

/** The delete the app queues for a session it has: the operation, put in this device's
 * own outbox, so the app's sync loop is what sends it. */
async function queueDelete(d: Device, rowId: string): Promise<void> {
    const name = await outboxName(d.page, d.userId);
    await d.page.evaluate(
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

/** The session row as the server holds it, tombstone included. */
async function serverSession(id: string): Promise<{ deleted_at: string | null; rev: number } | null> {
    return withDb(async (client) => {
        const rows = await client.query('select deleted_at, rev from public.workout_sessions where id = $1::uuid', [id]);
        return rows.rows[0] ?? null;
    });
}

/** The row this device stored for a session, read from the app's own local database. */
async function localRecord(d: Device, id: string): Promise<{ deleted_at?: string | null } | null> {
    const name = await outboxName(d.page, d.userId);
    return d.page.evaluate(
        async ({ name, rowId }) => {
            const db: IDBDatabase = await new Promise((resolve, reject) => {
                const req = indexedDB.open(name);
                req.onsuccess = () => resolve(req.result);
                req.onerror = () => reject(req.error);
            });
            const record = await new Promise<{ data?: { deleted_at?: string | null } } | undefined>((resolve, reject) => {
                const tx = db.transaction('records', 'readonly');
                const req = tx.objectStore('records').get(['workout_sessions', rowId]);
                req.onsuccess = () => resolve(req.result as { data?: { deleted_at?: string | null } } | undefined);
                req.onerror = () => reject(req.error);
            });
            db.close();
            return record?.data ?? null;
        },
        { name, rowId: id },
    );
}

/** How many sets the open session on this page has recorded on the device. */
async function doneSets(page: Page): Promise<number> {
    const active = (await readSnapshot(page))?.active;
    if (!active) return 0;
    return active.session.entries.flatMap((e) => e.sets).filter((s) => s.done).length;
}

/* One workout, logged the way the screen asks for it: quick start, the one primary
 * button, then the session's own summary. This is the helper all three checks below go
 * through, which is why each of them uploads exactly one session holding one set.
 *
 * The confirmation is a flash that clears itself after 1.2 s, so the wait here is the
 * set reaching the device, which is the fact the rest of the file depends on. A session
 * ended before its last set is closed from 'Session summary': on the last set the primary
 * itself reads Finish session and opens that sheet, and the sheet's own Finish session is
 * what closes and writes the session either way. */
async function logOneWorkout(page: Page): Promise<void> {
    await action(page, 'en', 'quickStart').click();
    await expect(page.locator('[data-gym="set"]'), 'the session screen is open').toBeVisible();
    await tap(page, 'en', 'logSet');
    await expect.poll(async () => doneSets(page), { timeout: 15_000 }).toBe(1);
    await tap(page, 'en', 'openSummary');
    await tapSheet(page, 'en', 'finishSession');
    await expect.poll(async () => (await readSnapshot(page))?.sessions.length ?? 0, { timeout: 15_000 }).toBe(1);
}

test('a workout logged on one device is on the other, and on its screen', async ({ browser }) => {
    await emptyAccount();
    const phone = await device(browser, 'phone');
    const laptop = await device(browser, 'laptop');
    try {
        await logOneWorkout(phone.page);

        /* The server has the session with its set: this is the upload, not a local write. */
        await expect.poll(async () => (await serverSessions()).length, { timeout: 30_000 }).toBe(1);
        const [onServer] = await serverSessions();
        expect(onServer.sets).toBe(1);
        expect((await outbox(phone)).pending).toBe(0);

        /* The other device pulls on load and shows it. */
        await laptop.page.reload();
        await appReady(laptop.page);
        await expect.poll(async () => (await readSnapshot(laptop.page))?.sessions.length ?? 0, { timeout: 30_000 }).toBe(1);

        const seen = await readSnapshot(laptop.page);
        expect(seen?.sessions[0].name).toBe(onServer.name);
        expect(seen?.sessions[0].entries[0].sets.filter((s) => s.done)).toHaveLength(1);

        /* On screen, not only in storage: the week's workout count on Today.
           The redesign replaced the three-up stats strip (.ld-stats3 .ld-stat) with
           the metrics grid (.gb-metrics .gb-metric), so the card is found by the
           label it carries rather than by its position in a block that no longer
           exists. The claim is the same: the count reads 1. */
        const stat = laptop.page.locator('.gb-metrics .gb-metric').filter({ hasText: 'Workouts done' }).first();
        await expect(stat.locator('.gb-metric-v')).toHaveText('1');
        await expect(stat.locator('.gb-metric-l')).toContainText('Workouts done');
    } finally {
        await phone.close();
        await laptop.close();
    }
});

test('a workout logged with no network goes up when the device reconnects', async ({ browser }) => {
    await emptyAccount();
    const phone = await device(browser, 'phone');
    const laptop = await device(browser, 'laptop');
    try {
        await phone.context.setOffline(true);
        await logOneWorkout(phone.page);

        /* Nothing reached the server, and the operation is still waiting rather than failed. */
        expect(await serverSessions()).toHaveLength(0);
        await expect.poll(async () => (await outbox(phone)).pending, { timeout: 15_000 }).toBe(1);
        expect((await outbox(phone)).failed).toBe(0);
        expect((await readSnapshot(phone.page))?.sessions).toHaveLength(1);

        /* Reconnect: the queue drains on its own, no reload. */
        await phone.context.setOffline(false);
        await expect.poll(async () => (await serverSessions()).length, { timeout: 60_000 }).toBe(1);
        expect((await outbox(phone)).pending).toBe(0);
        expect((await readSnapshot(phone.page))?.sessions).toHaveLength(1, 'one copy, not two');

        /* And the other device sees it. */
        await laptop.page.reload();
        await appReady(laptop.page);
        await expect.poll(async () => (await readSnapshot(laptop.page))?.sessions.length ?? 0, { timeout: 30_000 }).toBe(1);
    } finally {
        await phone.close();
        await laptop.close();
    }
});

test('a session deleted on one device is tombstoned there and pulled away on the other', async ({ browser }) => {
    await emptyAccount();
    const phone = await device(browser, 'phone');
    const laptop = await device(browser, 'laptop');
    try {
        await logOneWorkout(phone.page);
        await expect.poll(async () => (await serverSessions()).length, { timeout: 30_000 }).toBe(1);
        const [uploaded] = await serverSessions();

        /* Both devices have it before the delete, so the pull has something to remove. */
        await laptop.page.reload();
        await appReady(laptop.page);
        await expect.poll(async () => (await readSnapshot(laptop.page))?.sessions.length ?? 0, { timeout: 30_000 }).toBe(1);

        /* The delete the app queues for this session, sent by the phone's own sync loop. */
        await queueDelete(phone, uploaded.id);
        await expect.poll(async () => (await serverSession(uploaded.id))?.deleted_at ?? null, { timeout: 30_000 }).not.toBeNull();
        const tombstone = await serverSession(uploaded.id);
        expect(tombstone?.rev).toBe(2, 'a delete is one revision, and the row stays');
        expect(await serverSessions()).toHaveLength(1, 'the row is kept, not removed');

        /* The device that deleted it drops its own copy on the next pull. */
        await expect.poll(async () => (await readSnapshot(phone.page))?.sessions.length ?? 0, { timeout: 30_000 }).toBe(0);

        /* And the other device pulls the tombstone: gone from its rows, its snapshot and its screen. */
        await laptop.page.reload();
        await appReady(laptop.page);
        await expect.poll(async () => (await localRecord(laptop, uploaded.id))?.deleted_at ?? null, { timeout: 30_000 }).not.toBeNull();
        await expect.poll(async () => (await readSnapshot(laptop.page))?.sessions.length ?? 0, { timeout: 30_000 }).toBe(0);
        await expect(laptop.page.locator('.ld-stats3 .ld-stat').first().locator('.ld-stat-v')).toHaveText('0');
    } finally {
        await phone.close();
        await laptop.close();
    }
});
