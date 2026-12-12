import { expect } from '@playwright/test';
import type { Browser, BrowserContext, Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { Client } from 'pg';
import { emptySnapshot, readSnapshot, resolveDbName, seed } from './load-helpers';
import { action, tap, tapSheet } from './gym-helpers';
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
    await page.goto(BASE_URL);
    return signInHere(page, who);
}

/** The same sign-in on the page as it stands, with no navigation. That is how a
 *  person switches accounts, and a reload would cancel whatever is still in the air,
 *  which is exactly what the account-switch checks are about. */
export async function signInHere(page: Page, who: AccountName): Promise<string> {
    const { email, password, userId } = account(who);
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

/** The meals the server holds, read as the database owner: the whole table, every
 *  account's rows, so "one row" means one row and not one row this device can see. */
export async function serverMeals(): Promise<{ id: string; day: string; deleted_at: string | null }[]> {
    return withDb(async (client) => {
        const rows = await client.query(`
            select id, to_char(log_date, 'YYYY-MM-DD') as day, deleted_at
              from public.nutrition_entries
             order by created_at`);
        return rows.rows as { id: string; day: string; deleted_at: string | null }[];
    });
}

/** The access token the app itself stored for the account signed in on this page. */
export async function sessionToken(page: Page): Promise<string> {
    const token = await page.evaluate(() => JSON.parse(localStorage.getItem('load.sync.session') || '{}').accessToken);
    if (!token) throw new Error('this page has no session: sign in first');
    return token;
}

/** Ask the API as the account signed in on this page, with the token that account's
 *  own session carries, and count the rows it answers with. A 200 with zero rows is
 *  row level security refusing under a token the server issued; an error body is
 *  reported as -1 so it cannot pass as zero rows. */
export async function apiRows(page: Page, path: string): Promise<{ status: number; rows: number }> {
    const token = await sessionToken(page);
    return page.evaluate(async ({ url, key, token: bearer, path: query }) => {
        const res = await fetch(`${url}${query}`, { headers: { apikey: key as string, authorization: `Bearer ${bearer}` } });
        const body = await res.json();
        return { status: res.status, rows: Array.isArray(body) ? body.length : -1 };
    }, { url: STACK_URL as string, key: STACK_ANON_KEY, token, path });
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

/** What is still waiting in the queue database of one account, found by the account id
 *  the app wrote. Works whoever is signed in now, which is what makes "A's queue did
 *  not drain while B was signed in" checkable. */
export async function outboxOf(page: Page, userId: string): Promise<{ pending: number; failed: number }> {
    return countOutbox(page, await outboxName(page, userId));
}

async function countOutbox(page: Page, dbName: string): Promise<{ pending: number; failed: number }> {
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
    }, dbName);
}

/** What is still waiting in this device's outbox, read from the app's own database. */
export async function outbox(d: Device): Promise<{ pending: number; failed: number }> {
    return outboxOf(d.page, d.userId);
}

/** The database the app is reading from right now: the device's own before anyone
 *  signs in, the account's after. Read once per state, so a check can name the screen
 *  it means instead of guessing which database the app has open. */
export async function deviceDbName(page: Page): Promise<string> {
    return resolveDbName(page);
}

/** The device database of one account on this profile, if the app has opened it.
 *  Two accounts' database names are the same length, so the longest-name rule cannot
 *  tell them apart: a check that means one account has to name it. */
export async function deviceDbFor(page: Page, userId: string): Promise<string | null> {
    const names = await page.evaluate(async () => {
        const list = indexedDB.databases ? await indexedDB.databases() : [];
        return list.map((d) => d.name || '').filter((name) => name.indexOf('load-db') === 0);
    });
    return names.find((name) => name.endsWith(`-${userId}`)) ?? null;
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

/** How many sets the open session on this page has recorded on the device. */
async function doneSets(page: Page): Promise<number> {
    const active = (await readSnapshot(page))?.active;
    if (!active) return 0;
    return active.session.entries.flatMap((e) => e.sets).filter((s) => s.done).length;
}

/** Starts a workout and logs one set without finishing it: the open workout the
 *  guide's screen-ownership line is about.
 *
 *  The path is the gym screen's own, named once in tests/gym-helpers.ts: quick start,
 *  then the session's one primary button. The confirmation is a flash that clears
 *  itself after 1.2 s, so the wait is the set reaching the device, which is the fact
 *  every caller of this helper depends on. */
export async function startWorkoutAndLogSet(page: Page): Promise<void> {
    await action(page, 'en', 'quickStart').click();
    await expect(page.locator('[data-gym="set"]'), 'the session screen is open').toBeVisible();
    await tap(page, 'en', 'logSet');
    await expect.poll(async () => doneSets(page), { timeout: 15_000 }).toBe(1);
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

/** One workout, logged and closed the way the screen asks for it: the set, then the
 *  session closed from its own summary sheet, whose own Finish session is what writes
 *  it. A session ended before its last set is closed from 'Session summary'; on the
 *  last set the primary itself reads Finish session and opens that sheet. */
export async function logOneWorkout(page: Page): Promise<void> {
    await startWorkoutAndLogSet(page);
    await tap(page, 'en', 'openSummary');
    await tapSheet(page, 'en', 'finishSession');
    await expect.poll(async () => (await readSnapshot(page))?.sessions.length ?? 0, { timeout: 15_000 }).toBe(1);
}
