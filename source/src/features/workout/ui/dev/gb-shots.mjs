/* Screenshots of the Glacier Blue gym session, in both languages at both widths.
 *
 *   node gb-shots.mjs [--no-build] [--out DIR]
 *
 * It builds the dev bundle, serves it, seeds one running session in the app's own
 * IndexedDB record, and drives the real screen with real clicks: the working set,
 * the ⓘ sheet, the rest, and the summary. Nothing here fakes a rendering. */
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { startServer } from '../../../../../scripts/serve.mjs';

const sourceDir = process.cwd();
const outIdx = process.argv.indexOf('--out');
const outDir = outIdx > -1 ? process.argv[outIdx + 1] : '/downloads/gb-shots';
const dist = path.join(sourceDir, '.tmp/devdist');

if (!process.argv.includes('--no-build')) {
    await new Promise((resolve, reject) => {
        const p = spawn('node', ['scripts/build.mjs', '--dev'], { cwd: sourceDir, stdio: ['ignore', 'ignore', 'inherit'] });
        p.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`build failed: ${code}`))));
    });
}

await mkdir(outDir, { recursive: true });
const server = await startServer({ root: dist });
const base = server.url;
const browser = await chromium.launch({ channel: 'chrome', args: ['--no-sandbox', '--disable-dev-shm-usage'] });

const now = Date.now();
const set = (o = {}) => ({ reps: 8, weight: 60, rir: 2, at: 0, done: false, kind: 'work', ...o });

function snapshot(lang) {
    return {
        settings: {
            lang, theme: 'light', unit: 'kg', defaultRest: 90, activeSet: 40,
            sound: false, vibrate: false, barStep: 2.5,
            equipment: ['barbell', 'dumbbell', 'bench', 'machine', 'cable', 'pullup-bar', 'kettlebell', 'band', 'bodyweight'],
            place: 'gym', timeMin: 45, level: 'beginner', onboarded: true,
            defaultWeight: 60, defaultReps: 8, measureSetTime: false,
            keepAwake: false, restAlert: false,
            planId: null, planDay: 0, planCycle: 1,
        },
        /* One earlier session, so «آخر مرة» and «رقم قياسي» have something to read. */
        sessions: [{
            id: 'gb-history', at: now - 86_400_000, end: now - 86_400_000 + 2_700_000, name: 'Upper A',
            entries: [{ exId: 'bench-press', target: [8, 12], rest: 90, active: 40, sets: [set({ reps: 8, weight: 60, done: true, at: now - 86_400_000 })] }],
        }],
        templates: [], body: [], checkins: [], cardio: [],
        active: {
            session: {
                id: 'gb-live', at: now - 12 * 60_000, name: 'Upper A',
                entries: [
                    { exId: 'bench-press', target: [8, 12], rest: 90, active: 40, sets: [
                        set({ reps: 8, weight: 60, done: true, at: now - 6 * 60_000, startedAt: now - 6 * 60_000 - 31_000, finishedAt: now - 6 * 60_000, restMs: 90_000 }),
                        set(), set(), set(),
                    ] },
                    { exId: 'push-up', target: [10, 15], rest: 60, active: 40, sets: [set({ reps: 12, weight: 0 }), set({ reps: 12, weight: 0 })] },
                ],
            },
            ex: 0, set: 1, phase: 'ready',
            endsAt: null, pausedLeft: null, startedAt: now - 12 * 60_000,
            /* The set is 22 s in, which is the state the reference shows. */
            setStartedAt: now - 22_000, setFinishedAt: null,
            restStartedAt: null, restingEx: null, restingSet: null, draft: null,
        },
        updatedAt: now,
    };
}

