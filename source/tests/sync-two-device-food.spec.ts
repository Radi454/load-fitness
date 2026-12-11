import { expect, test } from '@playwright/test';
import type { Browser, BrowserContext, Page } from '@playwright/test';
import { appReady, emptySnapshot, seed } from './load-helpers';
import { addFromLabel, nutritionDbNames } from './nutrition-helpers';
import { BASE_URL, ENV, SKIP, SYNC_URL, USER, withDb } from './sync-helpers';

/* A meal logged on one device, seen on the other (11 December 2026).
 *
 * The three things the person asked for by name: a meal logged with no network
 * reaches a second device exactly once, on the same day and with the same amount;
 * the same account can then edit it and delete it and the other device follows;
 * and a different account cannot see it at all.
 *
 * Every check reads the real thing. The server rows are read from Postgres as the
 * database owner, the device's copy is read from its own nutrition database, and
 * the day and the amount are compared, not just the number of rows.
 *
 * The isolation check asks the API with the other account's token, so it proves
 * what the server hands out, not only what one device chose to show. What it does
 * not prove: that the token belongs to that account. The stand-in server
 * (scripts/sync-server.mjs) reads the bearer token as the user id and checks no
 * signature, exactly as it says at the top of that file. Row level security is the
 * boundary these checks exercise; sign-in is not.
 */

const USER_B = '22222222-2222-2222-2222-222222222222';

/* Both devices sit in one timezone, deliberately not UTC. A meal logged at 11pm
 * belongs to the day the person ate it, so the day the server stores has to be the
 * browser's local day; if the app ever wrote a UTC day instead, the two would
 * disagree. The zone is picked so that it always differs from UTC's date at the
 * moment the suite runs: twelve hours west of UTC before noon UTC, fourteen east
 * after it. */
const ZONE = new Date().getUTCHours() < 12 ? 'Etc/GMT+12' : 'Pacific/Kiritimati';

test.skip(SKIP, 'needs the stand-in server: npm run test:e2e:sync');
test.describe.configure({ mode: 'serial' });

/** A device signed in as `user`: its own profile, its own databases, its own outbox. */
async function deviceAs(browser: Browser, name: string, user: string): Promise<{ context: BrowserContext; page: Page }> {
    const context = await browser.newContext({
        baseURL: BASE_URL,
        viewport: { width: 390, height: 844 },
        timezoneId: ZONE,
    });
    await context.addInitScript(
        ({ key, config }) => localStorage.setItem(key, JSON.stringify(config)),
        {
            key: 'load.sync.config',
            config: { url: SYNC_URL, anonKey: 'test-anon-key', token: user, userId: user, env: ENV },
        },
    );
    const page = await context.newPage();
    page.on('pageerror', (err) => console.log(`[${name}] page error: ${err.message}`));
    await seed(page, emptySnapshot());
    return { context, page };
}

/** The nutrition database this profile actually has, whatever suffix the build uses. */
async function nutritionName(page: Page): Promise<string | null> {
    const names = await nutritionDbNames(page);
    return names[0] ?? null;
}

type LocalMeal = { id: string; date: string; amount: number; unit: string; meal: string };

/** The meals this device holds, read from its own nutrition database. */
async function localMeals(page: Page): Promise<LocalMeal[]> {
    const name = await nutritionName(page);
    if (!name) return [];
    return page.evaluate(async (dbName) => {
        const db: IDBDatabase = await new Promise((resolve, reject) => {
            const req = indexedDB.open(dbName);
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
        });
        const rows = await new Promise<Record<string, unknown>[]>((resolve, reject) => {
            const tx = db.transaction('entries', 'readonly');
            const req = tx.objectStore('entries').getAll();
            req.onsuccess = () => resolve(req.result as Record<string, unknown>[]);
            req.onerror = () => reject(req.error);
        });
        db.close();
        return rows.map((raw) => {
            const entry = raw as unknown as {
                id: string; date: string; meal: string; resolved: { amount: number; unit: string };
            };
            return { id: entry.id, date: entry.date, amount: entry.resolved.amount, unit: entry.resolved.unit, meal: entry.meal };
        });
    }, name);
}

/** What is waiting in this device's food outbox. */
async function foodOutbox(page: Page): Promise<{ pending: number; failed: number; errors: string[] }> {
    const name = await nutritionName(page);
    if (!name) return { pending: 0, failed: 0, errors: [] };
    return page.evaluate(async (dbName) => {
        const db: IDBDatabase = await new Promise((resolve, reject) => {
            const req = indexedDB.open(dbName);
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
        });
        const rows = await new Promise<{ state: string; last_error: string | null }[]>((resolve, reject) => {
            const tx = db.transaction('outbox', 'readonly');
            const req = tx.objectStore('outbox').getAll();
            req.onsuccess = () => resolve(req.result as { state: string; last_error: string | null }[]);
            req.onerror = () => reject(req.error);
        });
        db.close();
        return {
            pending: rows.filter((row) => row.state === 'pending').length,
            failed: rows.filter((row) => row.state === 'failed').length,
            errors: rows.map((row) => row.last_error).filter((e): e is string => !!e),
        };
    }, name);
}

