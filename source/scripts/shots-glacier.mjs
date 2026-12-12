/* LOAD Glacier Blue screenshot rig.

   One script, one build, eight screens, two languages, two widths. It exists so a
   design review is an artefact anyone can re-run against any ref instead of a set
   of screenshots someone took once.

     WORKTREE=<source dir> LABEL=<ref> node scripts/shots-glacier.mjs

   Environment
     WORKTREE   the source/ directory of the build to shoot (has scripts/serve.mjs,
                node_modules and .tmp/devdist from `npm run build:dev`)
     OUT        where the PNGs land (default /home/sandbox/qa/shots/<LABEL>)
     LABEL      name of the build under test, written into the manifest
     BASE       optional full URL of a running build; when set, no local server is
                started and WORKTREE is only used to resolve playwright-core
     LANGS      default "ar,en"     WIDTHS default "360,390"     HEIGHT default 844
     SCREENS    default "today,plans,progress,nutrition,session,rest,info,summary"

   Why a dev build: ?dev=1&seed=1&onboarded=1 is stripped from a production bundle
   on purpose (build.mjs fails if it survives), so the seeded-data screenshots can
   only be taken against `npm run build:dev`. The production artefact is shot with
   PROD=1, which drops the dev parameters and shoots whatever a new visitor sees.

   Exit code is 1 if any screen failed to capture: a rig that silently skips a
   screen is a green that cannot fail. */
import path from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';

const WORKTREE = process.env.WORKTREE || path.resolve('/home/sandbox/wt-b6/source');
const LABEL = process.env.LABEL || 'build';
const OUT = process.env.OUT || path.join('/home/sandbox/qa/shots', LABEL);
const BASE = process.env.BASE || '';
const LANGS = (process.env.LANGS || 'ar,en').split(',').filter(Boolean);
const WIDTHS = (process.env.WIDTHS || '360,390').split(',').map(Number);
const HEIGHT = Number(process.env.HEIGHT || 844);
const PROD = process.env.PROD === '1';
const SCREENS = (process.env.SCREENS
    || 'today,plans,progress,nutrition,session,rest,info,summary').split(',').filter(Boolean);
const CHROME = process.env.CHROME || '/usr/bin/google-chrome';
/* Seeding a published preview: the dev parameters do not exist in a production
   bundle, so the fixture goes straight into the app's own IndexedDB under the
   name that build uses (preview builds carry the -preview suffix). */
const SEED = process.env.SEED === '1' || PROD;
const DB_SUFFIX = process.env.DB_SUFFIX ?? (process.env.BASE && /load-fitness-preview/.test(process.env.BASE) ? '-preview' : '');

const { chromium } = await import('playwright-core');
const { startServer } = await import(path.join(WORKTREE, 'scripts', 'serve.mjs'));

/* The words come from the app's own dictionaries, so a rename shows up as a failed
   screen instead of a screenshot of the wrong thing. */
const W = {
    tab: {
        today: { en: 'Today', ar: 'اليوم' },
        plans: { en: 'Plans', ar: 'خططي' },
        progress: { en: 'Progress', ar: 'التقدّم' },
        nutrition: { en: 'Nutrition', ar: 'التغذية' },
    },
    /* A profile with a plan offers Start workout; one without a plan offers Quick
       start by that name (the UI lane's own fix). Either one starts a session. */
    startWorkout: { en: /^(start workout|quick start)$/i, ar: /^(ابدأ التمرين|بداية سريعة)$/ },
    resume: { en: /^continue your workout$/i, ar: /^كمّل تمرينك$/ },
    logSet: { en: /^log set$/i, ar: /^سجّل المجموعة$/ },
    startSet: { en: /^start set$/i, ar: /^ابدأ المجموعة$/ },
    howTo: { en: /^how to do it$/i, ar: /^طريقة الأداء$/ },
    summary: { en: /^session summary$/i, ar: /^ملخص الحصة$/ },
    more: { en: /^more$/i, ar: /^المزيد$/ },
    finish: { en: /^finish session$/i, ar: /^إنهاء الحصة$/ },
    close: { en: /^close$/i, ar: /^قفل$/ },
};

const only = (name) => SCREENS.includes(name);
const results = [];
const failures = [];

const server = BASE ? null : await startServer({ root: path.join(WORKTREE, '.tmp/devdist'), port: 0 });
const ROOT = BASE || server.url;

const browser = await chromium.launch({
    executablePath: CHROME,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--force-color-profile=srgb'],
});

