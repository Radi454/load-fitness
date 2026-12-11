import { expect } from '@playwright/test';
import type { Browser, BrowserContext, Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { Client } from 'pg';
import { emptySnapshot, readSnapshot, resolveDbName, seed } from './load-helpers';
import type { Snapshot } from './load-helpers';

/* The harness the two-device specs share: two browser contexts that share nothing
 * but the server, and the reads that prove what the server actually holds.
 *
 * Run them with `npm run test:e2e:sync`. That script starts the real stack the
 * auth-isolation job already uses (the supabase/auth server, PostgREST and
 * PostgreSQL behind one gateway), creates two accounts, and writes the fixture this
 * file reads. Without it every spec that imports this file skips, so the plain
 * Playwright job stays green.
 *
 * Nothing here seeds a session into the app. Each device signs in through Settings
 * with the app's own client, against the Auth server, exactly as a person does, so
 * the app is the only reader of the session.
 */

export const STACK_URL = process.env.LOAD_STACK_URL;
export const STACK_ANON_KEY = process.env.LOAD_STACK_ANON_KEY;
export const DATABASE_URL = process.env.LOAD_SYNC_DATABASE_URL;
export const BASE_URL = process.env.LOAD_BASE_URL || 'http://127.0.0.1:8080/';
export const SKIP = !STACK_URL || !STACK_ANON_KEY || !DATABASE_URL
    ? 'needs the local stack: npm run test:e2e:sync'
    : false;

export type AccountName = 'a' | 'b';
export type Account = { email: string; password: string; userId: string };

/** The accounts this run's stack created, from the fixture e2e-sync.mjs points at. */
export function account(who: AccountName): Account {
    const file = process.env.LOAD_STACK_ACCOUNTS;
    if (!file) throw new Error('LOAD_STACK_ACCOUNTS is not set: run these specs through npm run test:e2e:sync');
    const fixture = JSON.parse(readFileSync(file, 'utf8'));
    const found = fixture.accounts?.[who];
    if (!found?.email || !found?.password || !found?.userId) throw new Error(`no account "${who}" in ${file}`);
    return found;
}

/** Settings, then the Sync card: the server, then the email and the password. */
export async function signIn(page: Page, who: AccountName): Promise<string> {
    const { email, password, userId } = account(who);
    await page.goto(BASE_URL);
    await page.locator('button.ld-mast-settings').click();
    const card = page.locator('.ld-card', { has: page.locator('.ld-card-h', { hasText: 'Sync' }) });
    await expect(card).toBeVisible();

    const saveServer = card.getByRole('button', { name: 'Use this server' });
    if (await saveServer.count()) {
        const inputs = card.locator('input.ld-input');
        await inputs.nth(0).fill(STACK_URL as string);
        await inputs.nth(1).fill(STACK_ANON_KEY as string);
        await saveServer.click();
    }

    await card.locator('input[type="email"]').fill(email);
    await card.locator('input[type="password"]').fill(password);
    await card.getByRole('button', { name: 'Sign in', exact: true }).click();
    /* The card says who it is only once the session the Auth server issued is in
       hand, so this waits on the session rather than on a timer. */
    await expect(card.getByText('Signed in as')).toBeVisible({ timeout: 45_000 });

    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('load.sync.session') || '{}'));
    expect(stored.userId).toBe(userId);
    /* Back to the screen the person lands on: signing in is a detour through
       Settings, not a new home. */
    await page.locator('.ld-tab').first().click();
    await expect(page.getByRole('button', { name: 'Quick start' })).toBeVisible({ timeout: 20_000 });
    return userId;
}

export type Device = { context: BrowserContext; page: Page; userId: string; close: () => Promise<void> };