type ServerMeal = { id: string; day: string; amount: number; unit: string; deleted_at: string | null; rev: number };

/** The rows the server holds, read as the database owner. */
async function serverMeals(): Promise<ServerMeal[]> {
    return withDb(async (client) => {
        const rows = await client.query(`
            select id, to_char(log_date, 'YYYY-MM-DD') as day,
                   (resolved ->> 'amount')::float8 as amount,
                   resolved ->> 'unit' as unit,
                   deleted_at, rev
              from public.nutrition_entries
             order by created_at`);
        /* pg hands numeric back as text; the amount is a number everywhere else. */
        return rows.rows.map((row) => ({ ...row, amount: Number(row.amount), rev: Number(row.rev) })) as ServerMeal[];
    });
}

async function opCount(): Promise<number> {
    return withDb(async (client) => (await client.query('select count(*)::int as c from public.op_ids')).rows[0].c as number);
}

/** A fresh account on the server: nothing in the food tables, no operations recorded. */
async function emptyFoodAccount(): Promise<void> {
    await withDb((client) => client.query(`
        truncate public.nutrition_entries, public.nutrition_targets, public.op_ids`));
}

/** The browser's own local day, and the UTC one, for the same instant. */
async function days(page: Page): Promise<{ local: string; utc: string }> {
    return page.evaluate(() => {
        const now = new Date();
        const two = (n: number) => String(n).padStart(2, '0');
        const local = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
        const utc = `${now.getUTCFullYear()}-${two(now.getUTCMonth() + 1)}-${two(now.getUTCDate())}`;
        return { local, utc };
    });
}

test('a meal logged with no network reaches the second device once, on the same day and with the same amount', async ({ browser }) => {
    test.setTimeout(180_000);
    await emptyFoodAccount();
    const phone = await deviceAs(browser, 'phone', USER);
    const laptop = await deviceAs(browser, 'laptop', USER);
    try {
        const { local: day, utc } = await days(phone.page);
        expect(day).not.toBe(utc, 'the run is outside the window where this test would prove nothing');

        /* No network: the meal is logged, and nothing leaves the device. */
        await phone.context.setOffline(true);
        await addFromLabel(phone.page, { name: 'Test yogurt', amount: '200', kcal: '629' });

        expect(await serverMeals()).toHaveLength(0);
        await expect.poll(async () => (await foodOutbox(phone.page)).pending, { timeout: 15_000 }).toBe(1);
        expect((await foodOutbox(phone.page)).failed).toBe(0, 'a meal logged with no signal waits, it is not refused');

        const onDevice = await localMeals(phone.page);
        expect(onDevice).toHaveLength(1);
        expect(onDevice[0].date).toBe(day);
        expect(onDevice[0].amount).toBe(200);

        /* Reconnect: the queue drains on its own, without a reload. */
        await phone.context.setOffline(false);
        await expect.poll(async () => (await serverMeals()).length, { timeout: 60_000 }).toBe(1);
        await expect.poll(async () => (await foodOutbox(phone.page)).pending, { timeout: 30_000 }).toBe(0);

        const [uploaded] = await serverMeals();
        expect(uploaded.day).toBe(day, 'the day it was logged on, not a UTC slice of it');
        expect(uploaded.amount).toBe(200);
        expect(uploaded.unit).toBe('g');
        expect(uploaded.deleted_at).toBeNull();
        expect(await serverMeals()).toHaveLength(1, 'one row, not two');
        expect(await opCount()).toBe(1, 'one operation, sent once');
        expect(await localMeals(phone.page)).toHaveLength(1, 'one copy on the device that logged it');

        /* The other device: it pulls on load, and the meal is there once. */
        await laptop.page.reload();
        await appReady(laptop.page);
        await expect.poll(async () => (await localMeals(laptop.page)).length, { timeout: 30_000 }).toBe(1);

        const onLaptop = await localMeals(laptop.page);
        expect(onLaptop[0].id).toBe(uploaded.id, 'the same record, not a second one');
        expect(onLaptop[0].date).toBe(day, 'the same day');
        expect(onLaptop[0].amount).toBe(200, 'the same amount');

        /* And on the screen, not only in storage. */
        await laptop.page.goto('#nutrition');
        await appReady(laptop.page);
        await expect(laptop.page.locator('.ld-nt-num', { hasText: '629' }).first()).toBeVisible({ timeout: 15_000 });
    } finally {
        await phone.context.close();
        await laptop.context.close();
    }
});

