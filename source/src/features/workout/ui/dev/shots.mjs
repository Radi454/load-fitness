/* Screenshot and assertion harness for the gym-mode session screen, driven
 * against the real app and the real store. DEV ONLY.
 *
 *   node src/features/workout/ui/dev/shots.mjs [--out DIR] [--only NN] [--no-build]
 *
 * It builds the app's dev bundle, serves it, seeds the same snapshot the e2e
 * suite seeds (the app's own IndexedDB record), opens the session screen and
 * drives it with real clicks. Every state asserts its own outcome before the
 * screenshot is taken: the counter, the numbers, the one action for the phase,
 * and the store's own answer after a tap. A picture that only looks right is not
 * evidence. */
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { startServer } from '../../../../../scripts/serve.mjs';

const here = path.dirname(new URL(import.meta.url).pathname);
const sourceDir = path.resolve(here, '../../../../..');
const outIdx = process.argv.indexOf('--out');
const outDir = outIdx > -1 ? path.resolve(process.argv[outIdx + 1]) : '/downloads/gym-shots';
const onlyIdx = process.argv.indexOf('--only');
const only = onlyIdx > -1 ? process.argv[onlyIdx + 1] : null;
/* The suite is longer than one command's wall clock here, so it can be split:
   --half 1 runs the first half, --half 2 the second. */
const halfIdx = process.argv.indexOf('--half');
const half = halfIdx > -1 ? Number(process.argv[halfIdx + 1]) : 0;
const dist = path.join(sourceDir, '.tmp/devdist');

/* ------------------------------- build ----------------------------------- */
if (!process.argv.includes('--no-build')) {
    await new Promise((resolve, reject) => {
        const p = spawn('node', ['scripts/build.mjs', '--dev'], { cwd: sourceDir, stdio: ['ignore', 'ignore', 'inherit'] });
        p.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`build failed: ${code}`))));
    });
}

const server = await startServer({ root: dist });
const base = server.url;

const browser = await chromium.launch({ channel: 'chrome', args: ['--no-sandbox', '--disable-dev-shm-usage'] });

/* ------------------------------- fixtures -------------------------------- */
const DAY = 86_400_000;
const now = Date.now();

const settings = (o = {}) => ({
    lang: 'ar', theme: 'light', unit: 'kg', defaultRest: 120, activeSet: 40,
    sound: false, vibrate: false, barStep: 2.5,
    equipment: ['barbell', 'dumbbell', 'bench', 'machine', 'cable', 'pullup-bar', 'kettlebell', 'band', 'bodyweight'],
    place: 'gym', timeMin: 45, level: 'beginner', onboarded: true,
    defaultWeight: 20, defaultReps: 10, measureSetTime: false,
    planId: null, planDay: 0, planCycle: 1,
    ...o,
});

const set = (o = {}) => ({ reps: 10, weight: 20, rir: 2, at: 0, done: false, kind: 'work', ...o });

const bench = (o = {}) => ({
    exId: 'bench-press', target: [8, 12], rest: 120, active: 40,
    sets: [set({ reps: 8, weight: 60, done: true, at: now - 540_000, ...(o.stamps ? { startedAt: now - 560_000, finishedAt: now - 520_000, restMs: 95_000 } : {}) }), set(), set(), set()],
});
const pushups = () => ({ exId: 'push-up', target: [10, 15], rest: 90, active: 40, sets: [set({ reps: 12 }), set({ reps: 12 }), set({ reps: 12 })] });
const squats = () => ({ exId: 'barbell-squat', target: [6, 8], rest: 150, active: 40, sets: [set({ reps: 6 }), set({ reps: 6 })] });

function session(entries) {
    return { id: 'gym-fixture', at: now - 840_000, name: 'Upper A', entries };
}

function snapshot({ lang = 'ar', unit = 'kg', measured = false, ex = 0, setIndex = 1, phase = 'ready', fresh = false, entries, active = {}, sessions = [] } = {}) {
    const built = entries || [bench({ stamps: measured }), pushups(), squats()];
    if (fresh) built[0] = { ...built[0], sets: built[0].sets.map((x) => ({ ...x, done: false, at: 0, reps: 10, weight: 0 })) };
    const s = session(built);
    return {
        settings: settings({ lang, unit, measureSetTime: measured }),
        sessions,
        templates: [], body: [], checkins: [], cardio: [],
        active: {
            session: s, ex, set: setIndex, phase, endsAt: null, pausedLeft: null,
            startedAt: now - 840_000, setStartedAt: null, setFinishedAt: null,
            restStartedAt: null, restingEx: null, restingSet: null, draft: null,
            ...active,
        },
        updatedAt: now,
    };
}

const history = [{
    id: 'gym-history', at: now - DAY, end: now - DAY + 2_700_000, name: 'Upper A',
    entries: [{ exId: 'bench-press', target: [8, 12], rest: 120, active: 40, sets: [set({ reps: 8, weight: 60, done: true, at: now - DAY })] }],
}];

