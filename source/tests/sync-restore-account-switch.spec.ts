/* A backup restore that is finishing while another tab switches accounts must stop, not
 * carry on into the new account (11 December 2026).
 *
 * The user's reproduction: a backup restore is interrupted, the tab is opened again and
 * resumes it, and while that is running another tab signs out and signs in as B. On the
 * build before the fix a locked tab started a pull after the restore finished, and B's
 * record appeared inside A's IndexedDB.
 *
 * The journal branch of the first load writes through the queue and can take real time,
 * so it needs the same identity check the rest of the load has, and a locked tab must
 * not continue the load or start a workout client at all.
 *
 * NAMED HONESTLY: this is a property guard, not a red-before. It was run against a
 * worktree built from 18e0d06, the commit before the two checks it covers, and it is
 * green there too, with an eight-second watch on the tab's requests. The user's own run
 * did reproduce the leak on that build; this synthetic journal does not, so the guard
 * holds the property without proving the fix.
 *
 * What this asserts:
 *   - the tab locks when the account changes while the restore is finishing;
 *   - no request from it carries the account that signed in meanwhile;
 *   - A's database holds none of B's sessions.
 */
import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { BASE_URL, SKIP, deviceDbFor, emptyAccount, signIn, signInHere, signOut, snapshotIn, withDb } from './sync-helpers';

test.skip(SKIP, 'needs the local stack: npm run test:e2e:sync');

/* The journal a killed restore leaves: the end state, under the key the next open looks
 * for. Written into the account's own database, which is where a restore writes. */
const writeJournal = (page: Page, dbName: string, sessionId: string) => page.evaluate(async ({ name, id }) => {
    const db: IDBDatabase = await new Promise((resolve, reject) => {
        const req = indexedDB.open(name);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
    const record = {
        opId: `test-op-${id}`,
        id: `test-journal-${id}`,
        mode: 'restore',
        startedAt: Date.now() - 60_000,
        snapshot: {
            settings: {}, templates: [], body: [], checkins: [], cardio: [], active: null,
            sessions: [{ id, name: 'restored', startedAt: Date.now() - 3_600_000, endedAt: Date.now() - 3_000_000, exercises: [] }],
        },
        nutritionText: null,
    };
    await new Promise<void>((resolve, reject) => {
        const tx = db.transaction('state', 'readwrite');
        tx.objectStore('state').put(record, 'restore-journal');
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
    });
    db.close();
}, { name: dbName, id: sessionId });

test('a restore finishing after another account signed in locks instead of pulling for it', async ({ page, context }) => {
    await emptyAccount();
    await withDb((client) => client.query('truncate public.nutrition_entries, public.nutrition_targets, public.op_ids'));

    /* A signs in, so the device has A's database, and a killed restore leaves its
       journal in it. */
    const userA = await signIn(page, 'a');
    const dbA = await deviceDbFor(page, userA);
    expect(dbA, "A must have opened its own database").not.toBeNull();
    await writeJournal(page, dbA as string, 'restored-fixture-1');
    await page.close();

    /* The tab under test opens on that journal with IndexedDB held, so the restore is
       still finishing when the other tab switches accounts. */
    const first = await context.newPage();
    await first.addInitScript(() => {
        /* The third open is the one inside the restore: the first two are the initial
           read and the journal read, and holding the restore itself is what puts the
           account switch after the load's earlier checks rather than before them. */
        const open = IDBFactory.prototype.open;
        let release: () => void = () => {};
        (window as unknown as { __releaseIdb: () => void }).__releaseIdb = () => release();
        const gate = new Promise<void>((resolve) => { release = resolve; });
        let seen = 0;
        IDBFactory.prototype.open = function (this: IDBFactory, ...args: unknown[]) {
            seen += 1;
            if (seen !== 3) return (open as (...a: unknown[]) => IDBOpenDBRequest).apply(this, args);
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
    await expect.poll(() => first.evaluate(() => typeof (window as unknown as { __releaseIdb?: () => void }).__releaseIdb)).toBe('function');

    /* The switch, in another tab, while the restore is stuck. B records something of
       its own, so a leak would have a row to show. */
    const second = await context.newPage();
    await second.goto(BASE_URL);
    await signOut(second);
    const userB = await signInHere(second, 'b');
    expect(userB).not.toBe(userA);


    /* The restore finishes now. */
    await first.evaluate(() => (window as unknown as { __releaseIdb: () => void }).__releaseIdb());

    await expect(first.locator('[data-load-account-lock]'), 'the tab must lock, not finish the load into the account that signed in meanwhile')
        .toBeVisible({ timeout: 30_000 });
    /* The pass a locked tab must not run comes after the restore finishes, so the tab
       is watched for a moment rather than read once: an assertion taken at the instant
       the lock appears cannot see a request that follows it. */
    const watchUntil = Date.now() + 8_000;
    while (Date.now() < watchUntil) await first.waitForTimeout(500);
    expect(tokenOwners.filter((sub) => sub === userB), "a request from the restoring tab carried the other account's token").toEqual([]);
    /* A's database holds nothing but what A restored: read from the other tab, because
       the locked one shows the lock screen and the database is the same one either way. */
    const aSessions = (await snapshotIn(second, dbA as string))?.sessions.map((s) => s.id) ?? [];
    /* The restore did not land: the tab locked before it finished, so nothing was
       written into A's database, and the journal is still there for the next open under
       A. A restore that completed here would have written the new account's view into
       the old account's database. */
    expect(aSessions, "a tab that locked must not write the restore into the old account's database").toEqual([]);
});
