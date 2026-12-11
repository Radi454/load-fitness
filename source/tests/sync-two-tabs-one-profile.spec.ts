/* Two tabs, one profile: the old tab must never carry A's queued work into B
 * (11 December 2026).
 *
 * The user's sequence, measured on the real stack: a tab finishes a session while
 * the upload is stalled; a second tab in the same profile signs out and signs in as
 * B; connectivity comes back to the first tab. Before the token source was bound to
 * the account that created it, the first tab's next pass used B's token, B received
 * A's session as a row, and the pull brought B's rows back into A's database.
 *
 * What this asserts, beyond a row count:
 *   - the row is named: A's session id is absent from the server and absent under
 *     B's own token;
 *   - A's database holds none of B's session ids, and A's screen shows no B row;
 *   - the old tab locks instead of acting, and the session in storage is still B's
 *     after the old tab's next pass: unread and unmodified.
 *
 * Nothing here deletes a row to make a check pass. The baseline is truncated before
 * the scenario, as the other two-account specs do.
 */
import { test, expect } from '@playwright/test';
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
    const aSessions = (await snapshotIn(page, dbA as string))?.sessions.map((s) => s.id) ?? [];
    expect(aSessions.length, 'A finished exactly one session').toBe(1);
    await expect.poll(async () => (await outboxOf(page, userA)).pending, { timeout: 20_000 })
        .toBeGreaterThan(0);

    /* --- tab two, same profile: sign out A, sign in B ------------------------- */
    const second = await context.newPage();
    await second.goto(BASE_URL);
    await signOut(second);
    const userB = await signInHere(second, 'b');
    expect(userB).not.toBe(userA);

    /* --- connectivity returns to tab one ------------------------------------- */
    await page.unroute('**/rest/v1/**');
    await page.bringToFront();
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));

    /* The old tab locks rather than acting on an account it no longer is. */
    await expect(page.locator('[data-load-account-lock]')).toBeVisible({ timeout: 30_000 });

    /* The server holds none of A's sessions, under the owner's own read. */
    const onServer = await serverSessions();
    for (const id of aSessions) {
        expect(onServer.map((row) => row.id), `A's session ${id} reached the server`).not.toContain(id);
    }

    /* And B's own token sees no row of A's: 200 with zero rows. */
    const asB = await apiRows(second, '/rest/v1/workout_sessions?select=id');
    expect(asB.status).toBe(200);
    expect(asB.rows, "B's account answered with rows of A's work").toBe(0);

    /* A's database holds none of B's session ids, and its screen shows no B row. */
    const bIds = onServer.map((row) => row.id);
    const aDbSessions = (await snapshotIn(page, dbA as string))?.sessions.map((s) => s.id) ?? [];
    for (const id of bIds) expect(aDbSessions).not.toContain(id);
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