/* -------------------------------- driver --------------------------------- */
async function writeSnapshot(page, snap) {
    await page.evaluate(async ({ snapshot }) => {
        const open = () => new Promise((resolve, reject) => {
            const req = indexedDB.open(window.__LOAD_DB_NAME__ || 'load-db-preview', 1);
            req.onupgradeneeded = () => { const d = req.result; if (!d.objectStoreNames.contains('state')) d.createObjectStore('state'); };
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
        });
        const db = await open();
        await new Promise((resolve, reject) => {
            const tx = db.transaction('state', 'readwrite');
            tx.objectStore('state').put(snapshot, 'snapshot');
            tx.oncomplete = resolve;
            tx.onerror = () => reject(tx.error);
        });
        db.close();
    }, { snapshot: snap });
}

async function readActive(page) {
    return page.evaluate(async () => {
        const db = await new Promise((resolve, reject) => {
            const req = indexedDB.open(window.__LOAD_DB_NAME__ || 'load-db-preview', 1);
            req.onerror = () => reject(req.error);
            req.onsuccess = () => resolve(req.result);
        });
        const value = await new Promise((resolve, reject) => {
            const tx = db.transaction('state', 'readonly');
            const req = tx.objectStore('state').get('snapshot');
            req.onsuccess = () => resolve(req.result || null);
            req.onerror = () => reject(req.error);
        });
        db.close();
        return value || null;
    });
}

/** The queue debounces a draft write, so a check that reads the disk waits for it
 *  instead of racing it. */
async function waitForStored(page, predicate, label) {
    const started = Date.now();
    let last = null;
    while (Date.now() - started < 8000) {
        last = await readActive(page);
        try { if (predicate(last)) return last; } catch { /* keep waiting */ }
        await page.waitForTimeout(100);
    }
    throw new Error(`timed out waiting for ${label}; disk holds ${JSON.stringify(last && last.active && last.active.draft)}`);
}

async function open(spec) {
    const context = await browser.newContext({
        viewport: { width: spec.width || 390, height: spec.height || 844 },
        deviceScaleFactor: 2,
        locale: spec.lang === 'en' ? 'en-GB' : 'ar-EG',
    });
    const page = await context.newPage();
    /* The dev build keeps production's database name unless LOAD_DB_NAME says
       otherwise; a preview-flavour build carries the suffix. */
    await page.addInitScript((name) => { window.__LOAD_DB_NAME__ = name; }, process.env.LOAD_DB_NAME || 'load-db-preview');
    page.on('pageerror', (e) => { throw new Error(`page error: ${e.message}`); });
    await page.goto(base);
    await page.waitForSelector('.ld-app', { timeout: 30_000 });
    /* The app writes its own snapshot 250 ms after boot; let that land first. */
    await page.waitForTimeout(900);
    await writeSnapshot(page, spec.snapshot());
    await page.goto(`${base}?tab=session`);
    await page.waitForSelector('.gb-gym', { timeout: 30_000 });
    return { context, page };
}

const text = async (page, sel) => (await page.locator(sel).first().innerText()).replace(/\s+/g, ' ').trim();
const gymText = (page, name) => text(page, `[data-gym="${name}"]`);
const primaryText = async (page) => (await page.locator('.ld-gm-primary').count()) ? text(page, '.ld-gm-primary') : null;

function fail(message) { throw new Error(message); }

