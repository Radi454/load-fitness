import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { emptySnapshot, resolveDbName, seed } from './load-helpers';
import { action, enterSession, tap } from './gym-helpers';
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

/** Starts a workout on the screen this device opens on, and logs one set on it: the open
 *  workout this check is about. The confirmation is a flash that clears itself after
 *  1.2 s, so the wait is the set reaching the device, read in the database the screen on
 *  this device is writing to. */
async function startWorkoutAndLogSet(page: Page): Promise<void> {
    await action(page, 'en', 'quickStart').click();
    await expect(page.locator('[data-gym="set"]'), 'the session screen is open').toBeVisible();
    await tap(page, 'en', 'logSet');
    await expect.poll(async () => {
        /* The database this build writes to, by name: the preview flavour's name carries
           a suffix, and the constant is the production one. */
        const snap = await snapshotIn(page, await resolveDbName(page));
        if (!snap?.active) return 0;
        return snap.active.session.entries.flatMap((e) => e.sets).filter((s) => s.done).length;
    }, { timeout: 15_000 }).toBe(1);
}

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
        const own = await resolveDbName(page);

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
        /* The same kicker as above, asserted absent: the account's screen has no
           running session. Looking for a string the app never renders made this
           assertion true no matter what the screen showed. */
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
        await signOut(page, 'open');
        /* The running session's hero kicker is t('sessionActive'), which reads
           "Session in progress" in English. The literal this used to look for,
           "Session active", is not in the app in either language. */
        await expect(page.getByText('Session in progress')).toBeVisible();
        /* The opener gym-helpers already names: continue the workout, and the session
           screen is up when its set readout is. */
        await enterSession(page);
        await expect(page.locator('[data-gym="set"]'), 'the session screen is open').toBeVisible();
        expect((await snapshotIn(page, own))?.active?.session.id ?? null).toBe(openId);
        expect(await serverSessions()).toHaveLength(0);

        expect(errors).toEqual([]);
    } finally {
        await context.close();
    }
});
