import { test, expect } from '@playwright/test';
import type { Page, Browser } from '@playwright/test';
import { DB_NAME, NUTRITION_DB_NAME, appReady, emptySnapshot, finishedSession, readSnapshot, runningSession, seed, writeSnapshot } from './load-helpers';

/* The restore gate.
 *
 * Every case here drives the real restore path with a file the app produced, and
 * interrupts the page at a durable IndexedDB boundary. The harness holds only
 * the transaction completion notification, checks the committed data, and
 * then reloads before the app advances.
 *
 * Two states are exercised, because they are different resume paths:
 *   journal-before-nutrition  the journal exists, the food log is not written yet
 *   journal-after-nutrition   the food log is written (its transaction recorded
 *                             the operation id), the workout half is not
 */

const PREVIEW = process.env.LOAD_BASE_URL || 'https://radi454.github.io/load-fitness-preview/';
const LIVE = 'https://radi454.github.io/load-fitness/';
const TARGET = 2137;

const sheet = (page: Page) => page.getByRole('dialog').last();

/* The names the build under test actually uses, taken from the same place the
 * rest of the suite takes them. Deriving them from the URL was wrong on a build
 * whose storage suffix does not appear in its path: the gate then watched
 * `load-db` while the app wrote `load-db-preview`, so it never saw the
 * transaction and never armed the interruption. */
function dbNames() {
    return { workout: DB_NAME, nutrition: NUTRITION_DB_NAME };
}

async function readNutrition(page: Page) {
    return page.evaluate(async (wantName) => {
        const want = wantName;
        const names = (await indexedDB.databases()).map((d) => d.name || '');
        const dbName = names.includes(want) ? want : (names.find((n) => n.startsWith('load-nutrition')) || want);
        /* Opened at whatever version the app left behind, not a pinned one: the
           nutrition database gained the outbox stores in version 3, and asking for
           an older version than the file on disk is a VersionError. The upgrade
           handler only runs for a database that does not exist yet. */
        const db: IDBDatabase = await new Promise<IDBDatabase>((res, rej) => {
            const r = indexedDB.open(dbName);
            r.onupgradeneeded = () => { const d = r.result; for (const s of ['entries', 'foods', 'meta', 'savedMeals']) if (!d.objectStoreNames.contains(s)) d.createObjectStore(s); };
            r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
        });
        const all = (s: string) => new Promise<any[]>((res) => { const q = db.transaction(s, 'readonly').objectStore(s).getAll(); q.onsuccess = () => res(q.result as any[]); q.onerror = () => res([]); });
        const meta = (k: string) => new Promise<any>((res) => { const q = db.transaction('meta', 'readonly').objectStore('meta').get(k); q.onsuccess = () => res(q.result ?? null); q.onerror = () => res(null); });
        const out = { entries: await all('entries'), settings: await meta('nutrition.settings'), lastOp: await meta('nutrition.lastOp') };
        db.close();
        return out;
    }, NUTRITION_DB_NAME);
}

async function stateOf(page: Page) {
    const snap = await readSnapshot(page);
    const nut = await readNutrition(page);
    return {
        sessions: snap?.sessions?.length ?? 0,
        open: snap?.active ? 1 : 0,
        entries: nut.entries.length,
        target: nut.settings?.targetKcal ?? null,
    };
}

/** A donor device: four sessions, an open session, one food entry, a target that
 *  is not the default. The file is the app's own export of that state. */
