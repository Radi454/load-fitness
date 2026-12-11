import { test, expect } from '@playwright/test';
import type { Browser } from '@playwright/test';
import { emptySnapshot, seed } from './load-helpers';
import { addFromLabel, nutritionCountsIn, nutritionDbNames } from './nutrition-helpers';
import {
    BASE_URL,
    SKIP,
    account,
    apiRows,
    deviceDbFor,
    emptyAccount,
    logOneWorkout,
    outboxOf,
    serverMeals,
    serverSessions,
    signIn,
    signInHere,
    signOut,
    snapshotIn,
    withDb,
} from './sync-helpers';

/* Two accounts on one profile, in sequence, the way a person switches (11 December
 * 2026). The person measured this by hand: sign A in, finish a session and log a
 * meal, sign out, sign B in from the same screen, and B was shown A's session counter
 * and A's meal name, with A's operation going up under B's token.
 *
 * Two clean devices cannot show this. It is one profile, one page, and no reload
 * between the two accounts, because a reload cancels what is still in the air and
 * this is about what happens when nothing is cancelled.
 *
 * What the checks assert, in his words: B neither sees nor uploads A's record; A
 * signs back in and their record is on screen and still on the server; and nothing is
 * deleted anywhere in the check to make it pass.
 */

test.skip(SKIP, 'needs the local stack: npm run test:e2e:sync');
test.describe.configure({ mode: 'serial' });

/* A clean server before each scenario, so the counts below are the scenario's own.
   Nothing inside a scenario deletes a row. */
async function baseline(): Promise<void> {
    await emptyAccount();
    await withDb((client) => client.query('truncate public.nutrition_entries, public.nutrition_targets, public.op_ids'));
}

/** The nutrition database of one account on this profile, if the app has opened it. */
async function nutritionDbFor(page: Parameters<typeof nutritionDbNames>[0], userId: string): Promise<string | null> {
    const names = await nutritionDbNames(page);
    return names.find((name) => name.endsWith(`-${userId}`)) ?? null;
}

type Scenario = {
    page: Parameters<typeof seed>[0];
    close: () => Promise<void>;
    /** A's session as the app names it on the device. */
    sessionIds: string[];
    /** A's session and meal as the server names them: a row id is derived, not the
     *  device's own id, so the server is compared with the server's ids. */
    serverSessionIds: string[];
    mealIds: string[];
};

/** A signs in through Settings, finishes a session, logs a meal, and both are on the
 *  server. Returns what A made, by id, so a later check can say it is still there. */
