import { expect } from '@playwright/test';
import type { Browser, BrowserContext, Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { emptySnapshot, readSnapshot, resolveDbName, seed } from './load-helpers';
import { action, tap, tapSheet } from './gym-helpers';
import type { Snapshot } from './load-helpers';

/* The harness the two-device specs share: two browser contexts that share nothing
 * but the server, and the reads that prove what the server actually holds.
 *
 * Run them with `npm run test:e2e:sync` (the local stack) or
 * `npm run test:e2e:sync:hosted` (a project that is not on this machine). Either
 * way the run is configured: a sync run that is missing its configuration fails
 * loudly instead of skipping. A skip is not coverage, and twenty-three tests
 * reporting green while running none of themselves is worse than red.
 *
 * Nothing here seeds a session into the app. Each device signs in through Settings
 * with the app's own client, against the Auth server, exactly as a person does, so
 * the app is the only reader of the session.
 */

export const STACK_URL = process.env.LOAD_STACK_URL;
export const STACK_ANON_KEY = process.env.LOAD_STACK_ANON_KEY;
export const DATABASE_URL = process.env.LOAD_SYNC_DATABASE_URL;
export const BASE_URL = process.env.LOAD_BASE_URL || 'http://127.0.0.1:8080/';

/* The hosted mode. There is no database connection in it: every read of the server
 * goes through the project's own API as the signed-in account, so it needs no secret
 * beyond the two test accounts' passwords. */
export const API_ONLY = process.env.LOAD_SYNC_API_ONLY === '1';
export const HOSTED = process.env.LOAD_SYNC_HOSTED === '1' || API_ONLY;

/* What this run is missing, named, so the failure says what to set. */
const missing = [
    !STACK_URL && 'LOAD_STACK_URL',
    !STACK_ANON_KEY && 'LOAD_STACK_ANON_KEY',
    !DATABASE_URL && !API_ONLY && 'LOAD_SYNC_DATABASE_URL',
].filter(Boolean) as string[];

/* A sync run that was asked for and is not configured fails here, at import, rather
 * than skipping twenty-three tests and reporting a pass. The two ways to ask for one
 * are LOAD_SYNC_SPECS=1 (the runner naming these files) and LOAD_SYNC_HOSTED=1. */
if ((process.env.LOAD_SYNC_SPECS === '1' || HOSTED) && missing.length) {
    throw new Error(
        `the sync specs cannot run: ${missing.join(', ')} ${missing.length === 1 ? 'is' : 'are'} not set. `
        + 'Every test in these files would skip and this run would report success having covered nothing. '
        + 'Use npm run test:e2e:sync for the local stack, or npm run test:e2e:sync:hosted with '
        + 'LOAD_SYNC_URL, LOAD_SYNC_KEY, LOAD_SYNC_ACCOUNTS and LOAD_SYNC_API_ONLY=1 for a hosted project.',
    );
}

export const SKIP = missing.length ? 'needs the local stack: npm run test:e2e:sync' : false;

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

    /* The device has to point at the stack before anything is signed in, and from
       3118c74 a fresh device ships with the default public endpoint: the card opens
       ready to sign in, so the server is not something the card offers any more.
       The override lives in Settings, under "Advanced sync settings", which is
       where a person finds it and where this helper now goes. Whether that row is
       there is not something to branch on: a run that cannot reach it is a run that
       would sign the stack's throwaway accounts in against the public project and
       wait 45 s for a session that could never arrive, which is what the old branch
       on "Use this server" did. */
    const advanced = page.getByRole('button', { name: 'Advanced sync settings' });
    await expect(advanced, 'Settings offers the advanced sync section').toBeVisible();
    await advanced.click();
    const sheet = page.getByRole('dialog', { name: 'Advanced sync settings' });
    await expect(sheet, 'the advanced sync section is open').toBeVisible();

    const saveServer = sheet.getByRole('button', { name: 'Use this server' });
    await expect(saveServer, 'the server form is open').toBeVisible();
    const serverInputs = sheet.locator('label.ld-inline input');
    await expect(serverInputs, 'the form has the URL and the key').toHaveCount(2);
    await serverInputs.nth(0).fill(STACK_URL as string);
    await serverInputs.nth(1).fill(STACK_ANON_KEY as string);
    await expect(saveServer, 'a URL is enough to save the server').toBeEnabled();
    await saveServer.click();
    await expect(sheet, 'saving the server closes the section').toHaveCount(0);
    await expect(card, 'the sign-in card is back').toBeVisible();

    await card.locator('input[type="email"]').fill(email);
    await card.locator('input[type="password"]').fill(password);
    await card.getByRole('button', { name: 'Sign in', exact: true }).click();
    /* The card says who it is only once the session the Auth server issued is in
       hand, so this waits on the session rather than on a timer. */
    await expect(card.getByText('Signed in as')).toBeVisible({ timeout: 45_000 });

    const stored = await storedSession(page);
    expect(stored.userId).toBe(userId);
    /* Back to the screen the person lands on: signing in is a detour through
       Settings, not a new home. */
    await page.locator('.ld-tab').first().click();
    await expect(page.getByRole('button', { name: 'Quick start' })).toBeVisible({ timeout: 20_000 });
    return userId;
}