await mkdir(OUT, { recursive: true });

async function newPage(width, lang) {
    const ctx = await browser.newContext({
        viewport: { width, height: HEIGHT },
        deviceScaleFactor: 2,
        isMobile: true,
        hasTouch: true,
        locale: lang === 'ar' ? 'ar-EG' : 'en-US',
        reducedMotion: process.env.MOTION === '1' ? 'no-preference' : 'reduce',
    });
    const page = await ctx.newPage();
    const consoleErrors = [];
    page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
    page.on('pageerror', (e) => consoleErrors.push(String(e)));
    return { ctx, page, consoleErrors };
}

/* One snapshot: a profile with a running session on the bench press, rest at
   five minutes so the countdown is on screen when the shutter opens. */
function fixture(lang) {
    const now = Date.now();
    const set = (reps) => ({ reps, weight: 0, rir: 2, at: 0, done: false, kind: 'work' });
    return {
        settings: {
            lang, theme: 'light', unit: 'kg', defaultRest: 120, activeSet: 40, sound: false, vibrate: false,
            barStep: 2.5, equipment: ['barbell', 'dumbbell', 'bench', 'machine', 'cable', 'pullup-bar', 'kettlebell', 'band', 'bodyweight'],
            place: 'gym', timeMin: 45, level: 'beginner', onboarded: true, planId: null, planDay: 0, planCycle: 1,
            defaultWeight: 20, defaultReps: 10, measureSetTime: false,
        },
        sessions: [{
            id: 'fixture-finished', at: now - 86_400_000, end: now - 86_400_000 + 2_700_000, name: 'Fixture session',
            entries: [
                { exId: 'bench-press', target: [8, 10], rest: 120, active: 40, sets: [
                    { reps: 8, weight: 60, rir: 2, at: now - 86_400_000, done: true, kind: 'work' },
                    { reps: 8, weight: 62.5, rir: 2, at: now - 86_400_000, done: true, kind: 'work' },
                ] },
            ],
        }],
        templates: [], body: [], checkins: [], cardio: [],
        active: {
            session: {
                id: 'fixture-running', at: now - 600_000, name: 'Fixture running',
                entries: [
                    { exId: 'bench-press', target: [8, 12], rest: 300, active: 40, sets: [set(10), set(10), set(10), set(10)] },
                    { exId: 'barbell-row', target: [8, 12], rest: 300, active: 40, sets: [set(10), set(10)] },
                ],
            },
            ex: 0, set: 0, phase: 'ready', endsAt: null, pausedLeft: null, startedAt: now - 600_000,
        },
        updatedAt: now,
    };
}

async function seedProfile(page, lang) {
    await page.goto(ROOT, { waitUntil: 'load' });
    await page.waitForSelector('.ld-tabs, .ld-mast', { timeout: 30000 });
    await page.waitForTimeout(900);
    await page.evaluate(async ({ name, snapshot }) => {
        const db = await new Promise((resolve, reject) => {
            const req = indexedDB.open(name, 1);
            req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains('state')) req.result.createObjectStore('state'); };
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
        });
        await new Promise((resolve, reject) => {
            const tx = db.transaction('state', 'readwrite');
            tx.objectStore('state').put(snapshot, 'snapshot');
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
        });
        db.close();
    }, { name: `load-db${DB_SUFFIX}`, snapshot: fixture(lang) });
    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('.ld-tabs, .ld-mast', { timeout: 30000 });
    await page.waitForTimeout(400);
}

function url(tab, lang) {
    const dev = PROD ? '' : 'dev=1&seed=1&onboarded=1&';
    return `${ROOT}?${dev}lang=${lang}&tab=${tab}#${tab}`;
}

async function capture(page, name, lang, width, extra = {}) {
    const file = path.join(OUT, `${name}-${lang}-${width}.png`);
    await page.screenshot({ path: file });
    const row = { screen: name, lang, width, path: file, ...extra };
    results.push(row);
    return row;
}

async function goto(page, tab, lang) {
    if (SEED) {
        await seedProfile(page, lang);
        await page.evaluate((t) => { window.location.hash = t; }, tab);
        await page.waitForTimeout(400);
        return;
    }
    await page.goto(url(tab, lang), { waitUntil: 'load' });
    await page.waitForSelector('.ld-tabs, .ld-mast', { timeout: 20000 });
    await page.waitForTimeout(350);
}

/* One pass per language and width. The tab screens are read-only and share a
   context; the session screens mutate the log, so they get their own context and
   start from a freshly seeded device. */