async function donorBackup(browser: Browser): Promise<string> {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await page.goto(PREVIEW);
    await appReady(page);
    await seed(page, emptySnapshot({
        settings: { ...emptySnapshot().settings, onboarded: true },
        sessions: [finishedSession('d1'), finishedSession('d2'), finishedSession('d3'), finishedSession('d4')],
        active: runningSession('open-1'),
    }));
    await page.goto('#nutrition');
    await page.getByRole('button', { name: 'Add your first meal' }).first().click();
    await sheet(page).getByRole('button', { name: 'Add from a label' }).click();
    const d = sheet(page);
    await d.getByLabel('Food name').fill('Restore food');
    await d.getByLabel('The amount the label is for').fill('100');
    await d.locator('select').selectOption('g');
    await d.getByLabel('Calories', { exact: true }).fill('629');
    await d.getByRole('button', { name: 'Save and add' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0, { timeout: 20_000 });
    await page.goto('#settings');
    await appReady(page);
    const row = page.locator('.ld-nt-settings-row').first();
    await row.locator('button').last().click();
    const dlg = sheet(page);
    await dlg.getByRole('textbox', { name: /Daily calorie target/ }).fill(String(TARGET));
    await dlg.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(row).toContainText(TARGET.toLocaleString('en-US'));
    const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download a backup file' }).click()]);
    const text = await (await import('node:fs/promises')).readFile((await file.path())!, 'utf8');
    await ctx.close();
    return text;
}

/** Hold the app at the selected durable boundary by withholding only the
 * transaction completion notification, not the actual commit. The test reads
 * both databases before it reloads and the hook is gone on the new document. */
async function armInterruption(page: Page, phase: 'journal-before-nutrition' | 'journal-after-nutrition') {
    await page.evaluate(({ phase, names }) => {
        const proto = IDBDatabase.prototype;
        const original = proto.transaction;
        proto.transaction = function (...args: Parameters<IDBDatabase['transaction']>) {
            const tx = original.apply(this, args);
            const wanted = phase === 'journal-before-nutrition' ? names.workout : names.nutrition;
            if (this.name !== wanted || tx.mode !== 'readwrite') return tx;
            const storeName = phase === 'journal-before-nutrition' ? 'state' : 'meta';
            if (!tx.objectStoreNames.contains(storeName)) return tx;
            const store = tx.objectStore(storeName);
            const originalPut = store.put;
            let opId: string | null = null;
            store.put = function (value: any, key?: IDBValidKey) {
                const request = originalPut.call(this, value, key);
                if (phase === 'journal-before-nutrition' && key === 'restore-journal') opId = value.opId;
                if (phase === 'journal-after-nutrition' && key === 'nutrition.lastOp') opId = value;
                return request;
            };
            tx.addEventListener('complete', event => {
                if (!opId) return;
                event.stopImmediatePropagation();
                document.documentElement.dataset.restoreGate = opId;
            }, { capture: true });
            return tx;
        };
    }, { phase, names: dbNames() });
}

async function readJournal(page: Page) {
    return page.evaluate(async (wantName) => {
        const db = await new Promise<IDBDatabase>((resolve, reject) => {
            const request = indexedDB.open(wantName);
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
        try {
            return await new Promise<any>((resolve, reject) => {
                const request = db.transaction('state').objectStore('state').get('restore-journal');
                request.onsuccess = () => resolve(request.result ?? null);
                request.onerror = () => reject(request.error);
            });
        } finally { db.close(); }
    }, DB_NAME);
}

test.describe('restore under interruption', () => {
    let backup = '';

    test.beforeAll(async ({ browser }) => {
        backup = await donorBackup(browser);
        const parsed = JSON.parse(backup);
        expect(parsed.data.settings.nutrition.targetKcal).toBe(TARGET);
        expect(parsed.data.foodEntries.length).toBe(1);
        expect(parsed.data.sessions.length).toBe(4);
    });

    for (const phase of ['journal-before-nutrition', 'journal-after-nutrition'] as const) {
        test(`an interruption ${phase} ends on the whole file, not a mix`, async ({ browser }) => {
            const ctx = await browser.newContext();
            const page = await ctx.newPage();
            await page.goto(PREVIEW);
            await appReady(page);
            await seed(page, emptySnapshot({ settings: { ...emptySnapshot().settings, onboarded: true } }));
            await page.goto('#settings');
            await appReady(page);
            await page.getByRole('button', { name: 'Restore this backup' }).first().click();
            await page.locator('textarea[aria-label="Import a backup file"]').fill(backup);
            await armInterruption(page, phase);
            await page.getByRole('button', { name: 'Restore this backup' }).last().click({ noWaitAfter: true });

            await expect(page.locator('html')).toHaveAttribute('data-restore-gate', /.+/);
            const opId = await page.locator('html').getAttribute('data-restore-gate');
            const journal = await readJournal(page);
            expect(journal.opId).toBe(opId);
            expect(JSON.parse(journal.nutritionText)).toEqual(JSON.parse(backup));
            const boundary = await stateOf(page);
            expect(boundary).toEqual(phase === 'journal-before-nutrition'
                ? { sessions: 0, open: 0, entries: 0, target: null }
                : { sessions: 0, open: 0, entries: 1, target: TARGET });
            expect((await readNutrition(page)).lastOp).toBe(phase === 'journal-before-nutrition' ? null : opId);
            await page.reload();
            await appReady(page);

            // Reopening finishes the restore: everything from the file, nothing missing.
            const after = await stateOf(page);
            console.log('AFTER_RESUME:', phase, JSON.stringify(after));
            expect(after, `state after resuming ${phase}`).toEqual({ sessions: 4, open: 1, entries: 1, target: TARGET });

            const file = JSON.parse(backup).data;
            const restored = await readSnapshot(page);
            expect(restored?.sessions.map(s => s.id).sort()).toEqual(file.sessions.map((s: any) => s.id).sort());
            expect(restored?.active).toMatchObject({ session: { id: file.active.session.id }, ex: file.active.ex, set: file.active.set });
            expect((await readNutrition(page)).entries).toEqual(file.foodEntries);
            expect(await readJournal(page)).toBeNull();

            // Importing the identical file again in merge mode adds nothing.
            await page.goto('#settings');
            await appReady(page);
            await page.getByRole('button', { name: 'Add this history to my log' }).first().click();
            await page.locator('textarea[aria-label="Import a backup file"]').fill(backup);
            await page.getByRole('button', { name: 'Add this history to my log' }).last().click();
            await expect(page.locator('.ld-msg').first()).toContainText(/added/i);
            expect((await readNutrition(page)).entries).toEqual(file.foodEntries);
            expect((await readSnapshot(page))?.sessions.map(s => s.id).sort()).toEqual(file.sessions.map((s: any) => s.id).sort());
            const again = await stateOf(page);
            expect(again, 'a second restore duplicated something').toEqual({ sessions: 4, open: 1, entries: 1, target: TARGET });
            await ctx.close();
        });
    }

    test('unified backup: erase both logs, reload during restore, recover both logs and target', async ({ browser }) => {
        const ctx = await browser.newContext();
        const page = await ctx.newPage();
        try {
            await page.goto(PREVIEW);
            await seed(page, emptySnapshot({ settings: { ...emptySnapshot().settings, onboarded: true }, sessions: [finishedSession('discard-training')] }));
            await page.goto('#settings');
            await page.getByRole('button', { name: 'Erase training data' }).click();
            await page.getByRole('button', { name: 'Tap again to erase' }).click();
            await expect.poll(async () => (await readSnapshot(page))?.sessions.length).toBe(0);
            // First recover the donor's data, then exercise both erase controls.
            async function startRestore() {
                await page.getByRole('button', { name: 'Restore this backup' }).first().click();
                await page.locator('textarea[aria-label="Import a backup file"]').fill(backup);
            }
            await startRestore();
            await page.getByRole('button', { name: 'Restore this backup' }).last().click();
            await expect(page.locator('.ld-msg').first()).toContainText(/restored/i);
            await page.getByRole('button', { name: 'Erase training data' }).click();
            await page.getByRole('button', { name: 'Tap again to erase' }).click();
            await expect.poll(async () => (await readSnapshot(page))?.sessions.length).toBe(0);
            await page.getByRole('button', { name: 'Erase', exact: true }).click();
            await page.getByRole('button', { name: 'Erase the food log, saved meals and target' }).click();
            await expect.poll(() => stateOf(page)).toEqual({ sessions: 0, open: 0, entries: 0, target: null });
            await startRestore();
            await armInterruption(page, 'journal-after-nutrition');
            await page.getByRole('button', { name: 'Restore this backup' }).last().click();
            await expect(page.locator('html')).toHaveAttribute('data-restore-gate', /.+/);
            const journal = await readJournal(page);
            expect((await readNutrition(page)).lastOp).toBe(journal.opId);
            expect(await stateOf(page)).toEqual({ sessions: 0, open: 0, entries: 1, target: TARGET });
            await page.reload();
            await appReady(page);
            expect(await stateOf(page)).toEqual({ sessions: 4, open: 1, entries: 1, target: TARGET });
            expect((await readNutrition(page)).entries).toEqual(JSON.parse(backup).data.foodEntries);
            expect(await readJournal(page)).toBeNull();
        } finally { await ctx.close(); }
    });
});

test.describe('storage isolation', () => {
    /* The two builds share one origin, so the database each half is judged by has
       to be named, not discovered: the preview writes `load-db-preview` and the
       live site writes `load-db`, and a reader that picks by name length reads the
       preview's data while it is judging the live page. Both halves run in a
       profile of their own, so nothing this test writes can reach another test. */
    const PREVIEW_DB = 'load-db-preview';
    const LIVE_DB = 'load-db';

    test('the preview and the live site do not share storage', async ({ browser }) => {
        const ctx = await browser.newContext();
        const page = await ctx.newPage();

        await page.goto(PREVIEW);
        await appReady(page);
        await seed(page, emptySnapshot({ settings: { ...emptySnapshot().settings, onboarded: true }, sessions: [finishedSession('preview-only')] }), PREVIEW_DB);
        await page.goto(LIVE);
        await appReady(page);
        const liveAfterPreview = await readSnapshot(page, LIVE_DB);

        await writeSnapshot(page, emptySnapshot({ settings: { ...emptySnapshot().settings, onboarded: true }, sessions: [finishedSession('live-only')] }), LIVE_DB);
        await page.goto(LIVE);
        await appReady(page);
        const liveOwn = await readSnapshot(page, LIVE_DB);

        await page.goto(PREVIEW);
        await appReady(page);
        const previewOwn = await readSnapshot(page, PREVIEW_DB);
        await ctx.close();

        expect(!!liveAfterPreview?.sessions?.some((s: any) => s.id === 'preview-only'), 'live site reads preview data').toBe(false);
        expect(!!liveOwn?.sessions?.some((s: any) => s.id === 'live-only'), 'live app keeps its own write').toBe(true);
        expect(!!previewOwn?.sessions?.some((s: any) => s.id === 'preview-only'), 'preview keeps its own write').toBe(true);
        expect(!!previewOwn?.sessions?.some((s: any) => s.id === 'live-only'), 'preview reads live data').toBe(false);
    });
});

test.describe('the food log on a device that already has training data', () => {
    test('a file from the Export button, restored onto a device with sessions', async ({ browser }) => {
        // Donor: one session, one food entry, a non-default target. Export is the
        // app's own button, so the file is exactly what a person would get.
        const donor = await browser.newContext();
        const a = await donor.newPage();
        await a.goto(PREVIEW);
        await appReady(a);
        await seed(a, emptySnapshot({ settings: { ...emptySnapshot().settings, onboarded: true }, sessions: [finishedSession('donor-session')] }));
        await a.goto('#nutrition');
        await a.getByRole('button', { name: 'Add your first meal' }).first().click();
        await sheet(a).getByRole('button', { name: 'Add from a label' }).click();
        const d = sheet(a);
        await d.getByLabel('Food name').fill('Exported food');
        await d.getByLabel('The amount the label is for').fill('100');
        await d.locator('select').selectOption('g');
        await d.getByLabel('Calories', { exact: true }).fill('210');
        await d.getByRole('button', { name: 'Save and add' }).click();
        await expect(a.getByRole('dialog')).toHaveCount(0, { timeout: 20_000 });
        await a.goto('#settings');
        await appReady(a);
        const row = a.locator('.ld-nt-settings-row').first();
        await row.locator('button').last().click();
        const dlg = sheet(a);
        await dlg.getByRole('textbox', { name: /Daily calorie target/ }).fill('1800');
        await dlg.getByRole('button', { name: 'Save', exact: true }).click();
        await a.waitForTimeout(400);
        const download = a.waitForEvent('download');
        await a.getByRole('button', { name: 'Export', exact: true }).click();
        const file = await download;
        const path = await file.path();
        const fs = await import('node:fs');
        const text = fs.readFileSync(path!, 'utf8');
        await donor.close();
        const parsed = JSON.parse(text);
        expect(parsed.data.settings.nutrition.targetKcal).toBe(1800);
        expect(parsed.data.foodEntries).toHaveLength(1);
        expect(parsed.data).not.toHaveProperty('sessions');
        console.log('EXPORT_SHAPE:', JSON.stringify(Object.keys(parsed)), 'data keys', JSON.stringify(Object.keys(parsed.data ?? {})));
        console.log('EXPORT_HAS_WORKOUT:', Array.isArray(parsed.data?.sessions) ? parsed.data.sessions.length : 'none');

        // Host: already has training data, then tries to restore the file.
        const host = await browser.newContext();
        const b = await host.newPage();
        await b.goto(PREVIEW);
        await appReady(b);
        await seed(b, emptySnapshot({ settings: { ...emptySnapshot().settings, onboarded: true }, sessions: [finishedSession('host-session')] }));
        await b.goto('#settings');
        await appReady(b);
        await b.getByRole('button', { name: 'Restore this backup' }).first().click();
        await b.locator('textarea[aria-label="Import a backup file"]').fill(text);
        await b.getByRole('button', { name: 'Restore this backup' }).last().click();
        await b.waitForTimeout(1500);
        const msg = (await b.locator('.ld-msg').first().innerText().catch(() => '')).replace(/\n/g, ' | ');
        console.log('RESTORE_ON_BUSY_DEVICE:', msg.slice(0, 300));
        const after = await stateOf(b);
        console.log('HOST_STATE_AFTER:', JSON.stringify(after));
        expect((await readSnapshot(b))?.sessions.map(s => s.id)).toEqual(['host-session']);
        expect(after, msg).toEqual({ sessions: 1, open: 0, entries: 1, target: 1800 });
        expect((await readNutrition(b)).entries).toEqual(parsed.data.foodEntries);
        await host.close();
    });
});