/** The session the app stored on this device, read by prefix: the key carries the
 *  build's storage suffix (`load.sync.session-preview` on the preview flavour), and a
 *  spec that hard-coded the production key read nothing at all on a preview run. */
export async function storedSession(page: Page): Promise<{ userId?: string; accessToken?: string }> {
    return page.evaluate(() => {
        const key = Object.keys(localStorage).find((k) => k.startsWith('load.sync.session'));
        return JSON.parse((key && localStorage.getItem(key)) || '{}');
    });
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
    if (API_ONLY) {
        throw new Error(
            'withDb cannot be used in the hosted mode: there is no database connection and there will not be one. '
            + 'Read the server through serverMeals(), serverSessions(), opCount() or apiRows(), which go through '
            + 'the project API as the signed-in account.',
        );
    }
    const client = new Client({ connectionString: DATABASE_URL });
    await client.connect();
    try {
        return await run(client);
    } finally {
        await client.end();
    }
}

/** A token for one of the fixture accounts, obtained the way the app obtains one, so
 *  the hosted mode can read the server as that account without a browser. */
const tokens = new Map<AccountName, string>();

export async function accountToken(who: AccountName): Promise<string> {
    const cached = tokens.get(who);
    if (cached) return cached;
    const { email, password } = account(who);
    const res = await fetch(`${STACK_URL}/auth/v1/token?grant_type=password`, {
        method: 'POST',
        headers: { apikey: STACK_ANON_KEY as string, 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
    });
    const body = await res.json().catch(() => null);
    if (!body?.access_token) throw new Error(`could not sign in account ${who}: ${res.status}`);
    tokens.set(who, body.access_token);
    return body.access_token;
}

/** A read of the server through the project API as one account. RLS decides what
 *  comes back, which is the point of doing it this way in the hosted mode. */
async function apiGet<T>(who: AccountName, path: string): Promise<T[]> {
    const token = await accountToken(who);
    const res = await fetch(`${STACK_URL}${path}`, {
        headers: { apikey: STACK_ANON_KEY as string, authorization: `Bearer ${token}` },
    });
    if (res.status !== 200) throw new Error(`${path} answered ${res.status}`);
    return res.json() as Promise<T[]>;
}

/** The same read for both fixture accounts, which is what "the whole table" means
 *  when there are only ever two accounts in a test run. */
async function apiGetBoth<T>(path: string): Promise<T[]> {
    const [a, b] = await Promise.all([apiGet<T>('a', path), apiGet<T>('b', path)]);
    return [...a, ...b];
}

/** The meals the server holds. Read as the database owner it is the whole table,
 *  every account's rows, so "one row" means one row and not one row this device can
 *  see. In the hosted mode there is no database connection: it is the same read made
 *  as both accounts through the API, which is the same set of rows. */
export async function serverMeals(): Promise<{ id: string; day: string; deleted_at: string | null }[]> {
    if (API_ONLY) {
        return apiGetBoth<{ id: string; day: string; deleted_at: string | null }>(
            '/rest/v1/nutrition_entries?select=id,day:log_date,deleted_at&order=created_at&deleted_at=is.null',
        );
    }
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
    const token = (await storedSession(page)).accessToken;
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

/** The interval plan a session row carries, as the server holds it. */
export async function serverSessionPlan(sessionId: string): Promise<{
    mode: string; work_sec: number | null; rest_sec: number | null;
    rounds_planned: number | null; round_template: string | null;
}> {
    if (API_ONLY) {
        const token = await accountToken('a');
        const res = await fetch(
            `${STACK_URL}/rest/v1/workout_sessions?select=mode,work_sec,rest_sec,rounds_planned,round_template&id=eq.${sessionId}`,
            { headers: { apikey: STACK_ANON_KEY as string, authorization: `Bearer ${token}` } },
        );
        if (res.status !== 200) throw new Error(`workout_sessions answered ${res.status}`);
        const [row] = (await res.json()) as { mode: string; work_sec: number | null; rest_sec: number | null; rounds_planned: number | null; round_template: string | null }[];
        if (!row) throw new Error(`no session row ${sessionId}`);
        return row;
    }
    return withDb(async (client) => {
        const rows = await client.query(
            'select mode, work_sec, rest_sec, rounds_planned, round_template from public.workout_sessions where id = $1::uuid',
            [sessionId],
        );
        const row = rows.rows[0];
        if (!row) throw new Error(`no session row ${sessionId}`);
        return row as { mode: string; work_sec: number | null; rest_sec: number | null; rounds_planned: number | null; round_template: string | null };
    });
}

/** The rounds the server holds for one session, in round order. An interval session's
 *  history is these rows: the session row alone says nothing about the workout. */
export async function serverRounds(sessionId: string): Promise<{
    n: number; started_at: number; finished_at: number; rest_ms: number | null; skipped: boolean;
}[]> {
    if (API_ONLY) {
        const token = await accountToken('a');
        const res = await fetch(
            `${STACK_URL}/rest/v1/workout_rounds?select=n,started_at,finished_at,rest_ms,skipped&session_id=eq.${sessionId}&order=n`,
            { headers: { apikey: STACK_ANON_KEY as string, authorization: `Bearer ${token}` } },
        );
        if (res.status !== 200) throw new Error(`workout_rounds answered ${res.status}`);
        return (await res.json()) as { n: number; started_at: number; finished_at: number; rest_ms: number | null; skipped: boolean }[];
    }
    return withDb(async (client) => {
        const rows = await client.query(
            'select n, started_at, finished_at, rest_ms, skipped from public.workout_rounds where session_id = $1::uuid order by n',
            [sessionId],
        );
        return rows.rows.map((r) => ({
            n: Number(r.n),
            started_at: Number(r.started_at),
            finished_at: Number(r.finished_at),
            rest_ms: r.rest_ms === null ? null : Number(r.rest_ms),
            skipped: r.skipped === true,
        }));
    });
}

/** The rows are read as the database owner, so this is what the server holds, not what one device can see. */
export async function serverSessions(): Promise<{ id: string; name: string; sets: number }[]> {
    if (API_ONLY) {
        /* PostgREST can count an embedded table, but the shape it returns is nested;
           counting here keeps this function's answer identical in both modes. */
        const [sessions, entries, sets] = await Promise.all([
            apiGetBoth<{ id: string; name: string }>('/rest/v1/workout_sessions?select=id,name&order=started_at&deleted_at=is.null'),
            apiGetBoth<{ id: string; session_id: string }>('/rest/v1/workout_entries?select=id,session_id'),
            apiGetBoth<{ entry_id: string }>('/rest/v1/workout_sets?select=entry_id&deleted_at=is.null'),
        ]);
        const sessionOf = new Map(entries.map((e) => [e.id, e.session_id]));
        const counts = new Map<string, number>();
        for (const set of sets) {
            const session = sessionOf.get(set.entry_id);
            if (session) counts.set(session, (counts.get(session) ?? 0) + 1);
        }
        return sessions.map((row) => ({ id: row.id, name: row.name, sets: counts.get(row.id) ?? 0 }));
    }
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

/** Calls a write function through the project API as one account. */
async function apiPost(who: AccountName, path: string, body: unknown): Promise<void> {
    const token = await accountToken(who);
    const res = await fetch(`${STACK_URL}${path}`, {
        method: 'POST',
        headers: { apikey: STACK_ANON_KEY as string, authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
    });
    if (res.status !== 200 && res.status !== 204) {
        throw new Error(`POST ${path} answered ${res.status}: ${(await res.text()).slice(0, 160)}`);
    }
}

/** Deletes rows through the API as their owner. Only the op-id ledger can be cleared
 *  this way: since 13 December 2026 a synced table has no DELETE privilege and no
 *  policy, because a row that leaves the table without a tombstone is invisible to
 *  every other device. The ledger is not a synced row, so it has nothing to lose. */
async function apiDelete(who: AccountName, path: string): Promise<void> {
    const token = await accountToken(who);
    const res = await fetch(`${STACK_URL}${path}`, {
        method: 'DELETE',
        headers: { apikey: STACK_ANON_KEY as string, authorization: `Bearer ${token}` },
    });
    if (res.status !== 204 && res.status !== 200) throw new Error(`DELETE ${path} answered ${res.status}`);
}

/** Empties the workout rows the way the app empties them: a delete per session
 *  through the operation function, which writes a tombstone. A direct DELETE is
 *  refused on purpose (13 December 2026), so a reset cannot remove the rows, and the
 *  reads above count a tombstoned row as gone, which is what the truncate below does
 *  in the local mode. */
async function tombstoneSessions(who: AccountName): Promise<void> {
    const rows = await apiGet<{ id: string }>(who, '/rest/v1/workout_sessions?select=id&deleted_at=is.null');
    for (const row of rows) {
        await apiPost(who, '/rest/v1/rpc/apply_session_op', { p_op: randomUUID(), p_kind: 'delete', p_session: { id: row.id } });
    }
}

/** The same for the food tables, which some specs clear on their own. */
async function tombstoneFood(who: AccountName): Promise<void> {
    const entries = await apiGet<{ id: string }>(who, '/rest/v1/nutrition_entries?select=id&deleted_at=is.null');
    for (const row of entries) {
        await apiPost(who, '/rest/v1/rpc/apply_food_op', { p_op: randomUUID(), p_kind: 'delete', p_entry: { id: row.id } });
    }
    const days = await apiGet<{ effective_date: string }>(who, '/rest/v1/nutrition_targets?select=effective_date');
    for (const row of days) {
        await apiPost(who, '/rest/v1/rpc/apply_target_op', { p_op: randomUUID(), p_kind: 'delete', p_target: { date: row.effective_date } });
    }
}

export async function emptyAccount(): Promise<void> {
    if (API_ONLY) {
        for (const who of ['a', 'b'] as AccountName[]) {
            const id = account(who).userId;
            await tombstoneSessions(who);
            await apiDelete(who, `/rest/v1/op_ids?user_id=eq.${id}`);
        }
        return;
    }
    /* Rounds come first: they reference the session, so a truncate that named the
       session without them would be refused by the foreign key. */
    await withDb((client) => client.query('truncate public.workout_rounds, public.workout_sets, public.workout_entries, public.workout_sessions, public.op_ids'));
}

/** The same for the food tables, which some specs clear on their own. */
export async function emptyFoodAccount(): Promise<void> {
    if (API_ONLY) {
        for (const who of ['a', 'b'] as AccountName[]) {
            const id = account(who).userId;
            await tombstoneFood(who);
            await apiDelete(who, `/rest/v1/op_ids?user_id=eq.${id}`);
        }
        return;
    }
    await withDb((client) => client.query('truncate public.nutrition_entries, public.nutrition_targets, public.op_ids'));
}

/** How many operations the server recorded, across both test accounts. */
export async function opCount(): Promise<number> {
    if (API_ONLY) {
        const rows = await apiGetBoth<{ op_id: string }>('/rest/v1/op_ids?select=op_id');
        return rows.length;
    }
    return withDb(async (client) => (await client.query('select count(*)::int as c from public.op_ids')).rows[0].c as number);
}

/** How many operations one account recorded. The sharpest ownership evidence there
 *  is: the write functions record the op id under the caller's uid. */
export async function opCountFor(who: AccountName): Promise<number> {
    if (API_ONLY) {
        const rows = await apiGet<{ op_id: string }>(who, '/rest/v1/op_ids?select=op_id');
        return rows.length;
    }
    return withDb(async (client) => {
        const rows = await client.query('select count(*)::int as c from public.op_ids where user_id = $1', [account(who).userId]);
        return rows.rows[0].c as number;
    });
}

/** One session's tombstone and revision, from whichever account owns it. */
export async function serverSessionRow(id: string): Promise<{ deleted_at: string | null; rev: number } | null> {
    if (API_ONLY) {
        const rows = await apiGetBoth<{ deleted_at: string | null; rev: number }>(
            `/rest/v1/workout_sessions?select=deleted_at,rev&id=eq.${id}`,
        );
        return rows[0] ?? null;
    }
    return withDb(async (client) => {
        const rows = await client.query('select deleted_at, rev from public.workout_sessions where id = $1::uuid', [id]);
        return (rows.rows[0] as { deleted_at: string | null; rev: number }) ?? null;
    });
}

/** Who owns the sessions on the server, one entry per row. */
export async function serverSessionOwners(): Promise<string[]> {
    if (API_ONLY) {
        const rows = await apiGetBoth<{ user_id: string }>('/rest/v1/workout_sessions?select=user_id');
        return rows.map((r) => r.user_id);
    }
    return withDb(async (client) => {
        const rows = await client.query('select user_id from public.workout_sessions');
        return rows.rows.map((row: { user_id: string }) => row.user_id);
    });
}

/** The food rows the server holds, with what the specs read off them. */
export async function serverFoodRows(): Promise<{
    id: string; day: string; amount: number; unit: string; deleted_at: string | null; rev: number;
}[]> {
    if (API_ONLY) {
        const rows = await apiGetBoth<{ id: string; day: string; amount: string; unit: string; deleted_at: string | null; rev: number }>(
            '/rest/v1/nutrition_entries?select=id,day:log_date,amount:resolved->>amount,unit:resolved->>unit,deleted_at,rev&order=created_at',
        );
        /* JSON hands the amount back as a string; it is a number everywhere else. */
        return rows.map((row) => ({ ...row, amount: Number(row.amount), rev: Number(row.rev) }));
    }
    return withDb(async (client) => {
        const rows = await client.query(`
            select id, to_char(log_date, 'YYYY-MM-DD') as day,
                   (resolved ->> 'amount')::float8 as amount,
                   resolved ->> 'unit' as unit,
                   deleted_at, rev
              from public.nutrition_entries
             order by created_at`);
        return rows.rows as { id: string; day: string; amount: number; unit: string; deleted_at: string | null; rev: number }[];
    });
}

/** The database the app keeps this account's queue in, found by the account id the
 *  app itself wrote and by the store it holds, so the name is not a second copy of
 *  the naming rule and the account's device database is not mistaken for it. */
export async function outboxName(page: Page, userId: string): Promise<string> {
    const name = await page.evaluate(async (id) => {
        const all = await indexedDB.databases();
        /* The account id is in the middle of the name, not at its end: the build's
           storage suffix follows it (`load-local-<id>-preview` on the preview flavour),
           and a name that must end with the id found nothing at all on a preview run. */
        const candidates = all.map((d) => d.name || '').filter((n) => n.startsWith('load-') && n.includes(`-${id}`));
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
export async function signOut(page: Page, landing: 'empty' | 'open' = 'empty'): Promise<void> {
    await page.locator('button.ld-mast-settings').click();
    const card = page.locator('.ld-card', { has: page.locator('.ld-card-h', { hasText: 'Sync' }) });
    await expect(card).toBeVisible();
    await card.getByRole('button', { name: 'Sign out' }).click();
    await page.locator('.ld-tab').first().click();
    /* The landing proof is the state the device is in, not one fixed control: an
       empty device shows the no-plan card's Quick start, and a device with an open
       workout shows the running session instead. Both fail if the tab click did not
       land on Today, and neither can pass on a screen that shows nothing. */
    if (landing === 'open') {
        await expect(page.getByText('Session in progress'), 'the open session is on the screen it was started on').toBeVisible({ timeout: 20_000 });
    } else {
        await expect(page.getByRole('button', { name: 'Quick start' })).toBeVisible({ timeout: 20_000 });
    }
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
