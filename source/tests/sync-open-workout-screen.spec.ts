import { test, expect } from '@playwright/test';
import { DB_NAME, emptySnapshot, seed } from './load-helpers';
import {
    BASE_URL,
    SKIP,
    account,
    deviceDbFor,
    emptyAccount,
    serverSessions,
    signIn,
    signOut,
    snapshotIn,
    startWorkoutAndLogSet,
} from './sync-helpers';

/* The line the guide asserts and nothing measured, docs/sync/preview-guide.md:62-65:
 * an open workout belongs to the screen it was started on.
 *
 * Two harness helpers and no app code. Start a workout and log a set without
 * finishing it, then sign in and sign out through the app's own Sync card, and read
 * the screen and both device databases the app keeps: the device's own, and the
 * account's. The server is read as the database owner, so "0" means the server holds
 * nothing, not that one device cannot see it.
 */

test.skip(SKIP, 'needs the local stack: npm run test:e2e:sync');

test('an open workout belongs to the screen it was started on', async ({ browser }) => {
    await emptyAccount();
    const context = await browser.newContext({ baseURL: BASE_URL, viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));
    try {
        await seed(page, emptySnapshot());
        /* The device's own database by name, not "whichever name sorts longest": the
           account's database is the same length, and the switch creates it before it
           flips, so the longest-name rule cannot say which screen it read. */
        const own = DB_NAME;

        /* An unfinished workout on the device's own screen. */
        await startWorkoutAndLogSet(page);
        await expect
            .poll(async () => (await snapshotIn(page, own))?.active?.session.id ?? null, { timeout: 15_000 })
            .not.toBeNull();
        const openId = (await snapshotIn(page, own))?.active?.session.id ?? null;
        expect(openId).not.toBeNull();
        expect(await serverSessions()).toHaveLength(0);

        /* Sign in: the account's screen has no open workout, the server has none
           either, and the device's own workout was not destroyed by the arrival. */
        await signIn(page, 'a');
        await expect(page.getByText('Session in progress')).toHaveCount(0);
        /* The account's own database, named, and it has to exist: an assertion that
           passes when no database was opened at all proves nothing. */
        await expect
            .poll(
                async () => {
                    const name = await deviceDbFor(page, account('a').userId);
                    if (!name) return 'no-database';
                    const mine = await snapshotIn(page, name);
                    return mine ? (mine.active ? 'open' : 'none') : 'no-snapshot';
                },
                { timeout: 15_000 },
            )
            .toBe('none');
        expect(await serverSessions()).toHaveLength(0);
        expect((await snapshotIn(page, own))?.active?.session.id ?? null).toBe(openId);

        /* Sign out: back on the screen it was started on, and it resumes there. */
        await signOut(page);
        await expect(page.getByText('Session in progress')).toBeVisible();
        await page.getByRole('button', { name: 'Continue your workout' }).click();
        await expect(page.locator('.ld-session-main')).toBeVisible();
        expect((await snapshotIn(page, own))?.active?.session.id ?? null).toBe(openId);
        expect(await serverSessions()).toHaveLength(0);

        expect(errors).toEqual([]);
    } finally {
        await context.close();
    }
});
