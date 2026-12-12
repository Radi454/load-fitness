import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { appReady, emptySnapshot, finishedSession, seed } from './load-helpers';

/* An interrupted restore, on the built site.
 *
 * The two halves live in two databases, so a restore is a journaled write: the
 * end state goes into the workout database under `restore-journal` first, then
 * each half is applied, then the journal is cleared. A page killed after the
 * journal write leaves that record behind, and the next open has to finish it.
 *
 * This test writes the journal exactly as a killed restore would leave it, then
 * opens the app twice: the first open must finish the restore, the second must
 * find nothing left to do. Running it twice must not double anything.
 */

async function workoutDbName(page: Page): Promise<string> {
    return page.evaluate(async () => {
        const list = indexedDB.databases ? await indexedDB.databases() : [];
        const names = list
            .map((d) => d.name || '')
            .filter((n) => n.indexOf('load-db') === 0)
            .sort((a, b) => b.length - a.length);
        return names[0] || 'load-db';
    });
}

async function writeJournal(page: Page, journal: unknown): Promise<void> {
    const name = await workoutDbName(page);
    await page.evaluate(
        async ({ dbName, record }) => {
            const db: IDBDatabase = await new Promise((resolve, reject) => {
                const req = indexedDB.open(dbName);
                req.onsuccess = () => resolve(req.result);
                req.onerror = () => reject(req.error);
            });
            await new Promise<void>((resolve, reject) => {
                const tx = db.transaction('state', 'readwrite');
                tx.objectStore('state').put(record, 'restore-journal');
                tx.oncomplete = () => resolve();
                tx.onerror = () => reject(tx.error);
                tx.onabort = () => reject(tx.error);
            });
            db.close();
        },
        { dbName: name, record: journal },
    );
}

async function readJournal(page: Page): Promise<unknown> {
    const name = await workoutDbName(page);
    return page.evaluate(
        async ({ dbName }) => {
            const db: IDBDatabase = await new Promise((resolve, reject) => {
                const req = indexedDB.open(dbName);
                req.onsuccess = () => resolve(req.result);
                req.onerror = () => reject(req.error);
            });
            const value = await new Promise<unknown>((resolve, reject) => {
                const tx = db.transaction('state', 'readonly');
                const req = tx.objectStore('state').get('restore-journal');
                req.onsuccess = () => resolve(req.result ?? null);
                req.onerror = () => reject(req.error);
            });
            db.close();
            return value;
        },
        { dbName: name },
    );
}

async function snapshotSessions(page: Page): Promise<string[]> {
    const name = await workoutDbName(page);
    return page.evaluate(
        async ({ dbName }) => {
            const db: IDBDatabase = await new Promise((resolve, reject) => {
                const req = indexedDB.open(dbName);
                req.onsuccess = () => resolve(req.result);
                req.onerror = () => reject(req.error);
            });
            const value = await new Promise<{ sessions?: { id: string }[] } | null>((resolve, reject) => {
                const tx = db.transaction('state', 'readonly');
                const req = tx.objectStore('state').get('snapshot');
                req.onsuccess = () => resolve((req.result as { sessions?: { id: string }[] }) ?? null);
                req.onerror = () => reject(req.error);
            });
            db.close();
            return (value?.sessions ?? []).map((s) => s.id);
        },
        { dbName: name },
    );
}

test.describe('restore interruption', () => {
  test('a journal left by a killed restore is finished on the next open, exactly once', async ({ page }) => {
    // Start from an empty log, then leave the journal a killed restore would leave.
    await seed(page, emptySnapshot());
    expect(await snapshotSessions(page)).toEqual([]);

    await writeJournal(page, {
      opId: 'test-op-1',
      id: 'test-journal-1',
      mode: 'restore',
      startedAt: Date.now() - 60_000,
      snapshot: emptySnapshot({ sessions: [finishedSession('fixture-restored')] }),
      nutritionText: null,
    });

    await page.reload();
    await appReady(page);
    await expect.poll(async () => (await snapshotSessions(page)).length, { timeout: 20_000 }).toBe(1);
    expect(await snapshotSessions(page)).toEqual(['fixture-restored']);
    expect(await readJournal(page)).toBeNull();

    // A second open finds nothing to finish and does not double the log.
    await page.reload();
    await appReady(page);
    expect(await snapshotSessions(page)).toEqual(['fixture-restored']);
    expect(await readJournal(page)).toBeNull();
  });

  test('a resume that runs twice converges instead of doubling the log', async ({ page }) => {
    await seed(page, emptySnapshot({ sessions: [finishedSession('fixture-restored')] }));

    // The same journal written twice, as a slow device would leave it.
    for (const id of ['test-journal-a', 'test-journal-b']) {
      await writeJournal(page, {
        opId: 'test-op-2',
        id,
        mode: 'merge',
        startedAt: Date.now() - 30_000,
        snapshot: emptySnapshot({ sessions: [finishedSession('fixture-restored')] }),
        nutritionText: null,
      });
      await page.reload();
      await appReady(page);
      await expect.poll(async () => (await snapshotSessions(page)).length, { timeout: 20_000 }).toBe(1);
    }

    expect(await snapshotSessions(page)).toEqual(['fixture-restored']);
    expect(await readJournal(page)).toBeNull();
  });
});
