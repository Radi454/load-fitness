import { test, expect } from '@playwright/test';
import { emptySnapshot, seed } from './load-helpers';
import {
    BASE_URL,
    SKIP,
    account,
    apiRows,
    deviceDbFor,
    emptyAccount,
    logOneWorkout,
    serverSessions,
    signIn,
    signInHere,
    signOut,
    snapshotIn,
    withDb,
} from './sync-helpers';

/* The store's pull race, held at the network.
 *
 * The food pull writes into the client's own database handle, so it cannot show
 * this one: the workout pull's answer goes through queue.change into whatever scope
 * the screen is on when it lands. A person signs A in, records a session, signs out
 * and signs B in with the answer still in the air, and it arrives afterwards.
 *
 * This scenario is closed by either of the two controls on its own, so removing one
 * leaves it green: the abort stops the request that is still in the air, and the
 * identity check stops an answer that had already arrived. It goes red only when both
 * are gone. The identity check's own case, an answer that resolved before the switch
 * while its local work was still running, is not driven by a network hold.
 *
 * What it asserts: B's device database holds none of A's sessions, B's screen shows
 * none of them, the server still holds A's exactly, and A signing back in gets the
 * session back on their own screen. That last one is what stops the check passing on
 * an app that does nothing at all.
 */

test.skip(SKIP, 'needs the local stack: npm run test:e2e:sync');

async function baseline(): Promise<void> {
    await emptyAccount();
    await withDb((client) => client.query('truncate public.nutrition_entries, public.nutrition_targets, public.op_ids'));
}

test('a workout pull that answers after the account changes lands nowhere on the new account', async ({ browser }) => {
    await baseline();
    const context = await browser.newContext({ baseURL: BASE_URL, viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    try {
        await seed(page, emptySnapshot());
        await signIn(page, 'a');
        await logOneWorkout(page);
        await expect.poll(async () => (await serverSessions()).length, { timeout: 30_000 }).toBe(1);

        const aDb = await deviceDbFor(page, account('a').userId);
        expect(aDb).not.toBeNull();
        const sessionName = (await snapshotIn(page, aDb as string))?.sessions[0]?.name ?? null;
        expect(sessionName).not.toBeNull();
        const serverIds = (await serverSessions()).map((session) => session.id);

        /* Hold A's next pull of the sessions table, then ask for a pass the way the
           browser does. */
        let held: () => void = () => {};
        const holding = new Promise<void>((resolve) => { held = resolve; });
        let release: () => void = () => {};
        const released = new Promise<void>((resolve) => { release = resolve; });
        let holds = 0;
        await page.route('**/rest/v1/workout_sessions**', async (route) => {
            if (route.request().method() !== 'GET') return route.continue();
            if (holds === 0) { holds = 1; held(); await released; }
            await route.continue().catch(() => { /* the app cancelled it */ });
        });
        await page.evaluate(() => window.dispatchEvent(new Event('online')));
        await holding;

        /* The account changes while A's answer is in the air, and then it arrives. */
        await signOut(page);
        await signInHere(page, 'b');
        await page.waitForTimeout(2000);
        release();
        await page.waitForTimeout(4000);

        /* B's own device database exists (the switch creates it) and holds no session. */
        await expect.poll(async () => deviceDbFor(page, account('b').userId), { timeout: 15_000 }).not.toBeNull();
        const bDb = (await deviceDbFor(page, account('b').userId)) as string;
        expect((await snapshotIn(page, bDb))?.sessions ?? []).toHaveLength(0);

        /* And B's screens count no sessions: the progress screen states the number
           the person sees, which a session name cannot (the name is a workout label
           that appears on the screen whoever is signed in). */
        await page.goto(`${BASE_URL}#progress`);
        await page.waitForTimeout(2500);
        /* With no sessions the progress screen states that with its empty state and
           has no session count at all; with one it prints the count. Both halves are
           the screen's own words, not a name that appears whoever is signed in. */
        await expect(page.locator('.ld-hero-title')).toBeVisible();
        await expect(page.locator('.ld-section-m')).toHaveCount(0);

        /* Nothing was deleted, and nothing of A's is readable as B. */
        expect((await serverSessions()).map((session) => session.id)).toEqual(serverIds);
        expect(await apiRows(page, '/rest/v1/workout_sessions?select=*&sync_xid=gte.0')).toEqual({ status: 200, rows: 0 });

        /* A comes back to their own session: the check cannot pass on an app that
           simply did nothing with the answer. */
        await signOut(page);
        await signInHere(page, 'a');
        await page.goto(`${BASE_URL}#progress`);
        await expect.poll(async () => (await page.locator('.ld-section-m').first().innerText()), { timeout: 20_000 }).toContain('1 session');
        const aBack = await deviceDbFor(page, account('a').userId);
        expect(((await snapshotIn(page, aBack as string))?.sessions ?? []).map((s) => s.id)).toHaveLength(1);
    } finally {
        await context.close();
    }
});