async function aRecordsSomething(browser: Browser): Promise<Scenario> {
    const context = await browser.newContext({ baseURL: BASE_URL, viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    await seed(page, emptySnapshot());
    await signIn(page, 'a');
    await logOneWorkout(page);
    await addFromLabel(page, { name: 'A yogurt', amount: '200', kcal: '629' });
    await expect.poll(async () => (await serverSessions()).length, { timeout: 30_000 }).toBe(1);
    await expect.poll(async () => (await serverMeals()).length, { timeout: 30_000 }).toBe(1);
    const aDb = await deviceDbFor(page, account('a').userId);
    const sessionIds = (aDb ? (await snapshotIn(page, aDb))?.sessions.map((session) => session.id) : null) ?? [];
    expect(sessionIds).toHaveLength(1);
    const serverSessionIds = (await serverSessions()).map((session) => session.id);
    const mealIds = (await serverMeals()).map((meal) => meal.id);
    return { page, close: () => context.close(), sessionIds, serverSessionIds, mealIds };
}

test('B neither sees nor uploads what A recorded, on the same profile and the same page', async ({ browser }) => {
    await baseline();
    const a = await aRecordsSomething(browser);
    const uploads: string[] = [];
    try {
        /* A signs out and B signs in with no reload between them. */
        await signOut(a.page);
        a.page.on('request', (request) => {
            if (/apply_(session|food)_op/.test(request.url())) uploads.push(`${request.method()} ${request.url()}`);
        });
        await signInHere(a.page, 'b');
        await a.page.waitForTimeout(6000);

        /* B's own device database holds none of A's sessions. Named, not "the longest
           name": both accounts' database names are the same length. It has to exist:
           an empty database and a database that was never opened are different
           answers, and only the first one says the switch happened. */
        await expect.poll(async () => deviceDbFor(a.page, account('b').userId), { timeout: 15_000 }).not.toBeNull();
        const bDb = (await deviceDbFor(a.page, account('b').userId)) as string;
        expect((await snapshotIn(a.page, bDb))?.sessions ?? []).toHaveLength(0);

        /* And B's screens show none of it. Opening the food screen is also what makes
           B's food database exist, so the check below is about an empty log rather
           than about a store that was never created. */
        await a.page.goto('#nutrition');
        await a.page.waitForTimeout(2000);
        expect(await a.page.getByText('A yogurt').count()).toBe(0);
        await expect.poll(async () => nutritionDbFor(a.page, account('b').userId), { timeout: 15_000 }).not.toBeNull();
        const bFood = (await nutritionDbFor(a.page, account('b').userId)) as string;
        expect((await nutritionCountsIn(a.page, bFood))?.entries).toBe(0);
        await a.page.goto('#today');
        await a.page.waitForTimeout(1500);
        expect(await a.page.getByText('A yogurt').count()).toBe(0);

        /* B sent nothing of A's: no session operation, no food operation. */
        expect(uploads).toEqual([]);

        /* Nothing was deleted to make this pass: the server still holds exactly what
         * A made, by id. */
        expect((await serverSessions()).map((session) => session.id)).toEqual(a.serverSessionIds);
        expect((await serverMeals()).map((meal) => meal.id)).toEqual(a.mealIds);
    } finally {
        await a.close();
    }
});

test('A signs back in and their record is on screen and still on the server', async ({ browser }) => {
    await baseline();
    const a = await aRecordsSomething(browser);
    try {
        await signOut(a.page);
        await signInHere(a.page, 'b');
        await a.page.waitForTimeout(4000);
        await signOut(a.page);
        await signInHere(a.page, 'a');
        await a.page.waitForTimeout(2000);

        /* On screen: the session is back on A's own screen, and so is the meal. */
        const aDb = await deviceDbFor(a.page, account('a').userId);
        expect((aDb ? (await snapshotIn(a.page, aDb))?.sessions.map((session) => session.id) : null) ?? []).toEqual(a.sessionIds);
        await a.page.goto('#nutrition');
        await a.page.waitForTimeout(2000);
        expect(await a.page.getByText('A yogurt').count()).toBeGreaterThan(0);

        /* And still on the server, unchanged: same session id, same meal id. */
        expect((await serverSessions()).map((session) => session.id)).toEqual(a.serverSessionIds);
        expect((await serverMeals()).map((meal) => meal.id)).toEqual(a.mealIds);
    } finally {
        await a.close();
    }
});

test('nothing is deleted anywhere in the switch, on the server or on A\'s device', async ({ browser }) => {
    await baseline();
    const a = await aRecordsSomething(browser);
    try {
        const sessionsBefore = (await serverSessions()).map((session) => session.id).sort();
        const mealsBefore = (await serverMeals()).map((meal) => meal.id).sort();
        const aDb = await deviceDbFor(a.page, account('a').userId);
        const aDeviceBefore = (aDb ? (await snapshotIn(a.page, aDb))?.sessions.map((session) => session.id) : null) ?? [];

        await signOut(a.page);
        await signInHere(a.page, 'b');
        await a.page.waitForTimeout(6000);
        await signOut(a.page);
        await signInHere(a.page, 'a');
        await a.page.waitForTimeout(2000);

        /* The rows the check itself created are all still there, and no more. */
        expect((await serverSessions()).map((session) => session.id).sort()).toEqual(sessionsBefore);
        expect((await serverMeals()).map((meal) => meal.id).sort()).toEqual(mealsBefore);
        /* A's own device still holds the session it recorded, under the same id. */
        expect((aDb ? (await snapshotIn(a.page, aDb))?.sessions.map((session) => session.id) : null) ?? []).toEqual(aDeviceBefore);
        /* And the account that is signed in can read its own rows through the API. */
        expect(await apiRows(a.page, '/rest/v1/workout_sessions?select=*&sync_xid=gte.0')).toEqual({ status: 200, rows: 1 });
        expect(await apiRows(a.page, '/rest/v1/nutrition_entries?select=*&sync_xid=gte.0')).toEqual({ status: 200, rows: 1 });
    } finally {
        await a.close();
    }
});

test('an upload A was in the middle of does not travel into B\'s queue', async ({ browser }) => {
    await baseline();
    const context = await browser.newContext({ baseURL: BASE_URL, viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    try {
        await seed(page, emptySnapshot());
        await signIn(page, 'a');

        /* Hold the session's upload the way an interrupted network does: the operation
           is queued and its request is in the air when the account changes. */
        let held: () => void = () => {};
        const holding = new Promise<void>((resolve) => { held = resolve; });
        let release: () => void = () => {};
        const released = new Promise<void>((resolve) => { release = resolve; });
        await page.route('**/rest/v1/rpc/apply_session_op', async (route) => {
            held();
            await released;
            await route.continue().catch(() => { /* the app cancelled it */ });
        });

        await logOneWorkout(page);
        await holding;
        expect(await serverSessions()).toHaveLength(0);

        /* Sign out with the upload still in the air, then sign B in, then let the
           held request go. */
        await signOut(page);
        await signInHere(page, 'b');
        await page.waitForTimeout(6000);
        release();
        await page.waitForTimeout(3000);

        /* The server holds nothing of A's: the operation never landed, and it did not
           land under B either. */
        expect(await serverSessions()).toHaveLength(0);
        expect(await apiRows(page, '/rest/v1/workout_sessions?select=*&sync_xid=gte.0')).toEqual({ status: 200, rows: 0 });
        /* B's device holds none of A's sessions. */
        const bDb = await deviceDbFor(page, account('b').userId);
        expect(bDb === null ? [] : (await snapshotIn(page, bDb))?.sessions ?? []).toHaveLength(0);
        /* And the interrupted operation is still A's own, still waiting, not lost. */
        expect((await outboxOf(page, account('a').userId)).pending).toBe(1);

        /* A signs back in and it goes up under A's own token. */
        await signOut(page);
        await signInHere(page, 'a');
        await expect.poll(async () => (await serverSessions()).length, { timeout: 30_000 }).toBe(1);
    } finally {
        await context.close();
    }
});

test('a pull that answers after the account changes puts nothing of A\'s on B\'s screen or device', async ({ browser }) => {
    /* The other direction of the same seam: not a write A started, but an answer A's
       client asked for. The request is held at the network so it arrives after the
       account has changed, which is the case a fast server makes rare and a slow one
       makes ordinary. */
    await baseline();
    const context = await browser.newContext({ baseURL: BASE_URL, viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    try {
        await seed(page, emptySnapshot());
        await signIn(page, 'a');
        await logOneWorkout(page);
        await addFromLabel(page, { name: 'A yogurt', amount: '200', kcal: '629' });
        await expect.poll(async () => (await serverSessions()).length, { timeout: 30_000 }).toBe(1);
        await expect.poll(async () => (await serverMeals()).length, { timeout: 30_000 }).toBe(1);
        const sessionIds = (await serverSessions()).map((session) => session.id);
        const mealIds = (await serverMeals()).map((meal) => meal.id);

        /* Hold A's next pull of the food table, then ask the app for a pass the way
           the browser does, with the event it listens for. */
        let held: () => void = () => {};
        const holding = new Promise<void>((resolve) => { held = resolve; });
        let release: () => void = () => {};
        const released = new Promise<void>((resolve) => { release = resolve; });
        let holds = 0;
        await page.route('**/rest/v1/nutrition_entries**', async (route) => {
            if (route.request().method() !== 'GET') return route.continue();
            if (holds === 0) { holds = 1; held(); await released; }
            await route.continue().catch(() => { /* the app cancelled it */ });
        });
        await page.evaluate(() => window.dispatchEvent(new Event('online')));
        await holding;

        /* The account changes while A's pull is still in the air, then it answers. */
        await signOut(page);
        await signInHere(page, 'b');
        await page.waitForTimeout(2000);
        release();
        await page.waitForTimeout(4000);

        /* B's screens show none of it. */
        await page.goto('#nutrition');
        await page.waitForTimeout(2000);
        expect(await page.getByText('A yogurt').count()).toBe(0);
        await page.goto('#today');
        await page.waitForTimeout(1500);
        expect(await page.getByText('A yogurt').count()).toBe(0);

        /* B's own food database exists and is empty, and B's token reads nothing. */
        await expect.poll(async () => nutritionDbFor(page, account('b').userId), { timeout: 15_000 }).not.toBeNull();
        const bFood = (await nutritionDbFor(page, account('b').userId)) as string;
        expect((await nutritionCountsIn(page, bFood))?.entries).toBe(0);
        expect(await apiRows(page, '/rest/v1/nutrition_entries?select=*&sync_xid=gte.0')).toEqual({ status: 200, rows: 0 });

        /* Nothing was deleted: A's record is still the server's, and still A's. */
        expect((await serverSessions()).map((session) => session.id)).toEqual(sessionIds);
        expect((await serverMeals()).map((meal) => meal.id)).toEqual(mealIds);
        await signOut(page);
        await signInHere(page, 'a');
        await page.goto('#nutrition');
        await expect.poll(async () => page.getByText('A yogurt').count(), { timeout: 20_000 }).toBeGreaterThan(0);
    } finally {
        await context.close();
    }
});
