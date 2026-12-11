/* Two tabs, one profile: the old tab must never carry A's queued work into B
 * (11 December 2026).
 *
 * The user's sequence, measured on the real stack: a tab finishes a session while
 * the upload is stalled; a second tab in the same profile signs out and signs in as
 * B; connectivity comes back to the first tab. Before the token source was bound to
 * the account that created it, the first tab's next pass used B's token, B received
 * A's session as a row, and the pull brought B's rows back into A's database.
 *
 * The order matters as much as the assertions. Tab one goes to the background
 * before tab two signs out and in, because a visible tab one runs its own tick,
 * sees the sign-out and tears its client down before B ever signs in, and then the
 * leak cannot happen. In the background its tick never runs, its client survives the
 * switch, and the account change is waiting for it when it comes back to the front.
 * That is the user's sequence, and it is what makes this spec go red on a tree
 * without the fix instead of merely green on one with it.
 *
 * What this asserts, beyond a row count:
 *   - the row is named and owned: for A's session id the server row is absent or
 *     owned by A, never by B, and no op_ids row says B executed A's operation;
 *   - A's database holds none of B's session ids, and A's screen shows no B row;
 *   - the old tab locks instead of acting, and the session in storage is still B's
 *     after the old tab's next pass: unread and unmodified.
 *
 * Nothing here deletes a row to make a check pass. The baseline is truncated before
 * the scenario, as the other two-account specs do.
 */
import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { sessionRowId } from '../src/lib/sync/migrate';
import {
    BASE_URL,
    SKIP,
    apiRows,
    deviceDbFor,
    emptyAccount,
    logOneWorkout,
    outboxOf,
    serverSessions,
    signIn,
    signInHere,
    signOut,
    snapshotIn,
    withDb,
} from './sync-helpers';

test.skip(SKIP, 'needs the local stack: npm run test:e2e:sync');

/* Headless Chromium keeps every page in a context visible, so a backgrounded tab is
   emulated at the seam this app actually reads: document.visibilityState, plus the
   event the browser would send. The tick checks that property before it runs, and the
   visibilitychange listener is the same one a real activation fires, so this hides the
   tab exactly where the app decides whether the tab is hidden. */
const setHidden = (target: Page, hidden: boolean) => target.evaluate((h) => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (h ? 'hidden' : 'visible') });
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => h });
    document.dispatchEvent(new Event('visibilitychange'));
}, hidden);
test.describe.configure({ mode: 'serial' });

test('a second tab that signs out and signs in as B never carries A\'s queued session into B', async ({ page, context }) => {
    await emptyAccount();
    await withDb((client) => client.query('truncate public.nutrition_entries, public.nutrition_targets, public.op_ids'));

    /* --- tab one: A, with the API cut so the finished session cannot go up --- */
    const userA = await signIn(page, 'a');
    await page.route('**/rest/v1/**', (route) => route.abort());
    await logOneWorkout(page);
    const dbA = await deviceDbFor(page, userA);
    expect(dbA, 'A must have opened its own database').not.toBeNull();
    const aLocal = (await snapshotIn(page, dbA as string))?.sessions ?? [];
    expect(aLocal.length, 'A finished exactly one session').toBe(1);
    const aSessions = aLocal.map((s) => s.id);
    /* The server derives its own row id; the device's id is not it. */
    const aServerId = sessionRowId(aLocal[0]);
    await expect.poll(async () => (await outboxOf(page, userA)).pending, { timeout: 20_000 })
        .toBeGreaterThan(0);

    /* --- tab two, same profile: sign out A, sign in B, with tab one hidden ---- */
    const second = await context.newPage();
    await second.goto(BASE_URL);
    await second.bringToFront();
    await setHidden(page, true);
    /* Proven, not assumed: if tab one were still visible its tick would clean up
       before the switch and this spec would pass without testing anything. */
    await expect.poll(() => page.evaluate(() => document.visibilityState), { timeout: 15_000 }).toBe('hidden');
    await signOut(second);
    const userB = await signInHere(second, 'b');
    expect(userB).not.toBe(userA);

    /* --- tab one comes back to the front, and connectivity with it ----------- */
    await page.unroute('**/rest/v1/**');
    await page.bringToFront();
    await setHidden(page, false);
    await expect.poll(() => page.evaluate(() => document.visibilityState), { timeout: 15_000 }).toBe('visible');

    /* Read as functions so the observation window below can sample them: the property
       is "no write lands", and on a tree without the fix the write happens on one of
       the passes that follow the activation, not at the moment of it. */
    const ownerOf = () => withDb(async (client) => {
        const rows = await client.query('select user_id from public.workout_sessions where id = $1', [aServerId]);
        return rows.rows[0]?.user_id ?? 'none';
    });
    const opsByB = () => withDb(async (client) => {
        const rows = await client.query('select op_id, user_id from public.op_ids where user_id = $1', [userB]);
        return rows.rows.length;
    });

    /* Observed over a window instead of sampled once, because a single read here
       passes on an empty table for the wrong reason: on a tree without the fix the
       first visible tick after activation, at most five seconds later, drains A's
       outbox with B's token and apply_session_op writes the row under B. The window
       covers three of those five-second ticks; the interval is the sampling rate of
       the window, not a wait standing in for a state check. */
    const leaks: string[] = [];
    const windowEnd = Date.now() + 15_000;
    while (Date.now() < windowEnd) {
        const seenOwner = await ownerOf();
        const seenOps = await opsByB();
        if (seenOwner === userB || seenOps > 0) leaks.push(`owner=${seenOwner} ops_by_b=${seenOps}`);
        await page.waitForTimeout(500);
    }
    expect(leaks, "a pass carried A's work into the account the other tab switched to").toEqual([]);

    /* The same two reads as plain assertions once the window has passed. */
    const owner = await ownerOf();
    expect(owner === 'none' || owner === userA, `A's session is owned by ${owner}, not by A`).toBe(true);
    const executedByB = await opsByB();
    expect(executedByB, "B executed A's operation").toBe(0);

    /* And B's own token sees no row of A's: 200 with zero rows. */
    const asB = await apiRows(second, '/rest/v1/workout_sessions?select=id');
    expect(asB.status).toBe(200);
    expect(asB.rows, "B's account answered with rows of A's work").toBe(0);

    /* A's database holds none of B's session ids. */
    const onServer = await serverSessions();
    const bIds = onServer.filter((row) => row.id !== aServerId).map((row) => row.id);
    const aDbSessions = (await snapshotIn(page, dbA as string))?.sessions.map((s) => s.id) ?? [];
    for (const id of bIds) expect(aDbSessions).not.toContain(id);

    /* The row assertions come first, so a tree without a lock screen still proves or
       disproves the write: this spec's subject is what reached the server, and the
       lock is a second, later property.

       Whose row it is, not how many: serverSessions() reads as the owner, so the
       owner column says exactly which account the row landed under. */
    /* Then the lock: the old tab stops rather than acting on an account it is not. */
    await expect(page.locator('[data-load-account-lock]')).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('.ld-app')).toHaveCount(0);

    /* The session in storage is still B's, read from the old tab too: untouched. */
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('load.sync.session') || '{}').userId);
    expect(stored).toBe(userB);
    const stillB = await second.evaluate(() => JSON.parse(localStorage.getItem('load.sync.session') || '{}').userId);
    expect(stillB).toBe(userB);

    /* A's work is still in A's own store, not migrated anywhere and not lost. */
    const aNow = (await snapshotIn(page, dbA as string))?.sessions.map((s) => s.id) ?? [];
    expect(aNow, "A's session must still be in A's database").toContain(aSessions[0]);
});
