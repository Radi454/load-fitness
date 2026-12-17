/* The offline proof for the media that used to be inside the bundle.
 *
 *     npm run build && node scripts/offline-media.mjs
 *
 * The exercise photos and the Arabic fonts used to be base64 inside app.<hash>.js
 * and app.<hash>.css, so precaching those two files kept them offline for free.
 * They are real files now (scripts/build.mjs emits them; the exercise grids and
 * the anatomy figures are committed beside them), and offline must not have got
 * worse because of it. This run proves, in order:
 *
 *   1. a first visit keeps every media file the tree carries, by name, and
 *      nothing else in the shell cache;
 *   2. with every tab closed and the server stopped, the app still opens;
 *   3. every one of those files answers from the cache with the network gone,
 *      not just the one the screen happens to draw;
 *   4. an image element still decodes (the header mark), and an exercise's
 *      drawing is on the sheet a user opens from the library.
 *
 * Screenshots land in /tmp/load-shots unless SHOT_DIR says otherwise.
 */
import { chromium } from 'playwright-core';
import path from 'node:path';
import { mkdir, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { startServer } from './serve.mjs';

const repoDir = path.resolve(import.meta.dirname, '..', '..');
const CHROME = process.env.CHROME_PATH || '/usr/bin/google-chrome';
const SHOTS = process.env.SHOT_DIR || path.join(tmpdir(), 'load-shots');

const results = [];
const check = async (name, fn) => {
    try {
        results.push([true, name, await fn()]);
    } catch (err) {
        results.push([false, name, err.message]);
    }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function poll(fn, timeoutMs, label) {
    const started = Date.now();
    let last = null;
    while (Date.now() - started < timeoutMs) {
        try {
            const value = await fn();
            if (value) return value;
        } catch (err) { last = err; }
        await sleep(100);
    }
    throw new Error(`timeout: ${label}${last ? ` (${last.message})` : ''}`);
}

/** Every media file in the repository, as the paths the page would ask for. */
async function mediaOnDisk(dir, prefix = 'assets/media') {
    const found = [];
    for (const entry of await readdir(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) found.push(...await mediaOnDisk(full, `${prefix}/${entry.name}`));
        else if (entry.isFile()) found.push(`${prefix}/${entry.name}`);
    }
    return found.sort();
}

/* Only the files the app reads as pictures or fonts. The grids directory also
   carries the JSON the build script reads (panels.json, faces.json), which is not
   something the app ever fetches, so it is not media. */
const MEDIA_FILE = /\.(webp|png|svg|jpe?g|ttf)$/i;
const allMedia = (await mediaOnDisk(path.join(repoDir, 'assets/media'))).filter((p) => MEDIA_FILE.test(p));
if (!allMedia.length) {
    console.error('offline-media: no media in assets/media - run npm run build first');
    process.exit(1);
}
/* Two tiers, the same line scripts/build.mjs draws: everything the app draws on
   its own screens is kept at install; the per-exercise Info art under
   assets/media/grids is on demand, fetched when the sheet opens and kept after
   that. This run proves both, and says what the second tier does not cover. */
const ON_DEMAND = /^assets\/media\/grids\//;
/* The plan day's art is warmed by the app (src/lib/grid-prefetch.ts) once the
 * screen that shows the plan is up. To prove that half offline, the run needs a
 * plan, so it writes the same snapshot the review suite seeds: one record in the
 * app's own database, store `state`, key `snapshot`. */
const DEFAULT_SETTINGS = {
    lang: 'en', theme: 'system', unit: 'kg', defaultRest: 120, activeSet: 40,
    sound: false, vibrate: false, barStep: 2.5,
    equipment: ['barbell', 'dumbbell', 'bench', 'machine', 'cable', 'pullup-bar', 'kettlebell', 'band', 'bodyweight'],
    place: 'gym', timeMin: 45, level: 'beginner', onboarded: true,
    planId: 'full-body-3', planDay: 0, planCycle: 1,
};

/** Write a plan into the app's database and reload, so Today shows a plan day. */
async function seedPlan(page) {
    await page.evaluate(async (settings) => {
        const names = (await indexedDB.databases()).map((d) => d.name || '');
        const name = names.filter((n) => n.startsWith('load-db')).sort((a, b) => b.length - a.length)[0] || 'load-db';
        const snapshot = {
            settings, sessions: [], templates: [], body: [], checkins: [], cardio: [],
            active: null, updatedAt: Date.now(),
        };
        await new Promise((done, fail) => {
            const open = indexedDB.open(name, 1);
            open.onupgradeneeded = () => {
                if (!open.result.objectStoreNames.contains('state')) open.result.createObjectStore('state');
            };
            open.onerror = () => fail(open.error);
            open.onsuccess = () => {
                const db = open.result;
                const tx = db.transaction('state', 'readwrite');
                tx.objectStore('state').put(snapshot, 'snapshot');
                tx.oncomplete = () => { db.close(); done(); };
                tx.onerror = () => fail(tx.error);
            };
        });
    }, DEFAULT_SETTINGS);
    await page.reload();
    await page.waitForSelector('.ld-app:not(.ld-boot)', { timeout: 30000 });
    await page.waitForSelector('[data-draft-ex]', { timeout: 20000 });
    return ((await page.getAttribute('[data-draft-ex]', 'data-draft-ex')) || '').split(',').filter(Boolean);
}

/** How many of one movement's panels any cache holds. */
const heldPanels = (page, id) => page.evaluate(async ({ dir, id, stages }) => {
    let found = 0;
    for (const name of await caches.keys()) {
        const cache = await caches.open(name);
        for (const stage of stages) {
            const hit = await cache.match(new URL(`${dir}/${id}-${stage}.png`, location.href).href);
            if (hit) found += 1;
        }
    }
    return found;
}, { dir: 'assets/media/grids/panels', id, stages: ['start', 'mid', 'end'] });

const expectedMedia = allMedia.filter((p) => !ON_DEMAND.test(p));
const onDemandMedia = allMedia.filter((p) => ON_DEMAND.test(p));

await mkdir(SHOTS, { recursive: true });
const server = await startServer({ root: repoDir, port: 0 });
const browser = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox'] });

try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();

    /* --- 1. the first visit keeps the media -------------------------------- */
    await page.goto(server.url);
    await page.waitForSelector('.ld-app:not(.ld-boot)', { timeout: 30000 });
    await poll(() => page.evaluate(() => !!navigator.serviceWorker.controller), 30000, 'a controlling worker');
    const cached = await poll(async () => page.evaluate(async () => {
        const name = (await caches.keys()).find((key) => key.startsWith('load-shell-'));
        if (!name) return null;
        const cache = await caches.open(name);
        const paths = (await cache.keys()).map((request) => new URL(request.url).pathname);
        const media = paths.filter((p) => p.includes('/assets/media/'));
        return media.length ? { name, media: media.map((p) => p.slice(p.indexOf('assets/media'))).sort(), total: paths.length } : null;
    }), 40000, 'the media in the shell cache');

    await check('first visit: the shell keeps every media file the tree carries', async () => {
        const missing = expectedMedia.filter((p) => !cached.media.includes(p));
        const extra = cached.media.filter((p) => !expectedMedia.includes(p));
        if (missing.length || extra.length) {
            throw new Error(`missing ${JSON.stringify(missing.slice(0, 5))} (${missing.length}), unexpected ${JSON.stringify(extra.slice(0, 5))} (${extra.length})`);
        }
        return `${cached.media.length} files in ${cached.name} (${cached.total} entries with the shell)`;
    });

    /* The on-demand tier is warmed the way the app warms it: one fetch from the
       page, while the network is still there. */
    const warmedPanel = onDemandMedia[0] || null;
    if (warmedPanel) {
        await page.evaluate((path) => fetch(`./${path}`).then((r) => r.ok), warmedPanel);
        await sleep(400);
    }

    /* --- 1b. the plan day's art, warmed by the screen, not by the sheet ----- */
    let planPlanned = [];
    let planOutside = null;
    if (onDemandMedia.length) {
        const draftIds = await seedPlan(page);
        const art = await page.evaluate(async () => {
            const res = await fetch('./assets/media/grids/panels.json').catch(() => null);
            if (!res || !res.ok) return [];
            const json = await res.json();
            return Object.keys((json && json.sources) || {});
        });
        planPlanned = draftIds.filter((id) => art.includes(id));
        await check('the plan day\'s panels are warmed while the plan screen is shown', async () => {
            if (!planPlanned.length) throw new Error('this plan day has no movement with art');
            const first = planPlanned[0];
            await poll(async () => (await heldPanels(page, first)) === 3, 60000, `the panels for ${first}`);
            return `${first}-start/mid/end, without the sheet ever being opened`;
        });
        /* Not the movement the on-demand half already fetched on purpose: that
           one is in the cache by design and would fail this check for the wrong
           reason. */
        const warmedId = warmedPanel ? warmedPanel.split('/').pop().replace(/-(start|mid|end)\.png$/, '') : null;
        planOutside = art.find((id) => !draftIds.includes(id) && id !== warmedId) || null;
        if (planOutside) {
            const heldOutside = await heldPanels(page, planOutside);
            await check('a movement outside the plan is in no cache', async () => {
                if (heldOutside) throw new Error(`${planOutside} holds ${heldOutside} panels and is not in the plan`);
                return `${planOutside} stays on demand`;
            });
        }
    }

    /* --- 2. every tab closed, the server stopped ---------------------------- */
    await page.close();
    await server.close();

    const offline = await context.newPage();
    /* Asked from outside the browser: the page's own request is answered by the
       worker from the cache, which is the next check, not this one. */
    const opened = await fetch(server.url).then(() => true).catch(() => false);
    await offline.goto(server.url, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => null);
    await check('the network is cut: the site does not answer', async () => {
        if (opened) throw new Error('the server still answered');
        return 'connection refused';
    });

    await check('with the network off, the app opens from the cache', async () => {
        await offline.waitForSelector('.ld-app:not(.ld-boot)', { timeout: 30000 });
        const text = (await offline.evaluate(() => document.body.innerText)).replace(/\s+/g, ' ').trim();
        return `first line: ${JSON.stringify(text.slice(0, 60))}`;
    });

    /* --- 3. every file answers from the cache ------------------------------ */
    await check('every media file answers from the cache with the network off', async () => {
        const answer = await offline.evaluate(async (paths) => {
            const bad = [];
            for (const p of paths) {
                const res = await fetch(`./${p}`).catch(() => null);
                const size = res && res.ok ? (await res.blob()).size : 0;
                if (!size) bad.push(p);
            }
            return { bad, count: paths.length };
        }, expectedMedia);
        if (answer.bad.length) throw new Error(`${answer.bad.length} of ${answer.count} did not answer: ${JSON.stringify(answer.bad.slice(0, 5))}`);
        return `${answer.count} files answered`;
    });

    if (warmedPanel) {
        await check('a grid panel fetched once answers offline afterwards', async () => {
            const size = await offline.evaluate(async (path) => {
                const res = await fetch(`./${path}`).catch(() => null);
                return res && res.ok ? (await res.blob()).size : 0;
            }, warmedPanel);
            if (!size) throw new Error(`${warmedPanel} did not answer offline after being fetched once`);
            return `${warmedPanel} (${size} bytes), kept after its first use`;
        });

        await check('a grid panel never opened does not answer offline, and that is the trade', async () => {
            const cold = onDemandMedia.find((p) => p !== warmedPanel);
            const answered = await offline.evaluate(async (path) => {
                const res = await fetch(`./${path}`).catch(() => null);
                return !!(res && res.ok);
            }, cold);
            if (answered) throw new Error(`${cold} answered although it was never fetched: the precache list is wrong`);
            return `${onDemandMedia.length} panels are not precached, so a sheet opened for the first time offline has no drawing`;
        });
    } else {
        console.log('note: no per-exercise grid art in this tree, so only the kept tier was checked');
    }

    await check('an image element decodes offline (the header mark)', async () => {
        const size = await offline.evaluate(async () => {
            const img = document.querySelector('.ld-logo img');
            if (!img) throw new Error('no mark in the header');
            if (!img.complete) await new Promise((done) => { img.onload = done; img.onerror = done; setTimeout(done, 5000); });
            return { width: img.naturalWidth, height: img.naturalHeight, src: new URL(img.currentSrc || img.src).pathname };
        });
        if (!size.width) throw new Error(`the mark did not decode: ${JSON.stringify(size)}`);
        return `${size.width}x${size.height} from ${size.src}`;
    });

    if (planPlanned.length) {
        await check('with the network gone, a plan panel answers and one outside the plan does not', async () => {
            const plannedSize = await offline.evaluate(async (url) => {
                const res = await fetch(url).catch(() => null);
                return res && res.ok ? (await res.blob()).size : 0;
            }, `assets/media/grids/panels/${planPlanned[0]}-start.png`);
            if (!plannedSize) throw new Error(`${planPlanned[0]}-start.png did not answer offline`);
            let outsideAnswered = false;
            if (planOutside) {
                outsideAnswered = await offline.evaluate(async (url) => {
                    const res = await fetch(url).catch(() => null);
                    return !!(res && res.ok);
                }, `assets/media/grids/panels/${planOutside}-start.png`);
                if (outsideAnswered) throw new Error(`${planOutside} answered offline although it was never fetched`);
            }
            return `${planPlanned[0]}-start.png ${plannedSize} bytes${planOutside ? `; ${planOutside} refused` : ''}`;
        });
    }

    /* --- 4. the sheet a user opens on an exercise -------------------------- */
    await offline.evaluate(() => { window.location.hash = '#library'; });
    await offline.waitForSelector('.ld-excard', { timeout: 20000 });
    await offline.click('.ld-excard');
    const figure = await offline.waitForSelector('.ld-fig-hero .ld-fig-a', { timeout: 20000 });
    await check('an exercise sheet draws its figure offline', async () => {
        const answer = await offline.evaluate(async () => {
            const node = document.querySelector('.ld-fig-hero .ld-fig-a');
            const style = getComputedStyle(node);
            const raw = style.maskImage || style.webkitMaskImage || '';
            const match = raw.match(/url\(["']?([^"')]+)["']?\)/);
            if (!match) throw new Error(`the figure has no mask image: ${JSON.stringify(raw)}`);
            const url = match[1];
            const res = await fetch(url).catch(() => null);
            const size = res && res.ok ? (await res.blob()).size : 0;
            if (!size) throw new Error(`${url} did not answer offline`);
            return { url, size };
        });
        return `${answer.url} (${answer.size} bytes)`;
    });
    await offline.screenshot({ path: path.join(SHOTS, 'offline-exercise-sheet.png'), fullPage: false });
    await check('the sheet was captured for the eye check', async () => path.join(SHOTS, 'offline-exercise-sheet.png'));
    void figure;
    await context.close();
} finally {
    await browser.close();
    await server.close().catch(() => {});
}

let failed = 0;
for (const [ok, name, detail] of results) {
    if (!ok) failed += 1;
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  ${detail}` : ''}`);
}
console.log(`${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
