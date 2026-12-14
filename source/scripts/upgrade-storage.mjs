/* The upgrade test: a device that already holds data, and a new build put on top
 * of it, at the same origin and the same path, in the same browser profile.
 *
 *     node scripts/upgrade-storage.mjs --old main --new ..
 *     node scripts/upgrade-storage.mjs --old main --new ../.tmp/preview-build
 *
 * Why this test exists: storage names are 'load-db' + DB_SUFFIX and
 * 'load-nutrition' + DB_SUFFIX (src/lib/storage.ts, lib/nutrition-bridge.ts). A
 * build that carries a different suffix opens a different database, and the app
 * comes up as a first run: the sessions the user recorded are gone and the
 * session they were in the middle of is gone with them. Nothing errors. That is
 * the worst outcome a storage-scope change can have, so it is checked on the
 * artifact, in a browser, on a profile that has been used.
 *
 * What it does, in order:
 *   1. Serves the OLD build at /load-fitness-preview/ and drives it like a user:
 *      skip setup, run a session to the end (a finished record on the device),
 *      then start a second session, set the weight and reps, log one set and
 *      leave it running.
 *   2. Swaps the served files for the NEW build, same origin, same path, same
 *      profile, and reloads the same tab.
 *   3. Checks that the record, the set counter and the set itself are still
 *      there, on screen and in the database the new build actually opened.
 *
 * The database name is the assertion, not the data: the old data still sits in
 * IndexedDB either way. What must be true is that the new build opened THAT
 * database, so the check reads indexedDB.databases() after the upgrade and fails
 * on any '-preview' database, then reads the snapshot from the name it found.
 *
 * Exit code 0 means every check passed; 1 means at least one failed and the
 * report names which. Evidence (screenshots, the two snapshots, the log) is
 * written to --out.
 */
import { chromium } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { startServer } from './serve.mjs';

const sourceDir = path.resolve(import.meta.dirname, '..');
const repoDir = path.resolve(sourceDir, '..');

function arg(name, fallback = null) {
    const at = process.argv.indexOf(`--${name}`);
    if (at === -1) return fallback;
    const value = process.argv[at + 1];
    if (!value || value.startsWith('--')) return true;
    return value;
}

const OLD = arg('old', 'main');
/* A path when it holds a build, a git ref otherwise (the negative control builds the
   artifact from before the fix the same way it builds the old build). */
const NEW_ARG = arg('new', repoDir);
const NEW = existsSync(path.join(String(NEW_ARG), 'index.html')) ? path.resolve(NEW_ARG) : NEW_ARG;
const OUT = path.resolve(arg('out', path.join(tmpdir(), 'load-upgrade')));
const PATH_NAME = 'load-fitness-preview';

const log = [];
const say = (line = '') => { log.push(line); console.log(line); };
const checks = [];
function check(label, ok, detail = '') {
    checks.push({ label, ok, detail });
    say(`  ${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? ` — ${detail}` : ''}`);
    return ok;
}

/* ---------------------------------------------------------------- builds --- */