test('the same account receives an edit and a delete of that meal', async ({ browser }) => {
    test.setTimeout(180_000);
    await emptyFoodAccount();
    const phone = await deviceAs(browser, 'phone', USER);
    const laptop = await deviceAs(browser, 'laptop', USER);
    try {
        await addFromLabel(phone.page, { name: 'Test yogurt', amount: '200', kcal: '629' });
        await expect.poll(async () => (await serverMeals()).length, { timeout: 60_000 }).toBe(1);

        /* Both devices hold it before the edit, so the pull has something to change. */
        await laptop.page.reload();
        await appReady(laptop.page);
        await expect.poll(async () => (await localMeals(laptop.page)).length, { timeout: 30_000 }).toBe(1);
        const day = (await localMeals(laptop.page))[0].date;

        /* Edit the amount on the phone, through the meal's own quantity sheet. */
        await phone.page.goto('#nutrition');
        await appReady(phone.page);
        await phone.page.getByRole('button', { name: 'Quantity' }).first().click();
        await phone.page.getByRole('button', { name: /Tap to type/ }).first().click();
        const amount = phone.page.getByRole('textbox', { name: 'How much did you eat?' });
        await amount.fill('300');
        await amount.press('Enter');
        await expect(phone.page.getByRole('button', { name: /Tap to type/ }).first()).toBeVisible();
        await phone.page.getByRole('button', { name: 'Save the quantity' }).click();

        await expect.poll(async () => (await serverMeals())[0]?.amount ?? 0, { timeout: 60_000 }).toBe(300);
        const [edited] = await serverMeals();
        expect(edited.rev).toBe(2, 'an edit is one revision, not a new meal');
        expect(edited.day).toBe(day, 'and it stays on the same day');
        expect(await serverMeals()).toHaveLength(1);

        await laptop.page.reload();
        await appReady(laptop.page);
        await expect.poll(async () => (await localMeals(laptop.page))[0]?.amount ?? 0, { timeout: 30_000 }).toBe(300);

        /* Delete it on the phone: the row stays as a tombstone, the other device drops it. */
        await phone.page.goto('#nutrition');
        await appReady(phone.page);
        await phone.page.getByRole('button', { name: /^Delete/ }).first().click();
        await expect.poll(async () => (await serverMeals())[0]?.deleted_at ?? null, { timeout: 60_000 }).not.toBeNull();
        expect(await serverMeals()).toHaveLength(1, 'the row is kept, with its tombstone');
        await expect.poll(async () => (await localMeals(phone.page)).length, { timeout: 30_000 }).toBe(0);

        await laptop.page.reload();
        await appReady(laptop.page);
        await expect.poll(async () => (await localMeals(laptop.page)).length, { timeout: 30_000 }).toBe(0);
        await laptop.page.goto('#nutrition');
        await appReady(laptop.page);
        await expect(laptop.page.getByRole('button', { name: /^(Add food|Add your first meal)$/ }).first()).toBeVisible({ timeout: 15_000 });
    } finally {
        await phone.context.close();
        await laptop.context.close();
    }
});

test('a different account cannot see the meal at all', async ({ browser }) => {
    test.setTimeout(180_000);
    await emptyFoodAccount();
    const phone = await deviceAs(browser, 'phone', USER);
    const other = await deviceAs(browser, 'other', USER_B);
    try {
        await addFromLabel(phone.page, { name: 'Test yogurt', amount: '200', kcal: '629' });
        await expect.poll(async () => (await serverMeals()).length, { timeout: 60_000 }).toBe(1);

        /* The other account's device: nothing arrives, on the screen or in storage. */
        await other.page.reload();
        await appReady(other.page);
        await other.page.goto('#nutrition');
        await appReady(other.page);
        await expect(other.page.getByRole('button', { name: /^(Add food|Add your first meal)$/ }).first()).toBeVisible({ timeout: 15_000 });
        await other.page.waitForTimeout(2000);
        expect(await localMeals(other.page)).toHaveLength(0);

        /* And the server hands it nothing: the pull's own query, with that
           account's token, comes back empty. */
        const pulled = await other.page.evaluate(async ({ url, token }) => {
            const res = await fetch(`${url}/rest/v1/nutrition_entries?select=*&sync_xid=gte.0`, {
                headers: { apikey: 'test-anon-key', authorization: `Bearer ${token}` },
            });
            const body = await res.json();
            return { status: res.status, rows: Array.isArray(body) ? body.length : -1 };
        }, { url: SYNC_URL as string, token: USER_B });
        expect(pulled.status).toBe(200);
        expect(pulled.rows).toBe(0, 'row level security handed another account the meal');

        /* The owner still has it, on the server and on the device. */
        expect(await serverMeals()).toHaveLength(1);
        expect((await localMeals(phone.page))[0].amount).toBe(200);
    } finally {
        await phone.context.close();
        await other.context.close();
    }
});
