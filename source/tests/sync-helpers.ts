import { expect } from '@playwright/test';
import type { Browser, BrowserContext, Page } from '@playwright/test';
import { Client } from 'pg';
import { emptySnapshot, readSnapshot, seed } from './load-helpers';

/* The harness both two-device specs share: two browser contexts that share nothing
 * but the server, and the reads that prove what the server actually holds.
 *
 * Run them with `npm run test:e2e:sync`, which starts the stand-in server and a
 * throwaway Postgres. Without those two settings every spec that imports this file
 * skips, so the plain Playwright job stays green.
 */

export const SYNC_URL = process.env.LOAD_SYNC_URL;
export const DATABASE_URL = process.env.LOAD_SYNC_DATABASE_URL;
export const BASE_URL = process.env.LOAD_BASE_URL || 'http://127.0.0.1:8080/';
export const USER = '11111111-1111-1111-1111-111111111111';
export const ENV = 'test';
export const SKIP = !SYNC_URL || !DATABASE_URL
    ? 'needs the stand-in server: npm run test:e2e:sync'
    : false;

export type Device = { context: BrowserContext; page: Page; close: () => Promise<void> };

export async function device(browser: Browser, name: string): Promise<Device> {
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

export async function withDb<T>(run: (client: Client) => Promise<T>): Promise<T> {
    const client = new Client({ connectionString: DATABASE_URL });
    await client.connect();
    try {
        return await run(client);
    } finally {
        await client.end();
    }
}

/** The rows are read as the database owner, so this is what the server holds, not what one device can see. */
export async function serverSessions(): Promise<{ id: string; name: string; sets: number }[]> {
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

export async function emptyAccount(): Promise<void> {
    await withDb((client) => client.query('truncate public.workout_sets, public.workout_entries, public.workout_sessions, public.op_ids'));
}

/** What is still waiting in this device's outbox, read from the app's own database. */
export async function outbox(page: Page): Promise<{ pending: number; failed: number }> {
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

export async function logOneWorkout(page: Page): Promise<void> {
    await page.getByRole('button', { name: 'Quick start' }).click();
    await expect(page.locator('.ld-session-main')).toBeVisible();
    await page.getByRole('button', { name: 'Log set' }).click();
    await expect(page.getByText('Set saved.')).toBeVisible();
    await page.getByRole('button', { name: 'Finish', exact: true }).first().click();
    await page.getByRole('button', { name: 'Finish workout' }).click();
    await expect.poll(async () => (await readSnapshot(page))?.sessions.length ?? 0, { timeout: 15_000 }).toBe(1);
}