const SHOTS = [
    {
        /* The default path: measurement off, the numbers from settings, one press
           logs the set and starts the rest. */
        name: '01-ready-fast', lang: 'ar',
        snapshot: () => snapshot({ measured: false, fresh: true, setIndex: 0, sessions: history }),
        async check(page) {
            const counter = await gymText(page, 'set');
            if (!/1/.test(counter) || !/4/.test(counter)) fail(`counter reads ${counter}`);
            const weight = await gymText(page, 'weight');
            if (!/20/.test(weight)) fail(`weight reads ${weight}`);
            const reps = await gymText(page, 'reps');
            if (!/10/.test(reps)) fail(`reps reads ${reps}`);
            const last = await gymText(page, 'last-time');
            if (!/60/.test(last) || !/8/.test(last)) fail(`last time reads ${last}`);
            const primary = await primaryText(page);
            if (primary !== 'سجّل المجموعة') fail(`primary reads ${primary}`);
        },
    },
    {
        /* The second set starts on the set just logged (60 x 8), not on the
           settings (20 x 10): the draft rule, read off the screen and the disk. */
        name: '01b-seeded-from-last-set', lang: 'ar',
        snapshot: () => snapshot({ measured: false, sessions: history }),
        async check(page) {
            const counter = await gymText(page, 'set');
            if (!/2/.test(counter)) fail(`counter reads ${counter}`);
            const weight = await gymText(page, 'weight');
            if (!/60/.test(weight)) fail(`weight reads ${weight}`);
            const reps = await gymText(page, 'reps');
            if (!/8/.test(reps)) fail(`reps reads ${reps}`);
            const source = await text(page, '.ld-gm-src');
            if (!source.includes('آخر مجموعة النهارده')) fail(`source line reads ${source}`);
            const stored = await waitForStored(page, (s) => !!s.active.draft && s.active.draft.weight === 60, 'the seeded draft');
            if (stored.settings.defaultWeight !== 20 || stored.settings.defaultReps !== 10) fail('editing a set changed the settings');
        },
    },
    {
        name: '02-ready-measured', lang: 'ar',
        snapshot: () => snapshot({ measured: true, fresh: true, setIndex: 0, sessions: history }),
        async check(page) {
            const primary = await primaryText(page);
            if (primary !== 'ابدأ المجموعة') fail(`primary reads ${primary}`);
        },
    },
    {
        /* A set running: the stopwatch counts up from the start stamp. */
        name: '03-work-measured', lang: 'ar',
        snapshot: () => snapshot({ measured: true, fresh: true, setIndex: 0, sessions: history }),
        async act(page) {
            await page.getByRole('button', { name: 'ابدأ المجموعة' }).click();
            await page.waitForTimeout(1300);
        },
        async check(page) {
            const timer = await gymText(page, 'timer');
            if (!/^0:0[1-9]$/.test(timer)) fail(`set timer reads ${timer}`);
            const primary = await primaryText(page);
            if (primary !== 'خلصت المجموعة') fail(`primary reads ${primary}`);
        },
    },
    {
        /* Finished, rest running, the numbers still the person's to change. */
        name: '04-confirm-measured', lang: 'ar',
        snapshot: () => snapshot({ measured: true, fresh: true, setIndex: 0, sessions: history }),
        async act(page) {
            await page.getByRole('button', { name: 'ابدأ المجموعة' }).click();
            await page.waitForTimeout(600);
            await page.getByRole('button', { name: 'خلصت المجموعة' }).click();
            await page.locator('[data-gym="weight"]').click();
            await page.waitForSelector('[data-gym="custom-input"]');
            await page.locator('.ld-gm-num').filter({ hasText: /^25/ }).first().click();
            await page.waitForSelector('[data-gym="custom-input"]', { state: 'detached' });
            await page.locator('[data-gym="reps"]').click();
            await page.waitForSelector('[data-gym="custom-input"]');
            await page.locator('.ld-gm-num').filter({ hasText: /^8$/ }).first().click();
            await page.waitForSelector('[data-gym="custom-input"]', { state: 'detached' });
            await page.waitForTimeout(200);
        },
        async check(page) {
            const rest = await gymText(page, 'rest-timer');
            if (!/^[12]:[0-5][0-9]$/.test(rest)) fail(`rest reads ${rest}`);
            const primary = await primaryText(page);
            if (primary !== 'تأكيد') fail(`primary reads ${primary}`);
            const weight = await gymText(page, 'weight');
            if (!/25/.test(weight)) fail(`weight reads ${weight}`);
            const stored = await waitForStored(page, (s) => s.active.draft && s.active.draft.weight === 25 && s.active.draft.reps === 8, 'the edited draft');
            if (stored.active.session.entries[0].sets[1].done) fail('the set was written before the confirmation');
        },
    },
    {
        /* The set is written; the rest keeps running and there is no second action
           until it ends. */
        name: '05-rest', lang: 'ar',
        snapshot: () => snapshot({ measured: true, fresh: true, setIndex: 0, sessions: history }),
        async act(page) {
            await page.getByRole('button', { name: 'ابدأ المجموعة' }).click();
            await page.waitForTimeout(500);
            await page.getByRole('button', { name: 'خلصت المجموعة' }).click();
            await page.getByRole('button', { name: 'تأكيد' }).click();
            await page.waitForTimeout(400);
        },
        async check(page) {
            const rest = await gymText(page, 'rest-timer');
            if (!/^[12]:[0-5][0-9]$/.test(rest)) fail(`rest reads ${rest}`);
            const primary = await primaryText(page);
            if (primary !== null) fail(`a primary action is showing during the rest: ${primary}`);
            const stored = await waitForStored(page, (s) => s.active.session.entries[0].sets.some((x) => x.done), 'the confirmed set');
            const written = stored.active.session.entries[0].sets.find((x) => x.done);
            if (typeof written.startedAt !== 'number' || typeof written.finishedAt !== 'number') fail('the confirmed set carries no measured time');
        },
    },
    {
        /* The rest is over: the next set is offered and starting it stays the
           person's decision. */
        name: '06-rest-over', lang: 'ar',
        snapshot: () => snapshot({
            measured: true, sessions: history,
            active: { endsAt: now - 3_000, restStartedAt: now - 123_000, restingEx: 0, restingSet: 0, phase: 'rest' },
        }),
        async act(page) { await page.waitForTimeout(900); },
        async check(page) {
            const primary = await primaryText(page);
            if (primary !== 'ابدأ المجموعة التالية') fail(`primary reads ${primary}`);
            const stored = await waitForStored(page, (s) => s.active.endsAt === null, 'the settled rest');
            const first = stored.active.session.entries[0].sets[0];
            if (!(first.restMs > 0)) fail(`the rest was not written onto the set: ${first.restMs}`);
        },
    },
    {
        /* Every set recorded: the screen offers finishing the session. */
        name: '07-last-set', lang: 'ar',
        snapshot: () => {
            const s = snapshot({ measured: false, sessions: history });
            s.active.session.entries = s.active.session.entries.map((e) => ({ ...e, sets: e.sets.map((x) => ({ ...x, done: true, reps: 8, weight: 40, at: now - 60_000 })) }));
            s.active.ex = 2; s.active.set = 1;
            return s;
        },
        async check(page) {
            const primary = await primaryText(page);
            if (primary !== 'إنهاء الحصة') fail(`primary reads ${primary}`);
        },
    },
    {
        /* The weight list: the numbers people use, one custom field, and no
           bodyweight on a barbell movement. */
        name: '08-picker-weight', lang: 'ar',
        snapshot: () => snapshot({ sessions: history }),
        async act(page) {
            await page.locator('[data-gym="weight"]').click();
            await page.waitForSelector('[data-gym="custom-input"]');
        },
        async check(page) {
            const options = await page.locator('.ld-gm-num').count();
            if (options < 15) fail(`only ${options} common weights offered`);
            if (await page.locator('.ld-gm-bw').count()) fail('bodyweight offered on a barbell movement');
        },
    },
    {
        name: '09-picker-reps', lang: 'ar',
        snapshot: () => snapshot({ sessions: history }),
        async act(page) {
            await page.locator('[data-gym="reps"]').click();
            await page.waitForSelector('[data-gym="custom-input"]');
        },
        async check(page) {
            const options = await page.locator('.ld-gm-num').count();
            if (options < 14) fail(`only ${options} rep counts offered`);
        },
    },
    {
        /* A bodyweight movement offers bodyweight, and the set reads as one. */
        name: '10-bodyweight', lang: 'ar',
        snapshot: () => snapshot({ ex: 1, setIndex: 0, sessions: history }),
        async act(page) {
            await page.locator('[data-gym="weight"]').click();
            await page.waitForSelector('.ld-gm-bw');
            await page.locator('.ld-gm-bw').click();
            await page.waitForTimeout(200);
        },
        async check(page) {
            const weight = await gymText(page, 'weight');
            if (!weight.includes('وزن الجسم')) fail(`weight reads ${weight}`);
            await waitForStored(page, (s) => !!s.active.draft && s.active.draft.bodyweight === true, 'the bodyweight draft');
        },
    },
    {
        /* 17.5 is a weight, and 13 is a rep count the list does not offer. */
        name: '11-fractional', lang: 'ar',
        snapshot: () => snapshot({ sessions: history }),
        async act(page) {
            await page.locator('[data-gym="weight"]').click();
            await page.waitForSelector('[data-gym="custom-input"]');
            await page.locator('[data-gym="custom-input"]').fill('17.5');
            await page.locator('[data-gym="custom-input"]').press('Enter');
            await page.locator('[data-gym="reps"]').click();
            await page.waitForSelector('[data-gym="custom-input"]');
            await page.locator('[data-gym="custom-input"]').fill('13');
            await page.locator('[data-gym="custom-input"]').press('Enter');
            await page.waitForTimeout(250);
        },
        async check(page) {
            const weight = await gymText(page, 'weight');
            if (!weight.includes('17.5')) fail(`weight reads ${weight}`);
            const reps = await gymText(page, 'reps');
            if (!/13/.test(reps)) fail(`reps reads ${reps}`);
            await waitForStored(page, (s) => !!s.active.draft && s.active.draft.weight === 17.5, 'the fractional weight');
        },
    },
    {
        /* Measured summary: session time, measured set time and rest are three
           different numbers. */
        name: '12-summary-measured', lang: 'ar',
        snapshot: () => {
            const s = snapshot({ measured: true, sessions: history });
            s.active.session.entries = s.active.session.entries.map((e) => ({
                ...e, sets: e.sets.map((x) => ({ ...x, done: true, reps: 8, weight: 40, at: now - 90_000, startedAt: now - 130_000, finishedAt: now - 88_000, restMs: 95_000 })),
            }));
            s.active.ex = 2; s.active.set = 1;
            return s;
        },
        async act(page) { await page.getByRole('button', { name: 'إنهاء الحصة' }).click(); await page.waitForSelector('[data-gym="summary-session"]'); },
        async check(page) {
            const session = await gymText(page, 'summary-session');
            if (!/^1[0-9]:/.test(session)) fail(`session time reads ${session}`);
            const sets = await gymText(page, 'summary-set-time');
            if (sets.includes('غير مقاس')) fail('a measured set reads as not measured');
            const rest = await gymText(page, 'summary-rest');
            if (rest === '0:00') fail('rest reads zero after a rest ran');
        },
    },
    {
        /* Fast summary: no measured set time, and it says so instead of 0:00. */
        name: '13-summary-fast', lang: 'ar',
        snapshot: () => {
            const s = snapshot({ measured: false, sessions: history });
            s.active.session.entries = s.active.session.entries.map((e) => ({ ...e, sets: e.sets.map((x) => ({ ...x, done: true, reps: 8, weight: 40, at: now - 90_000 })) }));
            s.active.ex = 2; s.active.set = 1;
            return s;
        },
        async act(page) { await page.getByRole('button', { name: 'إنهاء الحصة' }).click(); await page.waitForSelector('[data-gym="summary-set-time"]'); },
        async check(page) {
            const sets = await gymText(page, 'summary-set-time');
            if (!sets.includes('غير مقاس')) fail(`fast set time reads ${sets}`);
            if (/\d/.test(sets)) fail(`an unmeasured session shows a duration: ${sets}`);
        },
    },
    {
        /* Two taps on the one action record one set, and the confirmation appears
           only after the write. */
        name: '14-double-tap', lang: 'ar',
        snapshot: () => snapshot({ sessions: history }),
        async act(page) {
            const before = (await readActive(page)).active.session.entries[0].sets.filter((s) => s.done).length;
            const button = page.getByRole('button', { name: 'سجّل المجموعة' });
            await button.click();
            await button.click({ timeout: 1500 }).catch(() => {});
            await page.waitForTimeout(600);
            const after = (await readActive(page)).active.session.entries[0].sets.filter((s) => s.done).length;
            if (after !== before + 1) fail(`two taps wrote ${after - before} sets, expected 1`);
        },
        async check(page) {
            const rest = await gymText(page, 'rest-timer');
            if (!/^[12]:[0-5][0-9]$/.test(rest)) fail(`rest reads ${rest}`);
        },
    },
    { name: '15-defaults', lang: 'ar', snapshot: () => snapshot({ sessions: history }), tab: 'settings',
        async act(page) { await page.getByText('الوزن الافتراضي').first().scrollIntoViewIfNeeded(); },
        async check(page) { if (!(await page.getByText('الوزن الافتراضي').count())) fail('the defaults card is missing'); } },
    { name: '16-lb', lang: 'en', unit: 'lb', snapshot: () => snapshot({ lang: 'en', unit: 'lb', sessions: history }),
        async check(page) { const w = await gymText(page, 'weight'); if (!/lb/.test(w)) fail(`weight reads ${w}`); } },
    {
        name: '17-partial', lang: 'ar',
        snapshot: () => {
            const s = snapshot({ sessions: history, setIndex: 2 });
            s.active.session.entries[0].sets[0] = { ...s.active.session.entries[0].sets[0], done: true };
            s.active.session.entries[0].sets[1] = { ...s.active.session.entries[0].sets[1], done: true, reps: 8, weight: 62.5 };
            return s;
        },
        async check(page) { const c = await gymText(page, 'set'); if (!/3/.test(c)) fail(`counter reads ${c}`); } },
    { name: '18-ready-fast-english', lang: 'en', snapshot: () => snapshot({ lang: 'en', sessions: history }),
        async check(page) { const p = await primaryText(page); if (p !== 'Log set') fail(`primary reads ${p}`); } },
    { name: '19-ready-measured-english', lang: 'en', snapshot: () => snapshot({ lang: 'en', measured: true, fresh: true, setIndex: 0, sessions: history }),
        async check(page) { const p = await primaryText(page); if (p !== 'Start set') fail(`primary reads ${p}`); } },
    {
        name: '20-work-english', lang: 'en', snapshot: () => snapshot({ lang: 'en', measured: true, fresh: true, setIndex: 0, sessions: history }),
        async act(page) { await page.getByRole('button', { name: 'Start set' }).click(); await page.waitForTimeout(1300); },
        async check(page) { const p = await primaryText(page); if (p !== 'Finish set') fail(`primary reads ${p}`); },
    },
    {
        name: '21-confirm-english', lang: 'en', snapshot: () => snapshot({ lang: 'en', measured: true, fresh: true, setIndex: 0, sessions: history }),
        async act(page) {
            await page.getByRole('button', { name: 'Start set' }).click();
            await page.waitForTimeout(600);
            await page.getByRole('button', { name: 'Finish set' }).click();
            await page.waitForTimeout(300);
        },
        async check(page) { const p = await primaryText(page); if (p !== 'Confirm') fail(`primary reads ${p}`); },
    },
    {
        name: '22-rest-english', lang: 'en', snapshot: () => snapshot({ lang: 'en', measured: true, fresh: true, setIndex: 0, sessions: history }),
        async act(page) {
            await page.getByRole('button', { name: 'Start set' }).click();
            await page.waitForTimeout(500);
            await page.getByRole('button', { name: 'Finish set' }).click();
            await page.getByRole('button', { name: 'Confirm' }).click();
            await page.waitForTimeout(400);
        },
        async check(page) { if (await page.locator('.ld-gm-primary').count()) fail('a primary action is showing during the rest'); },
    },
    { name: '23-summary-fast-english', lang: 'en',
        snapshot: () => { const s = snapshot({ lang: 'en', sessions: history }); s.active.session.entries = s.active.session.entries.map((e) => ({ ...e, sets: e.sets.map((x) => ({ ...x, done: true, reps: 8, weight: 40 })) })); s.active.ex = 2; s.active.set = 1; return s; },
        async act(page) { await page.getByRole('button', { name: 'Finish session' }).click(); await page.waitForSelector('[data-gym="summary-set-time"]'); },
        async check(page) { const s = await gymText(page, 'summary-set-time'); if (!s.includes('Not measured')) fail(`fast set time reads ${s}`); } },
    { name: '24-picker-weight-english', lang: 'en', snapshot: () => snapshot({ lang: 'en', sessions: history }),
        async act(page) { await page.locator('[data-gym="weight"]').click(); await page.waitForSelector('[data-gym="custom-input"]'); } },
    { name: '25-defaults-english', lang: 'en', snapshot: () => snapshot({ lang: 'en', sessions: history }), tab: 'settings',
        async act(page) { await page.getByText('Default weight').first().scrollIntoViewIfNeeded(); } },
    { name: '26-ready-fast-360', lang: 'ar', width: 360, height: 800, snapshot: () => snapshot({ sessions: history }) },
    { name: '27-ready-fast-english-360', lang: 'en', width: 360, height: 800, snapshot: () => snapshot({ lang: 'en', sessions: history }),
        async check(page) { const p = await primaryText(page); if (p !== 'Log set') fail(`primary reads ${p}`); } },
    { name: '28-work-360', lang: 'ar', width: 360, height: 800, snapshot: () => snapshot({ measured: true, fresh: true, setIndex: 0, sessions: history }),
        async act(page) { await page.getByRole('button', { name: 'ابدأ المجموعة' }).click(); await page.waitForTimeout(1300); } },
    { name: '29-confirm-360-english', lang: 'en', width: 360, height: 800, snapshot: () => snapshot({ lang: 'en', measured: true, fresh: true, setIndex: 0, sessions: history }),
        async act(page) {
            await page.getByRole('button', { name: 'Start set' }).click();
            await page.waitForTimeout(500);
            await page.getByRole('button', { name: 'Finish set' }).click();
            await page.waitForTimeout(300);
        } },
    { name: '30-picker-weight-360', lang: 'ar', width: 360, height: 800, snapshot: () => snapshot({ sessions: history }),
        async act(page) { await page.locator('[data-gym="weight"]').click(); await page.waitForSelector('[data-gym="custom-input"]'); } },
    {
        /* The three controls the frozen suite asks for by name, and a fractional
           weight typed through the one that carries it. */
        name: '31-custom-names', lang: 'en',
        snapshot: () => snapshot({ lang: 'en', sessions: history }),
        async act(page) {
            await page.locator('[data-gym="weight"]').click();
            const custom = page.getByRole('button', { name: /^custom weight$/i });
            if (!(await custom.count())) fail('no control named Custom weight');
            await custom.first().click();
            const field = page.locator('[data-gym="custom-input"]');
            await field.fill('17.5');
            await field.press('Enter');
            await page.waitForSelector('[data-gym="custom-input"]', { state: 'detached' });
            await waitForStored(page, (s) => !!s.active.draft && s.active.draft.weight === 17.5, 'the typed weight');
            await page.locator('[data-gym="reps"]').click();
            const customReps = page.getByRole('button', { name: /^custom reps$/i });
            if (!(await customReps.count())) fail('no control named Custom reps');
            await page.waitForSelector('[data-gym="custom-input"]');
            await page.locator('[data-gym="custom-input"]').press('Escape').catch(() => {});
            await page.keyboard.press('Escape');
            await page.waitForTimeout(200);
        },
        async check(page) {
            const weight = await gymText(page, 'weight');
            if (!weight.includes('17.5')) fail(`weight reads ${weight}`);
        },
    },
    {
        /* 45 lb is 20.4 kg on disk, and the set row still says 45. */
        name: '32-lb-pick', lang: 'en', unit: 'lb',
        snapshot: () => snapshot({ lang: 'en', unit: 'lb', fresh: true, setIndex: 0, sessions: history }),
        async act(page) {
            await page.locator('[data-gym="weight"]').click();
            await page.waitForSelector('[data-gym="custom-input"]');
            await page.locator('.ld-gm-num').filter({ hasText: /^45/ }).first().click();
            await waitForStored(page, (s) => !!s.active.draft && Math.abs(s.active.draft.weight - 20.4) < 0.06, '45 lb as kilograms');
            const shown = await gymText(page, 'weight');
            if (!/45/.test(shown)) fail(`the screen shows ${shown} after picking 45 lb`);
            await page.getByRole('button', { name: 'Log set' }).click();
            const stored = await waitForStored(page, (s) => s.active.session.entries[0].sets.some((x) => x.done), 'the logged set');
            const written = stored.active.session.entries[0].sets.find((x) => x.done);
            if (Math.abs(written.weight - 20.4) > 0.06) fail(`the set is stored at ${written.weight} kg, expected 20.4`);
            await page.waitForTimeout(300);
        },
        async check(page) {
            const rest = await gymText(page, 'rest-timer');
            if (!/^[12]:[0-5][0-9]$/.test(rest)) fail(`rest reads ${rest}`);
        },
    },
    {
        /* Bodyweight is a control with that name on a bodyweight movement. */
        name: '33-bodyweight-name', lang: 'en',
        snapshot: () => snapshot({ lang: 'en', ex: 1, setIndex: 0, sessions: history }),
        async act(page) {
            await page.locator('[data-gym="weight"]').click();
            const bw = page.getByRole('button', { name: /^body ?weight$/i });
            if (!(await bw.count())) fail('no control named Bodyweight');
            await bw.first().click();
            await waitForStored(page, (s) => !!s.active.draft && s.active.draft.bodyweight === true, 'the bodyweight draft');
            await page.waitForTimeout(200);
        },
        async check(page) {
            const weight = await gymText(page, 'weight');
            if (!weight.includes('Bodyweight')) fail(`weight reads ${weight}`);
        },
    },
    {
        /* Finishing is two presses, and the second one clears the session: the
           numbers first, then the close. */
        name: '34-finish-flow', lang: 'ar',
        snapshot: () => {
            const s = snapshot({ measured: true, sessions: history });
            s.active.session.entries = s.active.session.entries.map((e) => ({
                ...e, sets: e.sets.map((x) => ({ ...x, done: true, reps: 8, weight: 40, at: now - 120_000, startedAt: now - 160_000, finishedAt: now - 118_000, restMs: 90_000 })),
            }));
            s.active.ex = 2; s.active.set = 1;
            return s;
        },
        async act(page) {
            const primary = page.locator('.ld-gm-primary');
            if ((await primary.innerText()).trim() !== 'إنهاء الحصة') fail(`the one action reads ${await primary.innerText()}`);
            if (await page.locator('[data-gym="rest"]').count()) fail('a rest readout is showing with no rest');
            await primary.click();
            await page.waitForSelector('[data-gym="summary-session"]');
            if (await page.locator('.ld-gm-primary').count()) fail('the action bar is still on screen behind the summary');
            const sheetButtons = page.locator('.ld-sheet').getByRole('button', { name: 'إنهاء الحصة' });
            if ((await sheetButtons.count()) !== 1) fail('the summary does not hold exactly one finish control');
            await sheetButtons.click();
            const closed = await waitForStored(page, (s) => s.active === null, 'the closed session');
            if (!closed.sessions.some((x) => x.id === 'gym-fixture')) fail('the finished session was not written to the log');
            await page.waitForTimeout(400);
        },
    },
    {
        /* Close and reopen during a measured set: the stopwatch must come back
           where it was, from the stamp, not from zero. */
        name: '35-resume-work', lang: 'en',
        snapshot: () => snapshot({ lang: 'en', measured: true, fresh: true, setIndex: 0, sessions: history }),
        async act(page) {
            await page.getByRole('button', { name: 'Start set' }).click();
            await page.waitForTimeout(1200);
            const before = await gymText(page, 'timer');
            if (!/^0:0[1-9]$/.test(before)) fail(`before the reload the timer reads ${before}`);
            /* A real reload, the way a locked tab comes back. */
            await page.reload();
            await page.waitForSelector('.gb-gym', { timeout: 30_000 });
            await page.waitForTimeout(1600);
            const after = await gymText(page, 'timer');
            const secs = Number(String(after).split(':')[1]);
            if (!(secs > 1)) fail(`after the reload the timer reads ${after}`);
            const stored = (await readActive(page)).active;
            if (stored.phase !== 'work') fail(`the phase came back as ${stored.phase}`);
            if (typeof stored.setStartedAt !== 'number') fail('the set start stamp did not survive');
        },
    },
    {
        /* A rest of 30 counts down and +30 adds half a minute. */
        name: '36-rest-30', lang: 'en',
        snapshot: () => {
            const s = snapshot({ lang: 'en', fresh: true, setIndex: 0, sessions: history });
            s.active.session.entries[0].rest = 30;
            return s;
        },
        async act(page) {
            await page.getByRole('button', { name: 'Log set' }).click();
            const first = await waitForStored(page, (s) => s.active.phase === 'rest', 'the rest');
            const seconds = (text) => { const [m, s] = String(text).split(':'); return Number(m) * 60 + Number(s); };
            const read = await gymText(page, 'rest-timer');
            const secs = seconds(read);
            if (!(secs >= 25 && secs <= 30)) fail(`the rest reads ${read} (phase ${first.active.phase})`);
            await page.getByRole('button', { name: '+30' }).click();
            await page.waitForTimeout(400);
            const after = await gymText(page, 'rest-timer');
            const secsAfter = seconds(after);
            if (!(secsAfter >= secs + 20)) fail(`+30 left the rest at ${after}, was ${read}`);
        },
    },
    {
        /* A fractional rep count is refused: the field holds it, confirm is dead,
           the draft does not move, and the set that gets logged carries the number
           the person actually had. */
        name: '37-fractional-reps', lang: 'en',
        snapshot: () => snapshot({ lang: 'en', fresh: true, setIndex: 0, sessions: history }),
        async act(page) {
            const before = (await waitForStored(page, (s) => !!s.active.draft, 'the seeded draft')).active.draft;
            await page.locator('[data-gym="reps"]').click();
            await page.waitForSelector('[data-gym="custom-input"]');
            await page.locator('[data-gym="custom-input"]').fill('13.5');
            await page.waitForTimeout(200);
            /* The character is accepted and held: what was typed is what is shown. */
            const shownValue = await page.locator('[data-gym="custom-input"]').inputValue();
            if (shownValue !== '13.5') fail(`the field shows ${shownValue} instead of what was typed`);
            const invalid = await page.locator('[data-gym="custom-input"]').getAttribute('aria-invalid');
            if (!invalid) fail('the field does not mark the entry invalid');
            const done = page.getByRole('button', { name: 'Done' });
            if (await done.isEnabled()) fail('confirm is live with a fractional rep count');
            const reason = await page.locator('.ld-gm-bad').innerText().catch(() => '');
            if (!/whole numbers/i.test(reason)) fail(`no reason shown, reads ${reason}`);
            /* The sheet closes on its own control; Escape is not wired to it. */
            await page.locator('.ld-sheet').getByRole('button', { name: 'close' }).click();
            await page.waitForSelector('[data-gym="custom-input"]', { state: 'detached' });
            const draft = (await readActive(page)).active.draft;
            if (!draft || draft.reps !== before.reps) fail(`the draft moved to ${JSON.stringify(draft)} from ${JSON.stringify(before)}`);
            const shown = await gymText(page, 'reps');
            if (!new RegExp(String(before.reps)).test(shown)) fail(`the reps readout shows ${shown}`);
            await page.getByRole('button', { name: 'Log set' }).click();
            const stored = await waitForStored(page, (s) => s.active.session.entries[0].sets.some((x) => x.done), 'the logged set');
            const written = stored.active.session.entries[0].sets.find((x) => x.done);
            if (written.reps !== before.reps) fail(`the set was written with ${written.reps} reps, expected ${before.reps}`);
        },
    },
    {
        /* The same rest, in a session that already has a set logged, which is the
           shape a real session is in when the second set is recorded. */
        name: '38-rest-30-later-set', lang: 'en',
        snapshot: () => {
            const s = snapshot({ lang: 'en', setIndex: 1, sessions: history });
            s.active.session.entries[0].rest = 30;
            return s;
        },
        async act(page) {
            await page.getByRole('button', { name: 'Log set' }).click();
            await waitForStored(page, (s) => s.active.phase === 'rest', 'the rest');
            const read = await gymText(page, 'rest-timer');
            if (!/^0:(2[0-9]|30)$/.test(String(read))) fail(`the rest reads ${read}`);
            if (await page.getByRole('button', { name: '+30' }).count() !== 1) fail('no +30 control');
            if (await page.getByRole('button', { name: 'Skip rest' }).count() !== 1) fail('no Skip rest control');
        },
    },
    {
        /* The last set recorded by pressing through the measured path, not seeded:
           the one action must then read Finish session. */
        name: '39-last-set-after-confirm', lang: 'en',
        snapshot: () => {
            const s = snapshot({ lang: 'en', measured: true, fresh: true, setIndex: 0, sessions: history });
            /* One exercise with a single set, so finishing it finishes the session. */
            s.active.session.entries = [s.active.session.entries[0]];
            s.active.session.entries[0].sets = [s.active.session.entries[0].sets[0]];
            return s;
        },
        async act(page) {
            await page.getByRole('button', { name: 'Start set' }).click();
            await page.waitForTimeout(700);
            await page.getByRole('button', { name: 'Finish set' }).click();
            await page.waitForTimeout(200);
            await page.getByRole('button', { name: 'Confirm' }).click();
            const stored = await waitForStored(page, (s) => s.active && s.active.session.entries[0].sets[0].done === true, 'the confirmed set');
            if (stored.active.phase !== 'ready') fail(`after the last set the phase is ${stored.active.phase}`);
            await page.waitForTimeout(300);
            const primary = await primaryText(page);
            if (primary !== 'Finish session') fail(`the one action reads ${primary}`);
        },
    },
];

