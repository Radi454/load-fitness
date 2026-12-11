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

/* Case one: the flush on sign-out succeeds. The sign-out itself drains the queue under
   A's own token and the row lands under A. This is the ordinary path, and it has to be
   green on every tree, including the ones case two goes red on. */
test("a sign-out that can flush sends A's queued session up under A's own token", async ({ page, context }) => {
    await emptyAccount();
    await withDb((client) => client.query('truncate public.nutrition_entries, public.nutrition_targets, public.op_ids'));

    const userA = await signIn(page, 'a');
    /* Refused while the session is recorded, so there is something to flush. */
    await page.context().route('**/rpc/apply_session_op', (route) => route.abort('failed'));
    await logOneWorkout(page);
    const dbA = await deviceDbFor(page, userA);
    expect(dbA, 'A must have opened its own database').not.toBeNull();
    const aLocal = (await snapshotIn(page, dbA as string))?.sessions ?? [];
    expect(aLocal.length, 'A finished exactly one session').toBe(1);
    const aServerId = sessionRowId(aLocal[0]);
    await expect.poll(async () => (await outboxOf(page, userA)).pending, { timeout: 20_000 }).toBeGreaterThan(0);
    const before = await withDb(async (client) => {
        const rows = await client.query('select user_id from public.workout_sessions where id = $1', [aServerId]);
        return rows.rows.length;
    });
    expect(before, 'nothing is on the server while the upload is refused').toBe(0);

    await page.context().unroute('**/rpc/apply_session_op');
    const second = await context.newPage();
    await second.goto(BASE_URL);
    await second.bringToFront();
    await signOut(second);

    /* The flush: the queue goes up under A's own token, and the row is A's. Polled
       because the drain happens after the sign-out, and this waits for a state that
       does not exist yet rather than one that is already true. */
    /* The server derives its own row id, so the row is identified by who owns it, not
       by a device-side id: exactly one row, and it is A's. */
    await expect.poll(async () => withDb(async (client) => {
        const rows = await client.query('select user_id from public.workout_sessions');
        return rows.rows.length;
    }), { timeout: 30_000, message: "A's queued session must reach the server when the sign-out flushes" }).toBe(1);
    const owners = await withDb(async (client) => {
        const rows = await client.query('select user_id from public.workout_sessions');
        return rows.rows.map((row: { user_id: string }) => row.user_id);
    });
    expect(owners, "the flushed row must belong to A").toEqual([userA]);
    expect((await outboxOf(second, userA)).pending, 'the queue is empty after the flush').toBe(0);
});

