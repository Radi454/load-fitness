import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { appReady, emptySnapshot, finishedSession, settle } from './load-helpers';

/* Storage isolation, on the built site.
 *
 * The preview build carries a storage suffix so it cannot read or write the data
 * real users already have in the live app on the same origin. This test seeds the
 * production database with a distinctive session, boots the build under test, and
 * checks two things:
 *
 *   - the build's own database is the one it reads (the harness and the app agree
 *     on which database is in play), and
 *   - when the build carries a suffix, the seeded production data is still there
 *     and untouched: the app did not read it and did not overwrite it.
 *
 * On the production build itself the same test asserts the opposite, that the
 * seeded log is the one the app shows, so a pass is never vacuous.
 */

async function dbNames(page: Page): Promise<string[]> {
    return page.evaluate(async () => {
        const list = indexedDB.databases ? await indexedDB.databases() : [];
        return list.map((d) => d.name || '').filter((n) => n.indexOf('load-db') === 0);
    });
}

async function seedProductionDb(page: Page): Promise<void> {
    await page.goto('./');
    await page.evaluate(async (snap) => {
        const db: IDBDatabase = await new Promise((resolve, reject) => {
            const req = indexedDB.open('load-db', 1);
            req.onupgradeneeded = () => {
                const d = req.result;
                if (!d.objectStoreNames.contains('state')) d.createObjectStore('state');
            };
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
        });
        await new Promise<void>((resolve, reject) => {
            const tx = db.transaction('state', 'readwrite');
            tx.objectStore('state').put(snap, 'snapshot');
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
        });
        db.close();
    }, emptySnapshot({ sessions: [finishedSession('fixture-production')] }));
}

async function readDb(page: Page, name: string): Promise<string[] | null> {
    return page.evaluate(async (dbName) => {
        const names = (indexedDB.databases ? await indexedDB.databases() : []).map((d) => d.name || '');
        if (names.indexOf(dbName) === -1) return null;
        const db: IDBDatabase = await new Promise((resolve, reject) => {
            const req = indexedDB.open(dbName);
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
        });
        const value = await new Promise<{ sessions?: { id: string }[] } | null>((resolve) => {
            try {
                const tx = db.transaction('state', 'readonly');
                const req = tx.objectStore('state').get('snapshot');
                req.onsuccess = () => resolve((req.result as { sessions?: { id: string }[] }) ?? null);
                req.onerror = () => resolve(null);
            } catch {
                resolve(null);
            }
        });
        db.close();
        return (value?.sessions ?? []).map((s) => s.id);
    }, name);
}

test.describe('storage isolation', () => {
  test('a suffixed build never reads or overwrites the production database', async ({ page }) => {
    await seedProductionDb(page);

    await page.goto('./');
    await appReady(page);
    await settle(page);

    const names = await dbNames(page);
    const suffixed = names.filter((n) => n !== 'load-db').sort((a, b) => b.length - a.length)[0] || null;

    // The production data is where the test put it, whoever reads it next.
    expect(await readDb(page, 'load-db')).toEqual(['fixture-production']);

    if (!suffixed) {
      // Production build: it must be the database the app reads and shows.
      await expect(page.getByText('Fixture session').first()).toBeVisible();
      return;
    }

    // Preview build: its own database exists, and it does not hold the live data.
    expect(names).toContain(suffixed);
    expect(await readDb(page, suffixed)).toEqual([]);
    await expect(page.getByText('Fixture session')).toHaveCount(0);
  });
});