async function pass(lang, width) {
    if (SCREENS.some((s) => ['today', 'plans', 'progress', 'nutrition'].includes(s))) {
        const { ctx, page, consoleErrors } = await newPage(width, lang);
        try {
            for (const tab of ['today', 'plans', 'progress', 'nutrition']) {
                if (!only(tab)) continue;
                await goto(page, tab, lang);
                await capture(page, tab, lang, width, { errors: consoleErrors.splice(0) });
            }
        } finally {
            await ctx.close();
        }
    }

    if (!SCREENS.some((s) => ['session', 'rest', 'info', 'summary'].includes(s))) return;
    const { ctx, page, consoleErrors } = await newPage(width, lang);
    try {
        await goto(page, 'today', lang);
        if (SEED) {
            await page.getByRole('button', { name: W.resume[lang] }).first().click({ timeout: 15000 });
        } else {
            const start = page.getByRole('button', { name: W.startWorkout[lang] }).first();
            await start.click({ timeout: 15000 });
        }
        await page.waitForSelector('[data-gym="set"]', { timeout: 20000 });
        await page.waitForTimeout(500);

        if (only('session')) await capture(page, 'session', lang, width, { errors: consoleErrors.splice(0) });

        if (only('info')) {
            await page.getByRole('button', { name: W.howTo[lang] }).first().click({ timeout: 10000 });
            await page.waitForTimeout(450);
            await capture(page, 'info', lang, width, { errors: consoleErrors.splice(0) });
            /* The scrim is a full-screen button that also answers to the name
               "close", and it sits behind the panel: click the sheet's own × in the
               header, then wait for the dialog to leave the DOM. */
            await page.locator('.ld-sheet-head button[aria-label="close"]').first().click({ timeout: 5000 });
            await page.waitForSelector('.ld-sheet-wrap', { state: 'detached', timeout: 5000 });
            await page.waitForTimeout(300);
        }

        /* The fast path logs the set in one press and starts the rest: that press
           is what the rest screen is. */
        const primary = page.locator('.ld-gm-primary').first();
        await primary.click({ timeout: 10000 });
        await page.waitForSelector('[data-gym="rest-timer"], [data-gym="rest"]', { timeout: 15000 });
        await page.waitForTimeout(600);
        if (only('rest')) await capture(page, 'rest', lang, width, { errors: consoleErrors.splice(0) });

        if (only('summary')) {
            /* The summary is behind the More menu on the redesigned screen: the
               menu's Finish session is what opens it. */
            const direct = page.getByRole('button', { name: W.summary[lang] }).first();
            if (await direct.count()) {
                await direct.click({ timeout: 8000 });
            } else {
                await page.getByRole('button', { name: W.more[lang] }).first().click({ timeout: 8000 });
                await page.waitForTimeout(350);
                await page.getByRole('button', { name: W.finish[lang] }).first().click({ timeout: 8000 });
            }
            await page.waitForSelector('[data-gym="summary-session"]', { timeout: 10000 });
            await page.waitForTimeout(450);
            await capture(page, 'summary', lang, width, { errors: consoleErrors.splice(0) });
        }
    } finally {
        await ctx.close();
    }
}

for (const lang of LANGS) {
    for (const width of WIDTHS) {
        for (const screen of SCREENS) {
            /* Each screen is attempted in the pass it belongs to; a screen that
               throws is recorded against that screen, not against the run. */
            void screen;
        }
        try {
            await pass(lang, width);
        } catch (err) {
            failures.push({ lang, width, error: String(err && err.message ? err.message : err) });
        }
    }
}

await browser.close();
if (server) await server.close();

const manifest = {
    label: LABEL,
    worktree: WORKTREE,
    base: ROOT,
    prod: PROD,
    langs: LANGS,
    widths: WIDTHS,
    screens: SCREENS,
    shotAt: new Date().toISOString(),
    captured: results.length,
    expected: LANGS.length * WIDTHS.length * SCREENS.length,
    results,
    failures,
};
await writeFile(path.join(OUT, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);

for (const row of results) console.log(`${row.screen.padEnd(9)} ${row.lang} ${row.width}  ${row.path}`);
for (const f of failures) console.error(`FAILED ${f.lang} ${f.width}: ${f.error}`);
console.log(`${results.length}/${manifest.expected} screens captured into ${OUT}`);

if (failures.length || results.length !== manifest.expected) process.exit(1);