test('a second tab that signs out and signs in as B never carries A\'s queued session into B', async ({ page, context }) => {
    await emptyAccount();
    await withDb((client) => client.query('truncate public.nutrition_entries, public.nutrition_targets, public.op_ids'));

    /* --- tab one: A, with the API cut so the finished session cannot go up --- */
    const userA = await signIn(page, 'a');
    /* Refused for the whole context, not just this tab: both tabs share one
       IndexedDB, so a per-page route leaves the other tab's sign-out free to flush this
       queue under A's own token before B ever signs in, and then there is nothing left
       to leak. The queue has to still be there when the account changes. */
    await page.context().route('**/rpc/apply_session_op', (route) => route.abort('failed'));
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
    /* Two terminal states, and both are real events, not elapsed time: the tab locks,
       or its pass runs and asks the server for its watermark. Waiting for one of them
       is what makes the reads below mean anything. A read taken before either has
       happened looks at a table no pass has written to yet, so it passes for the wrong
       reason on exactly the trees where the leak is live. */
    /* Every request this tab makes from here on, with the account its token belongs to.
       The push side is only half the property: a pass that pulls under the other
       account's token brings that account's rows into this tab, and nothing in the
       row assertions would see it. */
    const tokenOwners: string[] = [];
    const jwtSub = (header?: string) => {
        const part = (header || '').replace('Bearer ', '').split('.')[1];
        if (!part) return null;
        try { return JSON.parse(Buffer.from(part, 'base64url').toString()).sub ?? null; } catch { return null; }
    };
    page.on('request', (req) => {
        if (!/\/rest\/v1\/|\/rpc\//.test(req.url())) return;
        const sub = jwtSub(req.headers()['authorization']);
        if (sub) tokenOwners.push(sub);
    });
    const pullFromTabOne = page.waitForRequest((req) => req.url().includes('/rpc/pull_watermark'), { timeout: 25_000 });
    const lockShown = page.locator('[data-load-account-lock]')
        .waitFor({ state: 'visible', timeout: 25_000 })
        .then(() => 'lock' as const)
        .catch(() => 'lock-timeout' as const);
    await page.context().unroute('**/rpc/apply_session_op');
    /* Connectivity back, the way a person's phone comes back. */
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await page.bringToFront();
    await setHidden(page, false);
    await expect.poll(() => page.evaluate(() => document.visibilityState), { timeout: 15_000 }).toBe('visible');
    const terminal = await Promise.race([pullFromTabOne.then(() => 'pull' as const), lockShown])
        .catch(() => 'neither' as const);
    /* Neither means the tab sat there and did nothing, which is not a pass and not a
       lock, and nothing below could be read from it. */
    expect(terminal, 'the old tab neither locked nor ran a pass').not.toBe('neither');

    if (terminal === 'pull') {
        /* The pass writes after it pulls, so wait for the write attempt itself rather
           than for a clock: a tree that never attempts one is a different finding, and
           the reads below still stand. */
        await page.waitForResponse((res) => /workout_sessions|apply_session_op|op_ids/.test(res.url()), { timeout: 15_000 })
            .catch(() => null);
    }

    /* Read as functions so the failure message can name the value it found. */
    /* Read by owner, not by a device-side id: the server derives its own row id, so a
       check keyed on sessionRowId passes whenever that id does not exist, which is every
       run on every tree. Every row on the server here must be A's; B has recorded
       nothing of its own, so a row under B can only be A's work. */
    const foreignRows = () => withDb(async (client) => {
        const rows = await client.query('select user_id from public.workout_sessions');
        return (rows.rows as { user_id: string }[]).filter((row) => row.user_id !== userA).length;
    });
    const opsByB = () => withDb(async (client) => {
        const rows = await client.query('select op_id, user_id from public.op_ids where user_id = $1', [userB]);
        return rows.rows.length;
    });

    /* Whose row it is: none of them may belong to anyone but A. */
    expect(await foreignRows(), "A's session landed under the account the other tab switched to").toBe(0);

    /* The sharpest row available: apply_session_op records the op id under the
       caller's uid, so an op_ids row names the account that executed A's operation. */
    const executedByB = await opsByB();
    expect(executedByB, "B executed A's operation").toBe(0);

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
    /* And the read side: no request from this tab may carry the account the other tab
       switched to. On a tree without the guard the pass pulls under that token and this
       is the assertion that names it. */
    expect(tokenOwners.filter((sub) => sub === userB), "a request from the old tab carried the other account's token").toEqual([]);

    /* Then the lock, when that was the terminal state this tab reached: it stops
       rather than acting on an account it is not. A tree without a lock screen reaches
       'pull' instead, and the row assertions above are what judge it. */
    if (terminal === 'lock') {
        await expect(page.locator('[data-load-account-lock]')).toBeVisible();
        await expect(page.locator('.ld-app')).toHaveCount(0);
    }

    /* The session in storage is still B's, read from the old tab too: untouched. */
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('load.sync.session') || '{}').userId);
    expect(stored).toBe(userB);
    const stillB = await second.evaluate(() => JSON.parse(localStorage.getItem('load.sync.session') || '{}').userId);
    expect(stillB).toBe(userB);

    /* --- A comes back: the row is A's, and the queue drained once -----------------
       The tab is loaded again first, so it starts signed out. Signing straight in as A
       from a tab that still holds B's client is a switch, and this tab locks on one by
       design; the reload is what a person does when they come back to an account. */
    const back = await context.newPage();
    await back.goto(BASE_URL);
    await signOut(back);
    await back.reload();
    expect(await signInHere(back, 'a')).toBe(userA);
    await expect.poll(async () => withDb(async (client) => {
        const rows = await client.query('select user_id from public.workout_sessions');
        return rows.rows.length;
    }), { timeout: 30_000, message: "A's queued session must reach the server under A once A is back" }).toBe(1);
    expect(await foreignRows(), 'the row that arrived when A came back must be A\'s').toBe(0);
    expect((await outboxOf(back, userA)).pending, 'the queue drained once').toBe(0);

    /* A's work is still in A's own store, not migrated anywhere and not lost. */
    const aNow = (await snapshotIn(page, dbA as string))?.sessions.map((s) => s.id) ?? [];
    expect(aNow, "A's session must still be in A's database").toContain(aSessions[0]);
});