async function open(width, lang) {
    const context = await browser.newContext({ viewport: { width, height: 844 }, deviceScaleFactor: 2, locale: lang === 'en' ? 'en-GB' : 'ar-EG' });
    const page = await context.newPage();
    page.on('pageerror', (e) => { throw new Error(`page error: ${e.message}`); });
    await page.goto(base);
    await page.waitForSelector('.ld-app', { timeout: 30_000 });
    await page.waitForTimeout(900);
    await page.evaluate(async (snap) => {
        const db = await new Promise((resolve, reject) => {
            const req = indexedDB.open('load-db', 1);
            req.onupgradeneeded = () => { const d = req.result; if (!d.objectStoreNames.contains('state')) d.createObjectStore('state'); };
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
        });
        await new Promise((resolve, reject) => {
            const tx = db.transaction('state', 'readwrite');
            tx.objectStore('state').put(snap, 'snapshot');
            tx.oncomplete = resolve;
            tx.onerror = () => reject(tx.error);
        });
        db.close();
    }, snapshot(lang));
    await page.goto(`${base}?tab=session`);
    await page.waitForSelector('.gb-gym', { timeout: 30_000 });
    await page.waitForTimeout(700);
    return { context, page };
}

const shot = async (page, name) => {
    await page.screenshot({ path: path.join(outDir, `${name}.png`) });
    console.log('shot', name);
};

for (const width of [390, 360]) {
    for (const lang of ['ar', 'en']) {
        const { context, page } = await open(width, lang);
        await shot(page, `${lang}-${width}-session`);

        /* ⓘ next to the name: the licensed drawing, the steps, the muscles, the
           mistakes. Closing it must land back on the same set. */
        await page.locator('.gb-gym-icon').first().click();
        await page.waitForSelector('.gb-info-art');
        await shot(page, `${lang}-${width}-info`);
        const beforeClose = await page.locator('[data-gym="timer"]').innerText();
        await page.locator('.ld-sheet').last().getByRole('button', { name: /^(close|قفل|إغلاق)$/i }).first().click().catch(async () => {
            await page.keyboard.press('Escape');
        });
        await page.waitForTimeout(300);
        const afterClose = await page.locator('[data-gym="timer"]').innerText();
        console.log(`${lang}-${width}: timer before ⓘ ${beforeClose}, after closing ${afterClose}`);

        /* The save, then the rest. The rest is then reopened half way through, so
           the picture shows a ring with the arc in it and the deadline surviving a
           reload rather than a countdown that starts again. */
        await page.locator('button.ld-gm-primary').click();
        await page.waitForSelector('[data-gym="rest-timer"]', { timeout: 10_000 });
        await page.evaluate(async () => {
            const db = await new Promise((resolve, reject) => {
                const req = indexedDB.open('load-db', 1);
                req.onsuccess = () => resolve(req.result);
                req.onerror = () => reject(req.error);
            });
            const snap = await new Promise((resolve, reject) => {
                const tx = db.transaction('state', 'readonly');
                const req = tx.objectStore('state').get('snapshot');
                req.onsuccess = () => resolve(req.result);
                req.onerror = () => reject(req.error);
            });
            const t = Date.now();
            snap.active = { ...snap.active, phase: 'rest', restStartedAt: t - 45_000, endsAt: t + 45_000 };
            await new Promise((resolve, reject) => {
                const tx = db.transaction('state', 'readwrite');
                tx.objectStore('state').put(snap, 'snapshot');
                tx.oncomplete = resolve;
                tx.onerror = () => reject(tx.error);
            });
            db.close();
        });
        await page.goto(`${base}?tab=session`);
        await page.waitForSelector('[data-gym="rest-timer"]', { timeout: 15_000 });
        await page.waitForTimeout(600);
        await shot(page, `${lang}-${width}-rest`);

        /* The summary: the ⋯ menu's Finish session opens it. */
        await page.locator('.gb-gym-icon').last().click();
        await page.waitForSelector('.ld-sheet');
        const finish = page.locator('.ld-sheet').last().getByRole('button', { name: /^(finish session|إنهاء الحصة)$/i }).first();
        await finish.click();
        await page.waitForSelector('[data-gym="summary-session"]');
        await page.waitForTimeout(400);
        await shot(page, `${lang}-${width}-summary`);
        const sheetBg = await page.locator('.ld-sheet').last().evaluate((el) => getComputedStyle(el).backgroundColor);
        const sheetText = await page.locator('.ld-sheet').last().evaluate((el) => getComputedStyle(el).color);
        console.log(`${lang}-${width}: summary sheet background ${sheetBg}, text ${sheetText}`);
        await context.close();
    }
}

await browser.close();
process.exit(0);
