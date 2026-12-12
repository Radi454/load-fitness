import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { emptySnapshot, readSnapshot, seed } from './load-helpers';
import { action, tap, tapSheet } from './gym-helpers';
import {
    BASE_URL,
    SKIP,
    STACK_ANON_KEY,
    STACK_URL,
    account,
    deviceDbFor,
    emptyAccount,
    serverSessions,
    signIn,
    signInHere,
    snapshotIn,
} from './sync-helpers';

/* Signing out is not a way to lose the last thing the person did.
 *
 * The queue is sealed and flushed into the account's own database before the session
 * is cleared. If that write is refused, the sign-out does not happen: the notice stays
 * up, the session stays, and leaving anyway is a deliberate press on the banner.
 *
 * The refusals here are injected at IndexedDB, so the app is unmodified and the
 * person's path is the real one: press Sign out, or press it after a change that did
 * not save.
 */

test.skip(SKIP, 'needs the local stack: npm run test:e2e:sync');

/** How many sets the open session on this page has recorded on the device. */
async function doneSets(page: Page): Promise<number> {
    const active = (await readSnapshot(page))?.active;
    if (!active) return 0;
    return active.session.entries.flatMap((e) => e.sets).filter((s) => s.done).length;
}

/* One workout, logged the way the screen asks for it: quick start, the one primary
 * button, then the session is closed from its own summary. The confirmation is a flash
 * that clears itself after 1.2 s, so the wait is the set reaching the device. */
async function logOneWorkout(page: Page): Promise<void> {
    await action(page, 'en', 'quickStart').click();
    await expect(page.locator('[data-gym="set"]'), 'the session screen is open').toBeVisible();
    await tap(page, 'en', 'logSet');
    await expect.poll(async () => doneSets(page), { timeout: 15_000 }).toBe(1);
    await tap(page, 'en', 'openSummary');
    await tapSheet(page, 'en', 'finishSession');
    await expect.poll(async () => (await readSnapshot(page))?.sessions.length ?? 0, { timeout: 15_000 }).toBe(1);
}

/* THE REFUSAL IS STICKY ON PURPOSE, AND IT MUST BE DISARMED.
 *
 * armRefusal refuses EVERY write to the device state store until disarmRefusal, not
 * just the next one. A one-shot refusal is taken by whichever write happens to come
 * next, and on the hosted path that is the sync loop's own state write, not the write
 * under test: the screen then shows the routine save notice, the sign-out's flush finds
 * nothing pending and succeeds, and the test measures the wrong thing.
 *
 * Two consequences the tests rely on:
 *   - a refused write keeps its edit in the queue (the log is only cleared by a write
 *     that lands), so once a notice is up there is a pending edit for the sign-out's
 *     flush to write, and refusing that write is what puts the sign-out into its
 *     blocked branch;
 *   - it must be disarmed before anything that has to succeed, above all the deliberate
 *     sign-out, and it is disarmed in a finally so it cannot leak into another test.
 */
async function armRefusal(page: Page): Promise<void> {
    await page.evaluate(() => { (window as unknown as { __failWrite: boolean }).__failWrite = true; });
}

async function disarmRefusal(page: Page): Promise<void> {
    await page.evaluate(() => {
        const w = window as unknown as { __failWrite: boolean; __failOnce: boolean };
        w.__failWrite = false;
        w.__failOnce = false;
    });
}

/** One refusal only, for the test where the sign-out's own retry has to land. */
async function failNextWrite(page: Page): Promise<void> {
    await page.evaluate(() => { (window as unknown as { __failOnce: boolean }).__failOnce = true; });
}

async function installRefusal(context: Parameters<typeof seed>[0] extends never ? never : { addInitScript: (fn: () => void) => Promise<void> }) {
    await context.addInitScript(() => {
        const w = window as unknown as { __failWrite: boolean; __failOnce: boolean };
        w.__failWrite = false;
        w.__failOnce = false;
        const transaction = IDBDatabase.prototype.transaction;
        IDBDatabase.prototype.transaction = function (this: IDBDatabase, ...args: unknown[]) {
            const stores = Array.isArray(args[0]) ? (args[0] as string[]).join(',') : String(args[0]);
            const writing = args[1] === 'readwrite' && stores.indexOf('state') >= 0;
            if (writing && w.__failWrite) {
                throw new DOMException('injected refusal', 'UnknownError');
            }
            if (writing && w.__failOnce) {
                w.__failOnce = false;
                throw new DOMException('injected refusal', 'UnknownError');
            }
            return (transaction as unknown as (...a: unknown[]) => IDBTransaction).apply(this, args);
        };
    });
}

async function signOutHere(page: Page): Promise<void> {
    await page.locator('button.ld-mast-settings').click();
    const card = page.locator('.ld-card', { has: page.locator('.ld-card-h', { hasText: 'Sync' }) });
    await expect(card).toBeVisible();
    await card.getByRole('button', { name: 'Sign out' }).click();
}