function git(args, encoding) {
    const out = spawnSync('git', ['-C', repoDir, ...args], { maxBuffer: 256 * 1024 * 1024, encoding });
    if (out.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${String(out.stderr).slice(0, 400)}`);
    return out.stdout;
}

/** A build directory holding index.html, assets/ and (when the tree has them) sw.js and data/. */
async function buildFromRef(ref, dest) {
    await rm(dest, { recursive: true, force: true });
    await mkdir(path.join(dest, 'assets'), { recursive: true });
    await writeFile(path.join(dest, 'index.html'), git(['show', `${ref}:index.html`]));
    const names = String(git(['ls-tree', '--name-only', `${ref}:assets`], 'utf8')).split('\n').filter(Boolean);
    for (const name of names) {
        await writeFile(path.join(dest, 'assets', name), git(['show', `${ref}:assets/${name}`]));
    }
    for (const extra of ['sw.js', '.nojekyll']) {
        const found = spawnSync('git', ['-C', repoDir, 'show', `${ref}:${extra}`], { maxBuffer: 64 * 1024 * 1024 });
        if (found.status === 0) await writeFile(path.join(dest, extra), found.stdout);
    }
    const dataList = spawnSync('git', ['-C', repoDir, 'ls-tree', '-r', '--name-only', `${ref}:data`], { maxBuffer: 64 * 1024 * 1024 });
    if (dataList.status === 0) {
        /* ls-tree on <ref>:data lists paths relative to data/, so the prefix is put back. */
        for (const name of String(dataList.stdout).split('\n').filter(Boolean)) {
            const target = path.join(dest, 'data', name);
            await mkdir(path.dirname(target), { recursive: true });
            await writeFile(target, git(['show', `${ref}:data/${name}`]));
        }
    }
    return dest;
}

async function resolveOldBuild(dest) {
    if (typeof OLD === 'string' && existsSync(path.join(OLD, 'index.html'))) {
        await rm(dest, { recursive: true, force: true });
        await cp(OLD, dest, { recursive: true });
        return `directory ${OLD}`;
    }
    const short = String(git(['rev-parse', '--short', OLD], 'utf8')).trim();
    await buildFromRef(OLD, dest);
    return `git ${OLD} (${short})`;
}

async function copyBuild(from, to) {
    await rm(to, { recursive: true, force: true });
    await mkdir(to, { recursive: true });
    await cp(path.join(from, 'index.html'), path.join(to, 'index.html'));
    await cp(path.join(from, 'assets'), path.join(to, 'assets'), { recursive: true });
    for (const extra of ['sw.js', 'data', 'site.webmanifest', 'icons', '.nojekyll']) {
        const source = path.join(from, extra);
        if (existsSync(source)) await cp(source, path.join(to, extra), { recursive: true });
    }
}

const artifact = async (dir) => {
    const html = await readFile(path.join(dir, 'index.html'), 'utf8');
    const js = (html.match(/assets\/(app\.[0-9a-f]+\.js)/) || [])[1] || 'unknown';
    return js;
};

/* ------------------------------------------------------------------ page --- */

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function poll(fn, timeoutMs, label) {
    const started = Date.now();
    let last;
    while (Date.now() - started < timeoutMs) {
        last = await fn();
        if (last) return last;
        await sleep(150);
    }
    throw new Error(`timed out waiting for ${label}`);
}

/** Clicks the first visible control with this accessible name, or reports that there is none. */
async function tap(page, name, { optional = false, timeout = 8000 } = {}) {
    const control = page.getByRole('button', { name }).first();
    try {
        await control.waitFor({ state: 'visible', timeout });
        await control.click();
        await sleep(350);
        return true;
    } catch (err) {
        if (optional) return false;
        throw new Error(`no control named ${name} on screen: ${(await page.locator('body').innerText()).slice(0, 400)}`);
    }
}

/* The old build's weight and reps controls are a minus, the value, and a plus.
 * The value is the button between them, and it is the only place the number the
 * user is setting is readable on that build. */
async function stepperValue(page, which) {
    return page.evaluate(({ which }) => {
        const name = (b) => (b.getAttribute('aria-label') || b.innerText || '').trim().replace(/\s+/g, ' ');
        const buttons = [...document.querySelectorAll('button')];
        const minus = buttons.find((b) => new RegExp(`^${which}\\s*[-\u2212]$`, 'i').test(name(b)));
        if (!minus) return null;
        const at = buttons.indexOf(minus);
        for (let i = at + 1; i < Math.min(at + 4, buttons.length); i += 1) {
            const text = name(buttons[i]);
            if (/^\d+(?:\.\d+)?$/.test(text)) return Number(text);
        }
        return null;
    }, { which });
}

const databases = (page) => page.evaluate(async () => (indexedDB.databases ? await indexedDB.databases() : []).map((d) => d.name));

/** The snapshot as the app keeps it, read from the database the app opened. */
async function readSnapshot(page, dbName) {
    return page.evaluate(async ({ dbName }) => {
        const db = await new Promise((resolve, reject) => {
            const request = indexedDB.open(dbName, 1);
            request.onupgradeneeded = () => {
                if (!request.result.objectStoreNames.contains('state')) request.result.createObjectStore('state');
            };
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
        const value = await new Promise((resolve, reject) => {
            const tx = db.transaction('state', 'readonly');
            const get = tx.objectStore('state').get('snapshot');
            get.onsuccess = () => resolve(get.result ?? null);
            get.onerror = () => reject(get.error);
        });
        db.close();
        return value;
    }, { dbName });
}

/** The workout database the app is using: the longest load-db* name it holds. */
const workoutDb = (names) => names.filter((n) => n && n.startsWith('load-db')).sort((a, b) => b.length - a.length)[0] || 'load-db';

const counterText = async (page) => {
    /* The running session's set counter: the old build writes it into the screen
       text ("Set 2 of 4"), the new one exposes it as [data-gym="set"]. Both are
       read the same way, so the before and after numbers are comparable. */
    const hook = page.locator('[data-gym="set"]').first();
    if (await hook.count()) return (await hook.innerText()).trim();
    const text = await page.locator('body').innerText();
    return (text.match(/Set \d+ of \d+[^\n]*/i) || [''])[0].trim();
};

const counterNumbers = (text) => {
    const found = text.match(/set\s+(\d+)\s+of\s+(\d+)/i);
    return found ? { set: Number(found[1]), of: Number(found[2]) } : null;
};

const readout = async (page, what) => {
    const hook = page.locator(`[data-gym="${what}"]`).first();
    if (!(await hook.count())) return null;
    const text = (await hook.innerText()).trim();
    const number = text.match(/\d+(?:\.\d+)?/);
    return number ? Number(number[0]) : null;
};

const summarize = (snapshot) => ({
    sessions: (snapshot?.sessions ?? []).map((s) => ({
        id: s.id,
        name: s.name,
        at: s.at,
        doneSets: s.entries.reduce((n, e) => n + e.sets.filter((set) => set.done).length, 0),
    })),
    active: snapshot?.active
        ? {
            id: snapshot.active.session.id,
            name: snapshot.active.session.name,
            ex: snapshot.active.ex,
            set: snapshot.active.set,
            phase: snapshot.active.phase,
            sets: snapshot.active.session.entries[snapshot.active.ex].sets,
        }
        : null,
});

/* ------------------------------------------------------------------ main --- */

async function main() {
    await mkdir(OUT, { recursive: true });
    const work = await mkdtemp(path.join(tmpdir(), 'load-upgrade-work-'));
    const profile = path.join(work, 'profile');
    const site = path.join(work, 'site');
    const served = path.join(site, PATH_NAME);
    const oldBuild = path.join(work, 'old-build');
    const newBuild = path.join(work, 'new-build');

    say(`old build: ${await resolveOldBuild(oldBuild)}`);
    if (existsSync(path.join(NEW, 'index.html'))) {
        await copyBuild(NEW, newBuild);
        say(`new build: ${NEW}`);
    } else {
        const short = String(git(['rev-parse', '--short', NEW], 'utf8')).trim();
        await buildFromRef(NEW, newBuild);
        say(`new build: git ${NEW} (${short})`);
    }
    const oldBundle = await artifact(oldBuild);
    const newBundle = await artifact(newBuild);
    if (oldBundle === 'unknown' || newBundle === 'unknown' || oldBundle === newBundle) {
        throw new Error(`the upgrade check needs two distinct application bundles (${oldBundle} → ${newBundle})`);
    }
    say(`  old artifact: ${oldBundle}`);
    say(`  new artifact: ${newBundle}`);
    say(`path served to both: /${PATH_NAME}/`);
    say();

    await mkdir(site, { recursive: true });
    await copyBuild(oldBuild, served);
    const { url, close } = await startServer({ root: site, port: 0 });
    const base = `${url}${PATH_NAME}/`;
    say(`origin: ${base}`);

    const context = await chromium.launchPersistentContext(profile, {
        channel: 'chrome',
        headless: true,
        viewport: { width: 390, height: 844 },
        args: ['--no-sandbox', '--disable-dev-shm-usage'],
    });
    const page = context.pages()[0] || (await context.newPage());
    const problems = [];
    page.on('pageerror', (err) => problems.push(String(err).slice(0, 300)));

    /* ---- phase 1: the old build, used like a device ---- */
    say('\n== phase 1: the old build, a device with a record and a session in progress ==');
    await page.goto(base, { waitUntil: 'load' });
    await poll(async () => (await page.getByRole('button', { name: /^quick start$/i }).count()) > 0
        || (await page.getByRole('button', { name: /^skip$/i }).count()) > 0, 20000, 'the old build to boot');
    await tap(page, /^skip$/i, { optional: true });
    await tap(page, /^quick start$/i);

    /* A session to the end: two sets logged, then the two-press finish. */
    for (let set = 0; set < 2; set += 1) {
        await tap(page, /^log set$/i);
        await tap(page, /^skip( rest)?$/i, { optional: true });
    }
    await tap(page, /^finish$/i);
    await tap(page, /^(finish workout|finish session)$/i);
    const oldDbName = workoutDb(await databases(page));
    const recorded = await poll(async () => {
        const snap = await readSnapshot(page, oldDbName);
        return snap && (snap.sessions ?? []).length >= 1 ? snap : null;
    }, 15000, 'the finished session to be written to the device');
    say(`  the old build wrote its record to ${oldDbName}: ${summarize(recorded).sessions.length} session(s), `
        + `${summarize(recorded).sessions[0]?.doneSets} sets in it`);

    /* A second session, left in progress: two sets logged with numbers the user
       chose, and the session still running on the set after them. */
    await tap(page, /^today$/i, { optional: true });
    await tap(page, /^quick start$/i);
    const nudge = async (which, target) => {
        for (let i = 0; i < 40; i += 1) {
            const shown = await stepperValue(page, which);
            if (shown === null) throw new Error(`no ${which} control on the session screen`);
            if (shown >= target) return shown;
            await tap(page, new RegExp(`^${which} \\+$`, 'i'));
        }
        throw new Error(`the ${which} control never reached ${target}`);
    };
    const logSetAt = async (weight, reps) => {
        await nudge('Weight', weight);
        await nudge('Reps', reps);
        await tap(page, /^log set$/i);
        await tap(page, /^skip( rest)?$/i, { optional: true });
    };
    await logSetAt(10, 8);
    await logSetAt(30, 6);

    const beforeSnapshot = await readSnapshot(page, oldDbName);
    const before = summarize(beforeSnapshot);
    const beforeCounter = await counterText(page);
    const beforeScreen = await page.locator('body').innerText();
    await page.screenshot({ path: path.join(OUT, 'before-old-build.png') });
    await writeFile(path.join(OUT, 'before.json'), JSON.stringify({ db: oldDbName, before, counter: beforeCounter }, null, 2));
    say(`  before: record ${JSON.stringify(before.sessions)}, in-progress session ${before.active?.id}`);
    say(`  before: counter "${beforeCounter}", logged sets ${JSON.stringify(before.active?.sets.filter((s) => s.done))}`);

    /* ---- phase 2: the new build over the same device ---- */
    say('\n== phase 2: the new build, same origin, same path, same profile ==');
    await copyBuild(newBuild, served);
    say(`  served files swapped for ${newBundle}`);
    await page.reload({ waitUntil: 'load' });
    await poll(async () => (await page.locator('.ld-app').count()) > 0 && (await page.locator('.ld-boot').count()) === 0,
        25000, 'the new build to boot');
    const bootedBundle = await page.evaluate((name) => {
        const url = new URL(`assets/${name}`, document.baseURI).href;
        return Array.from(document.scripts).some((script) => script.src === url)
            && performance.getEntriesByName(url, 'resource').some((entry) => entry.initiatorType === 'script');
    }, newBundle);
    if (!bootedBundle) throw new Error(`the page booted without the expected new bundle ${newBundle}`);

    const names = await databases(page);
    say(`  databases on the device after the upgrade: ${JSON.stringify(names)}`);
    check('the new build opened the database the old one wrote (load-db, no suffix)',
        !names.some((n) => /-preview/.test(n)) && names.includes(oldDbName),
        `databases: ${names.join(', ')}`);

    const afterDb = workoutDb(names);
    const afterSnapshot = await readSnapshot(page, afterDb);
    const after = summarize(afterSnapshot);
    await writeFile(path.join(OUT, 'after.json'), JSON.stringify({ db: afterDb, after }, null, 2));

    /* the record */
    check('the record is still on the device',
        after.sessions.length === before.sessions.length
        && after.sessions.every((s, i) => s.id === before.sessions[i].id && s.name === before.sessions[i].name),
        `before ${JSON.stringify(before.sessions)} / after ${JSON.stringify(after.sessions)}`);
    check('the record still holds its sets',
        JSON.stringify(after.sessions.map((s) => s.doneSets)) === JSON.stringify(before.sessions.map((s) => s.doneSets)),
        `before ${JSON.stringify(before.sessions.map((s) => s.doneSets))} / after ${JSON.stringify(after.sessions.map((s) => s.doneSets))}`);

    /* the in-progress session, on screen */
    if (await page.locator('.ld-session-main').isVisible()) await tap(page, /^back$/i);
    await tap(page, /^today$/i, { optional: true, timeout: 2000 });
    const resumed = await tap(page, /^(continue your workout|resume)$/i, { optional: true });
    check('the in-progress session is offered on the new build', resumed === true);
    const sessionScreen = await poll(async () => (await page.locator('.ld-session-main').count()) > 0, 15000, 'the session screen').catch(() => false);
    check('the session screen opens on the new build', sessionScreen === true);

    const afterCounter = await counterText(page);
    const beforeNumbers = counterNumbers(beforeCounter);
    const afterNumbers = counterNumbers(afterCounter);
    check('the set counter is where the user left it',
        !!afterNumbers && JSON.stringify(afterNumbers) === JSON.stringify(beforeNumbers),
        `before "${beforeCounter}" / after "${afterCounter}"`);

    const shownWeight = await readout(page, 'weight');
    const shownReps = await readout(page, 'reps');
    const prepared = before.active?.sets[before.active.set];
    const loggedSets = (before.active?.sets ?? []).filter((s) => s.done);
    check('the sets that were logged are still logged, with their numbers',
        loggedSets.length > 0 && JSON.stringify(after.active?.sets) === JSON.stringify(before.active?.sets),
        `before ${JSON.stringify(loggedSets)} / after ${JSON.stringify((after.active?.sets ?? []).filter((s) => s.done))}`);
    const lastLogged = loggedSets[loggedSets.length - 1];
    check('the screen still shows the weight and reps of the last set logged',
        shownWeight === lastLogged?.weight && shownReps === lastLogged?.reps,
        `last logged ${lastLogged?.weight}kg x ${lastLogged?.reps} / screen ${shownWeight}kg x ${shownReps}`);
    check('the set the session is waiting on is unchanged',
        JSON.stringify(after.active?.sets?.[after.active?.set]) === JSON.stringify(prepared),
        `before ${JSON.stringify(prepared)} / after ${JSON.stringify(after.active?.sets?.[after.active?.set])}`);
    const workDone = loggedSets.filter((s) => s.kind !== 'warmup').length;
    const warmupsDone = loggedSets.length - workDone;
    await page.screenshot({ path: path.join(OUT, 'after-new-build.png') });
    await tap(page, /^more$/i);
    const options = page.getByRole('dialog', { name: 'Set options' });
    await options.getByRole('button', { name: 'Finish session' }).click();
    const summary = page.getByRole('dialog', { name: 'Session summary' });
    const shownCount = async (label) => Number(await summary.locator('.gb-sum-row > div')
        .filter({ has: page.getByText(label, { exact: true }) }).locator('.gb-sum-n').innerText());
    const screenWork = await shownCount('Work sets');
    const screenWarmups = await shownCount('Warm-up sets');
    check('the summary counts the logged work sets and warm-ups',
        screenWork === workDone && screenWarmups === warmupsDone,
        `screen: ${screenWork} work + ${screenWarmups} warm-up; stored: ${workDone} work + ${warmupsDone} warm-up`);
    await summary.locator('.gb-sum-actions').getByRole('button', { name: 'Close', exact: true }).click();
    check('the session still points at the same set',
        after.active?.id === before.active?.id && after.active?.set === before.active?.set,
        `before set ${before.active?.set} of ${before.active?.id} / after set ${after.active?.set} of ${after.active?.id}`);

    /* the record where a user would look for it */
    await tap(page, /^back$/i);
    await tap(page, /^progress$/i);
    const progressText = await page.locator('body').innerText();
    const recordVisible = before.sessions.some((s) => s.name && progressText.includes(s.name));
    check('the record is shown in Progress, where a user would look for it', recordVisible,
        `looking for ${JSON.stringify(before.sessions.map((s) => s.name))}`);
    await page.screenshot({ path: path.join(OUT, 'after-progress.png') });

    await context.close();
    await close();

    if (problems.length) say(`\npage errors during the run: ${JSON.stringify(problems)}`);

    const failed = checks.filter((c) => !c.ok);
    say(`\n== ${failed.length ? 'FAILED' : 'PASSED'}: ${checks.length - failed.length}/${checks.length} checks ==`);
    for (const failure of failed) say(`  FAIL  ${failure.label}${failure.detail ? ` — ${failure.detail}` : ''}`);
    say(`evidence in ${OUT}`);
    await writeFile(path.join(OUT, 'run.log'), `${log.join('\n')}\n`);
    await rm(work, { recursive: true, force: true });
    process.exit(failed.length ? 1 : 0);
}

main().catch((err) => {
    say(`\nthe run stopped: ${err.message || err}`);
    writeFile(path.join(OUT, 'run.log'), `${log.join('\n')}\n`).catch(() => {});
    process.exit(1);
});