export async function device(
    browser: Browser,
    name: string,
    who: AccountName = 'a',
    options: { timezoneId?: string } = {},
): Promise<Device> {
    const context = await browser.newContext({ baseURL: BASE_URL, viewport: { width: 390, height: 844 }, ...options });
    const page = await context.newPage();
    page.on('pageerror', (err) => console.log(`[${name}] page error: ${err.message}`));
    await seed(page, emptySnapshot());
    const userId = await signIn(page, who);
    return { context, page, userId, close: () => context.close() };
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

/** The database the app keeps this account's queue in, found by the account id the
 *  app itself wrote and by the store it holds, so the name is not a second copy of
 *  the naming rule and the account's device database is not mistaken for it. */
export async function outboxName(page: Page, userId: string): Promise<string> {
    const name = await page.evaluate(async (id) => {
        const all = await indexedDB.databases();
        const candidates = all.map((d) => d.name || '').filter((n) => n.startsWith('load-') && n.endsWith(`-${id}`));
        for (const candidate of candidates) {
            const db: IDBDatabase = await new Promise((resolve, reject) => {
                const req = indexedDB.open(candidate);
                req.onsuccess = () => resolve(req.result);
                req.onerror = () => reject(req.error);
            });
            const has = db.objectStoreNames.contains('outbox');
            db.close();
            if (has) return candidate;
        }
        return null;
    }, userId);
    if (!name) throw new Error(`no sync database for ${userId} on this device`);
    return name;
}

/** What is still waiting in this device's outbox, read from the app's own database. */
export async function outbox(d: Device): Promise<{ pending: number; failed: number }> {
    const page = d.page;
    const name = await outboxName(page, d.userId);
    return page.evaluate(async (dbName) => {
        const db: IDBDatabase = await new Promise((resolve, reject) => {
            const req = indexedDB.open(dbName);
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
    }, name);
}

/** The database the app is reading from right now: the device's own before anyone
 *  signs in, the account's after. Read once per state, so a check can name the screen
 *  it means instead of guessing which database the app has open. */
export async function deviceDbName(page: Page): Promise<string> {
    return resolveDbName(page);
}

/** The snapshot in one named database, for reading a screen's data while the app is
 *  showing another screen's. readSnapshot() resolves the name at call time, which is
 *  the wrong database as soon as a sign-in has moved the app to another one. */
export async function snapshotIn(page: Page, dbName: string): Promise<Snapshot | null> {
    return page.evaluate(
        async ({ name, store, key }) => {
            if (!(await indexedDB.databases()).some((d) => d.name === name)) return null;
            const db: IDBDatabase = await new Promise((resolve, reject) => {
                const req = indexedDB.open(name, 1);
                req.onsuccess = () => resolve(req.result);
                req.onerror = () => reject(req.error);
            });
            const value = await new Promise<unknown>((resolve, reject) => {
                const tx = db.transaction(store, 'readonly');
                const req = tx.objectStore(store).get(key);
                req.onsuccess = () => resolve(req.result ?? null);
                req.onerror = () => reject(req.error);
            });
            db.close();
            return value as Snapshot | null;
        },
        { name: dbName, store: 'state', key: 'snapshot' },
    );
}

/** Starts a workout and logs one set without finishing it: the open workout the
 *  guide's screen-ownership line is about. */
export async function startWorkoutAndLogSet(page: Page): Promise<void> {
    await page.getByRole('button', { name: 'Quick start' }).click();
    await expect(page.locator('.ld-session-main')).toBeVisible();
    await page.getByRole('button', { name: 'Log set' }).click();
    await expect(page.getByText('Set saved.')).toBeVisible();
}

/** Settings, then the same Sync card signIn uses, then Sign out - the control the app
 *  offers at SyncAccount.tsx:93, which clears the session and returns the device to
 *  its own data (store.tsx:444). No storage is touched from here. */
export async function signOut(page: Page): Promise<void> {
    await page.locator('button.ld-mast-settings').click();
    const card = page.locator('.ld-card', { has: page.locator('.ld-card-h', { hasText: 'Sync' }) });
    await expect(card).toBeVisible();
    await card.getByRole('button', { name: 'Sign out' }).click();
    await page.locator('.ld-tab').first().click();
    await expect(page.getByRole('button', { name: 'Quick start' })).toBeVisible({ timeout: 20_000 });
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
