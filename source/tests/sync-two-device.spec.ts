import { randomUUID } from 'node:crypto';
import { test, expect } from '@playwright/test';
import type { Browser, BrowserContext, Page } from '@playwright/test';
import { Client } from 'pg';
import { appReady, emptySnapshot, readSnapshot, seed } from './load-helpers';

/* Two devices, one database.
 *
 * Each device is its own browser context: its own IndexedDB, its own outbox, its
 * own cookie jar. They share exactly one thing, the server, which is what a phone
 * and a laptop share. The account is the seeded test account, so the rows both
 * devices read belong to the same person.
 *
 * What the two checks pin:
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

const SYNC_URL = process.env.LOAD_SYNC_URL;
const DATABASE_URL = process.env.LOAD_SYNC_DATABASE_URL;
const BASE_URL = process.env.LOAD_BASE_URL || 'http://127.0.0.1:8080/';
const USER = '11111111-1111-1111-1111-111111111111';
const ENV = 'test';

test.skip(!SYNC_URL || !DATABASE_URL, 'needs the stand-in server: npm run test:e2e:sync');
test.describe.configure({ mode: 'serial' });

type Device = { context: BrowserContext; page: Page; close: () => Promise<void> };

async function device(browser: Browser, name: string): Promise<Device> {
    const context = await browser.newContext({ baseURL: BASE_URL, viewport: { width: 390, height: 844 } });
    await context.addInitScript(
        ({ key, config }) => localStorage.setItem(key, JSON.stringify(config)),
        {
            key: 'load.sync.config',
            config: { url: SYNC_URL, anonKey: 'test-anon-key', token: USER, userId: USER, env: ENV },
        },
    );
    const page = await context.newPage();
    page.on('pageerror', (err) => console.log(`[${name}] page error: ${err.message}`));
    await seed(page, emptySnapshot());
    return { context, page, close: () => context.close() };
}

async function withDb<T>(run: (client: Client) => Promise<T>): Promise<T> {
    const client = new Client({ connectionString: DATABASE_URL });
    await client.connect();
    try {
        return await run(client);
    } finally {
        await client.end();
    }
}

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
async function outbox(page: Page): Promise<{ pending: number; failed: number }> {
    return page.evaluate(async (name) => {
        const db: IDBDatabase = await new Promise((resolve, reject) => {
            const req = indexedDB.open(name);
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
        });
        const ops = await new Promise<{ state: string }[]>((resolve, reject) => {
            const tx = db.transaction('outbox', 'readonly');
            const req = tx.objectStore('outbox').getAll();
            req.onsuccess = () => resolve(req.result as { state: string }[]);
            req.onerror = () => reject(req.error);
        });
        db.close();
        return { pending: ops.filter((o) => o.state === 'pending').length, failed: ops.filter((o) => o.state === 'failed').length };
    }, `load-${ENV}-${USER}`);
}

/** The delete the app queues for a session it has: the operation, put in this device's
 * own outbox, so the app's sync loop is what sends it. */
async function queueDelete(page: Page, rowId: string): Promise<void> {
    await page.evaluate(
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
        { name: `load-${ENV}-${USER}`, id: rowId },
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
async function localRecord(page: Page, id: string): Promise<{ deleted_at?: string | null } | null> {
    return page.evaluate(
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
        { name: `load-${ENV}-${USER}`, rowId: id },
    );
}

async function logOneWorkout(page: Page): Promise<void> {
    await page.getByRole('button', { name: 'Quick start' }).click();
    await expect(page.locator('.ld-session-main')).toBeVisible();
    await page.getByRole('button', { name: 'Log set' }).click();
    await expect(page.getByText('Set saved.')).toBeVisible();
    await page.getByRole('button', { name: 'Finish', exact: true }).first().click();
    await page.getByRole('button', { name: 'Finish workout' }).click();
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
        expect((await outbox(phone.page)).pending).toBe(0);

        /* The other device pulls on load and shows it. */
        await laptop.page.reload();
        await appReady(laptop.page);
        await expect.poll(async () => (await readSnapshot(laptop.page))?.sessions.length ?? 0, { timeout: 30_000 }).toBe(1);

        const seen = await readSnapshot(laptop.page);
        expect(seen?.sessions[0].name).toBe(onServer.name);
        expect(seen?.sessions[0].entries[0].sets.filter((s) => s.done)).toHaveLength(1);

        /* On screen, not only in storage: the week's session count on Today. */
        const stat = laptop.page.locator('.ld-stats3 .ld-stat').first();
        await expect(stat.locator('.ld-stat-v')).toHaveText('1');
        await expect(stat.locator('.ld-stat-l')).toContainText('session');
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
        await expect.poll(async () => (await outbox(phone.page)).pending, { timeout: 15_000 }).toBe(1);
        expect((await outbox(phone.page)).failed).toBe(0);
        expect((await readSnapshot(phone.page))?.sessions).toHaveLength(1);

        /* Reconnect: the queue drains on its own, no reload. */
        await phone.context.setOffline(false);
        await expect.poll(async () => (await serverSessions()).length, { timeout: 60_000 }).toBe(1);
        expect((await outbox(phone.page)).pending).toBe(0);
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
        await queueDelete(phone.page, uploaded.id);
        await expect.poll(async () => (await serverSession(uploaded.id))?.deleted_at ?? null, { timeout: 30_000 }).not.toBeNull();
        const tombstone = await serverSession(uploaded.id);
        expect(tombstone?.rev).toBe(2, 'a delete is one revision, and the row stays');
        expect(await serverSessions()).toHaveLength(1, 'the row is kept, not removed');

        /* The device that deleted it drops its own copy on the next pull. */
        await expect.poll(async () => (await readSnapshot(phone.page))?.sessions.length ?? 0, { timeout: 30_000 }).toBe(0);

        /* And the other device pulls the tombstone: gone from its rows, its snapshot and its screen. */
        await laptop.page.reload();
        await appReady(laptop.page);
        await expect.poll(async () => (await localRecord(laptop.page, uploaded.id))?.deleted_at ?? null, { timeout: 30_000 }).not.toBeNull();
        await expect.poll(async () => (await readSnapshot(laptop.page))?.sessions.length ?? 0, { timeout: 30_000 }).toBe(0);
        await expect(laptop.page.locator('.ld-stats3 .ld-stat').first().locator('.ld-stat-v')).toHaveText('0');
    } finally {
        await phone.close();
        await laptop.close();
    }
});