test('a refused flush keeps the account signed in, with the notice and the deliberate way out', async ({ browser }) => {
    await emptyAccount();
    const context = await browser.newContext({ baseURL: BASE_URL, viewport: { width: 390, height: 844 } });
    await installRefusal(context as unknown as { addInitScript: (fn: () => void) => Promise<void> });
    const page = await context.newPage();
    try {
        await seed(page, emptySnapshot());
        await signIn(page, 'a');
        await logOneWorkout(page);
        await expect.poll(async () => (await serverSessions()).length, { timeout: 30_000 }).toBe(1);

        /* A write that is composed and refused, so the queue holds an edit the sign-out's
           flush has to write. Without a pending edit the flush returns true without
           touching the database and the sign-out cannot be refused at all, which is the
           state this test used to be measured in. Log set is the control the session
           screen actually has; the screen carries no phase control to press. */
        /* The finished workout left the app on Progress, so the second session starts
           from Today the way a person starts one. */
        await page.getByRole('button', { name: 'Today' }).first().click();
        await action(page, 'en', 'quickStart').click();
        await expect(page.locator('[data-gym="set"]'), 'the session screen is open').toBeVisible();
        await armRefusal(page);
        try {
            await tap(page, 'en', 'logSet');
            await expect(page.getByText('Could not save. Your set is not recorded yet.'),
                'the set was refused, so there is an edit in the queue').toBeVisible({ timeout: 15_000 });

            await signOutHere(page);

            await expect(page.locator('.ld-banner[role="alert"]')).toBeVisible({ timeout: 15_000 });
            await expect(page.getByText('Signed in as')).toBeVisible();
            /* The sign-out's own flush was refused: the blocked branch ran. This is the
               assertion that fails when there is no way out, and a routine notice cannot
               satisfy it, because that one carries Retry and not this control. */
            await expect(page.getByRole('button', { name: 'Sign out anyway' })).toBeVisible({ timeout: 15_000 });

            /* Nothing was lost and nothing was deleted: A's session is on the device and
               on the server while the sign-out is refused. */
            const aDb = await deviceDbFor(page, account('a').userId);
            expect(((await snapshotIn(page, aDb as string))?.sessions ?? []).length).toBe(1);
            expect(await serverSessions()).toHaveLength(1);

            /* Leaving anyway is a press, and it clears the notice it belonged to. The
               refusal is disarmed first: leaving writes, and it must not be refused too. */
            await disarmRefusal(page);
            await page.getByRole('button', { name: 'Sign out anyway' }).click();
            await expect(page.getByText('Signed in as')).toHaveCount(0, { timeout: 20_000 });
            await expect(page.locator('.ld-banner[role="alert"]')).toHaveCount(0);
            expect(await serverSessions()).toHaveLength(1);
        } finally {
            await disarmRefusal(page);
        }
    } finally {
        await context.close();
    }
});

test('a set that was refused blocks the sign-out the same way', async ({ browser }) => {
    await emptyAccount();
    const context = await browser.newContext({ baseURL: BASE_URL, viewport: { width: 390, height: 844 } });
    await installRefusal(context as unknown as { addInitScript: (fn: () => void) => Promise<void> });
    const page = await context.newPage();
    try {
        await seed(page, emptySnapshot());
        await signIn(page, 'a');

        /* A set whose write is refused: the notice is the set one, and the person has
           not seen it if they leave straight from Settings. */
        await action(page, 'en', 'quickStart').click();
        await expect(page.locator('[data-gym="set"]'), 'the session screen is open').toBeVisible();
        await failNextWrite(page);
        await tap(page, 'en', 'logSet');
        await expect(page.getByText('Could not save. Your set is not recorded yet.')).toBeVisible({ timeout: 15_000 });

        await signOutHere(page);
        await expect(page.getByText('Signed in as')).toBeVisible();
        await expect(page.getByRole('button', { name: 'Sign out anyway' })).toBeVisible();
        await expect(page.getByText('Could not save. Your set is not recorded yet.')).toBeVisible();
    } finally {
        await context.close();
    }
});

test('the notice raised under A does not follow the person into B', async ({ browser }) => {
    await emptyAccount();
    const context = await browser.newContext({ baseURL: BASE_URL, viewport: { width: 390, height: 844 } });
    await installRefusal(context as unknown as { addInitScript: (fn: () => void) => Promise<void> });
    const page = await context.newPage();
    try {
        await seed(page, emptySnapshot());
        await signIn(page, 'a');

        /* A routine write fails under A, then the sign-out's flush retries it and it
           lands, so the sign-out goes through with the notice still up. */
        await failNextWrite(page);
        await page.locator('button.ld-mast-settings').click();
        await page.getByRole('button', { name: 'lb', exact: true }).click();
        await expect(page.locator('.ld-banner[role="alert"]')).toBeVisible({ timeout: 15_000 });

        await signOutHere(page);
        await expect(page.getByText('Signed in as')).toHaveCount(0, { timeout: 20_000 });

        await signInHere(page, 'b');
        await page.waitForTimeout(1500);
        await expect(page.locator('.ld-banner[role="alert"]')).toHaveCount(0);
    } finally {
        await context.close();
    }
});
