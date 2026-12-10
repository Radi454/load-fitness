import { test, expect } from '@playwright/test';
import { appReady, readSnapshot } from './load-helpers';
import { DATABASE_URL, SKIP, SYNC_URL, device, emptyAccount, logOneWorkout, outbox, serverSessions } from './sync-helpers';

/* The outbox is an IndexedDB connection the app opens on load and closes with the
 * page. The person asked for this check by name: a write that is waiting when the
 * connection closes has to still be waiting when it is opened again, must not be
 * duplicated, and must go up once the server answers - and the other device has to
 * end up with it, which is what makes it a sync and not a local write.
 *
 * The network is cut at the sync server only, not at the browser: a device with no
 * signal still loads the app, which is what lets the page reload and the outbox be
 * closed and reopened inside one check.
 */

test.skip(SKIP, 'needs the stand-in server: npm run test:e2e:sync');
test.describe.configure({ mode: 'serial' });

const noSignal = (route: { abort: () => Promise<void> }) => route.abort();

test('a session waiting in the outbox survives the connection closing and reopening, then goes up', async ({ browser }) => {
    await emptyAccount();
    const phone = await device(browser, 'phone');
    const laptop = await device(browser, 'laptop');
    try {
        await phone.page.route(`${SYNC_URL}/**`, noSignal);
        await logOneWorkout(phone.page);

        /* Nothing reached the server and the operation is waiting, not failed. */
        expect(await serverSessions()).toHaveLength(0);
        await expect.poll(async () => (await outbox(phone.page)).pending, { timeout: 15_000 }).toBe(1);
        expect((await outbox(phone.page)).failed).toBe(0);

        /* The connection closes with the page and the app opens its outbox again on
           load: the operation is still there, once, and the session is still one. */
        await phone.page.reload();
        await appReady(phone.page);
        expect((await readSnapshot(phone.page))?.sessions).toHaveLength(1);
        await expect.poll(async () => (await outbox(phone.page)).pending, { timeout: 15_000 }).toBe(1);
        expect((await outbox(phone.page)).failed).toBe(0);

        /* The server answers again and the reopened outbox drains it, with no second
           copy on the device. */
        await phone.page.unroute(`${SYNC_URL}/**`);
        await phone.page.reload();
        await appReady(phone.page);
        await expect.poll(async () => (await serverSessions()).length, { timeout: 60_000 }).toBe(1);
        await expect.poll(async () => (await outbox(phone.page)).pending, { timeout: 30_000 }).toBe(0);
        expect((await readSnapshot(phone.page))?.sessions).toHaveLength(1, 'one copy, not two');

        /* The other device pulls it: this is the sync the person asked about. */
        await laptop.page.reload();
        await appReady(laptop.page);
        await expect.poll(async () => (await readSnapshot(laptop.page))?.sessions.length ?? 0, { timeout: 30_000 }).toBe(1);
    } finally {
        await phone.close();
        await laptop.close();
    }
});