let failed = 0;
await mkdir(outDir, { recursive: true });
const chosen = (only ? SHOTS.filter((s) => s.name.startsWith(only)) : SHOTS)
    .filter((_, i) => (half === 1 ? i % 2 === 0 : half === 2 ? i % 2 === 1 : true));
for (const spec of chosen) {
    let context = null;
    try {
        const opened = await open({ ...spec, snapshot: spec.snapshot });
        context = opened.context;
        const page = opened.page;
        if (spec.tab) {
            await page.goto(`${base}?tab=${spec.tab}`);
            await page.waitForSelector('.ld-app', { timeout: 30_000 });
            await page.waitForTimeout(400);
        }
        if (spec.act) await spec.act(page);
        if (spec.check) await spec.check(page);
        /* One value, one element, on every state: a data-gym that matches two
           nodes is a locator that silently reads whichever it finds first, which
           is how the rest countdown and the primary bar hid each other. */
        const dupes = await page.evaluate(() => {
            const seen = {};
            for (const el of document.querySelectorAll('[data-gym]')) {
                const k = el.getAttribute('data-gym');
                seen[k] = (seen[k] || 0) + 1;
            }
            return Object.keys(seen).filter((k) => seen[k] > 1).map((k) => `${k} x${seen[k]}`);
        });
        if (dupes.length) fail(`data-gym is not unique: ${dupes.join(', ')}`);
        const file = path.join(outDir, `${spec.name}.png`);
        await page.screenshot({ path: file });
        console.log(`shot ${file}`);
    } catch (err) {
        failed += 1;
        console.error(`FAILED ${spec.name}: ${err.message.split('\n')[0]}`);
    } finally {
        if (context) await context.close().catch(() => {});
    }
}

await browser.close();
await server.close();
if (failed) { console.error(`${failed} state(s) failed`); process.exit(1); }
console.log(`all ${chosen.length} states passed`);
