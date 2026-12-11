/* A tab whose first load is still reading IndexedDB must not start on the account
 * that signed in meanwhile (11 December 2026).
 *
 * The user's reproduction, on a real browser and real Supabase: block A's first
 * IndexedDB open during hydration, sign out and sign in as B from another tab, let the
 * first tab's load finish. It built a client with the current token, B's, while it was
 * still writing into the old scope, A's, and A's database ended up holding a row of
 * B's work.
 *
 * What this asserts:
 *   - the tab locks instead of starting a client for the account that signed in while
 *     its first load was in the air;
 *   - no request from it carries that account's token, decoded from the header;
 *   - the session in storage is still the one that signed in, unread and unmodified.
 *
 * The gate is on IndexedDB.open for this page only, which is the seam the user blocked.
 */
import { test, expect } from '@playwright/test';
import { BASE_URL, SKIP, emptyAccount, logOneWorkout, signIn, signInHere, signOut, withDb } from './sync-helpers';

test.skip(SKIP, 'needs the local stack: npm run test:e2e:sync');

test('a first load that finishes after another account signed in locks instead of starting on it', async ({ page, context }) => {
    await emptyAccount();
    await withDb((client) => client.query('truncate public.nutrition_entries, public.nutrition_targets, public.op_ids'));

    /* A signs in and records a session, so the device has a session in storage and a
       database of its own before the tab under test is ever opened. */
    const userA = await signIn(page, 'a');
    await logOneWorkout(page);
    await page.close();

    /* The tab under test opens with IndexedDB.open held, so its first load is still
       reading when the other tab switches accounts. */
    const first = await context.newPage();
    await first.addInitScript(() => {
        const open = IDBFactory.prototype.open;
        let release: () => void = () => {};
        (window as unknown as { __releaseIdb: () => void }).__releaseIdb = () => release();
        const gate = new Promise<void>((resolve) => { release = resolve; });
        IDBFactory.prototype.open = function (this: IDBFactory, ...args: unknown[]) {
            return gate.then(() => (open as (...a: unknown[]) => IDBOpenDBRequest).apply(this, args));
        } as typeof open;
    });
    const tokenOwners: string[] = [];
    const jwtSub = (header?: string) => {
        const part = (header || '').replace('Bearer ', '').split('.')[1];
        if (!part) return null;
        try { return JSON.parse(Buffer.from(part, 'base64url').toString()).sub ?? null; } catch { return null; }
    };
    first.on('request', (req) => {
        if (!/\/rest\/v1\/|\/rpc\//.test(req.url())) return;
        const sub = jwtSub(req.headers()['authorization']);
        if (sub) tokenOwners.push(sub);
    });
    await first.goto(BASE_URL);
    await expect.poll(() => first.evaluate(() => typeof (window as unknown as { __releaseIdb?: () => void }).__releaseIdb))
        .toBe('function');

    /* The switch, in another tab, while that load is stuck. */
    const second = await context.newPage();
    await second.goto(BASE_URL);
    await signOut(second);
    const userB = await signInHere(second, 'b');
    expect(userB).not.toBe(userA);

    /* The first load finishes now. */
    await first.evaluate(() => (window as unknown as { __releaseIdb: () => void }).__releaseIdb());

    /* The property: it locks rather than starting a client on the account that signed
       in while its load was in the air. */
    await expect(first.locator('[data-load-account-lock]'), 'the tab must lock, not start on the account that signed in meanwhile')
        .toBeVisible({ timeout: 30_000 });
    /* And it must not have spoken as that account: no request of its may carry B's token. */
    expect(tokenOwners.filter((sub) => sub === userB), "a request from the loading tab carried the other account's token").toEqual([]);
    /* The session that signed in is untouched. */
    const stored = await first.evaluate(() => JSON.parse(localStorage.getItem('load.sync.session') || '{}').userId);
    expect(stored).toBe(userB);
});
