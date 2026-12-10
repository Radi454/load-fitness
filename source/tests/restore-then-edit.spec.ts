import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { appReady, emptySnapshot, finishedSession, readSnapshot, seed } from './load-helpers';
import { installWriteProbe, readProbe, refuseNextWrite } from './write-probe';

/* What happens to a restore's result once the app is used again.
 *
 * A restore writes the whole snapshot outside the ordinary save path. The state
 * every later write is composed from has to be that restored snapshot, not the
 * one the app had before the restore, or the first ordinary edit after it writes
 * the pre-restore state back over the restored one and the restore is silently
 * undone.
 *
 * The two cases here are the ones a person hits without doing anything unusual:
 * finishing an interrupted restore and then changing a setting, and a recovery
 * whose write is refused.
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

async function changeUnitToPounds(page: Page): Promise<void> {
    await page.goto('./#settings');
    await appReady(page);
    await page.getByRole('button', { name: 'lb', exact: true }).click();
}

test.describe('after a restore, the next edit', () => {
    test('a setting changed after a finished restore does not put the pre-restore log back', async ({ page }) => {
        /* The device starts empty, and a killed restore leaves the journal that
           names the state the file carries. */
        await seed(page, emptySnapshot());
        await writeJournal(page, {
            opId: 'test-op-after-edit',
            id: 'test-journal-after-edit',
            mode: 'restore',
            startedAt: Date.now() - 60_000,
            snapshot: emptySnapshot({ sessions: [finishedSession('fixture-restored')] }),
            nutritionText: null,
        });

        /* The first open finishes the restore: the session is on the device. */
        await page.reload();
        await appReady(page);
        await expect.poll(async () => ((await readSnapshot(page))?.sessions ?? []).length, { timeout: 20_000 }).toBe(1);

        /* The first ordinary edit after it, made without reloading in between. */
        await changeUnitToPounds(page);
        await expect.poll(async () => (await readSnapshot(page))?.settings.unit, { timeout: 10_000 }).toBe('lb');

        /* Both edits are on the device: the setting and the restored session. */
        const afterEdit = await readSnapshot(page);
        expect(afterEdit?.settings.unit).toBe('lb');
        expect((afterEdit?.sessions ?? []).map((s) => s.id)).toEqual(['fixture-restored']);

        /* And they survive the next open, which is where a restore that the save
           path never learned about gets written back over. */
        await page.reload();
        await appReady(page);
        const afterReload = await readSnapshot(page);
        expect(afterReload?.settings.unit).toBe('lb');
        expect((afterReload?.sessions ?? []).map((s) => s.id)).toEqual(['fixture-restored']);
    });

    test('a recovery whose write is refused shows the device, not the file', async ({ page }) => {
        await seed(page, emptySnapshot({ sessions: [finishedSession('device-only')] }));
        await installWriteProbe(page);

        /* Arm the refusal against the recovery's own write: it carries the file's
           session, and nothing else on this device does. */
        await refuseNextWrite(page, 1);

        await writeJournal(page, {
            opId: 'test-op-refused',
            id: 'test-journal-refused',
            mode: 'restore',
            startedAt: Date.now() - 60_000,
            snapshot: emptySnapshot({ sessions: [finishedSession('restored-target')] }),
            nutritionText: null,
        });

        await page.reload();
        await appReady(page);

        /* The write really was refused. */
        await expect.poll(async () => (await readProbe(page)).failed, { timeout: 20_000 }).toBeGreaterThan(0);

        /* What is on screen and on disk is what the device actually holds: the
           file's session is neither shown as if it had landed nor written later. */
        const shown = await readSnapshot(page);
        expect((shown?.sessions ?? []).map((s) => s.id)).toEqual(['device-only']);

        await page.waitForTimeout(900);
        const later = await readSnapshot(page);
        expect((later?.sessions ?? []).map((s) => s.id)).toEqual(['device-only']);
    });
});
