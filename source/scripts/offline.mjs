/* The offline acceptance run: every tab closed, the network cut, the app opens.
 *
 *     npm run build && node scripts/offline.mjs
 *
 * What it proves, in order:
 *   1. A first visit stores the shell and the nutrition catalog, and offers the
 *      user no update banner (there is nothing waiting).
 *   2. Requests that belong to the account (auth, REST, RPC, reads and writes)
 *      are never stored, even when they succeed.
 *   3. With every tab closed and the server stopped, reopening the app loads the
 *      shell and the catalog from the cache, and the account calls fail instead
 *      of being answered from it.
 *   4. A newer build is offered, not forced: the running build keeps working, a
 *      banner says a new one is ready, and one tap swaps it in.
 *   5. A document that is slower than the navigation wait, or that the host
 *      refuses, is answered from the cache: the app still opens, the page says on
 *      screen that it is a saved copy, and it retries the document and reloads
 *      into the deployed build by itself.
 *   6. A normal fast load shows no such notice, so the fix cannot pass by
 *      marking every page stale.
 *
 * The catalog it serves is the fixture in tests/fixtures/nutrition-catalog, which
 * uses the same layout as data/nutrition. Point CATALOG_DIR at a real catalog to
 * run the same checks against it:
 *
 *     CATALOG_DIR=/path/to/data/nutrition node scripts/offline.mjs
 */
import { spawn } from 'node:child_process';
import { mkdtemp, cp, mkdir, readFile, writeFile, readdir, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { startServer } from './serve.mjs';
import { createHash } from 'node:crypto';

const hash12 = (text) => createHash('sha256').update(text).digest('hex').slice(0, 12);

const sourceDir = path.resolve(import.meta.dirname, '..');
const repoDir = path.resolve(sourceDir, '..');
const CHROME = process.env.CHROME_BIN || '/usr/bin/google-chrome';
const SHOTS = process.env.SHOT_DIR || path.join(tmpdir(), 'load-shots');

const CATALOG_FIXTURE = path.join(sourceDir, 'tests/fixtures/nutrition-catalog/data/nutrition');
const CATALOG_DIR = process.env.CATALOG_DIR || CATALOG_FIXTURE;
const UPDATE_READY = 'A new version of ONE MORE is ready';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Every file under `dir`, relative to it. The shell keeps the media the app reads
 *  as files, so the check has to name them the same way the build does: off the
 *  tree it wrote. */
async function mediaFiles(dir, prefix = '') {
    const found = [];
    for (const entry of await readdir(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) found.push(...await mediaFiles(full, `${prefix}${entry.name}/`));
        else if (entry.isFile()) found.push(`${prefix}${entry.name}`);
    }
    return found;
}

async function poll(fn, timeoutMs, label) {
    const started = Date.now();
    let lastErr = null;
    while (Date.now() - started < timeoutMs) {
        try {
            const value = await fn();
            if (value) return value;
        } catch (err) { lastErr = err; }
        await sleep(120);
    }
    throw new Error(`timeout: ${label}${lastErr ? ` (${lastErr.message})` : ''}`);
}

/* ------------------------------ the browser ------------------------------- */

class Conn {
    constructor(ws) {
        this.ws = ws;
        this.seq = 0;
        this.pending = new Map();
        this.listeners = new Set();
        ws.onmessage = (ev) => {
            const msg = JSON.parse(ev.data);
            if (msg.id && this.pending.has(msg.id)) {
                const { resolve, reject } = this.pending.get(msg.id);
                this.pending.delete(msg.id);
                if (msg.error) reject(new Error(`${msg.error.message} (${msg.error.code})`));
                else resolve(msg.result);
                return;
            }
            for (const fn of this.listeners) fn(msg);
        };
    }
    send(method, params = {}, sessionId) {
        const id = ++this.seq;
        const msg = { id, method, params };
        if (sessionId) msg.sessionId = sessionId;
        return new Promise((resolve, reject) => {
            this.pending.set(id, { resolve, reject });
            this.ws.send(JSON.stringify(msg));
        });
    }
    on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
    waitEvent(name, sessionId, timeoutMs = 20000) {
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => { off(); reject(new Error(`timeout waiting for ${name}`)); }, timeoutMs);
            const off = this.on((msg) => {
                if (msg.method === name && (!sessionId || msg.sessionId === sessionId)) {
                    clearTimeout(timer);
                    off();
                    resolve(msg.params);
                }
            });
        });
    }
}

async function launchBrowser() {
    const profile = await mkdtemp(path.join(tmpdir(), 'load-offline-'));
    const proc = spawn(CHROME, [
        '--headless=new', '--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage',
        '--hide-scrollbars', '--no-first-run', '--no-default-browser-check', '--disable-extensions',
        '--mute-audio', '--disable-background-timer-throttling',
        '--window-size=390,844', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
        'about:blank',
    ], { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    proc.stderr.on('data', (d) => { stderr += String(d); });

    /* The port Chrome picked, read from the file it writes into its own profile.
       A run has more than one browser alive at a time (each pass, and the
       saved-copy cases), and a fixed port range can collide: the harness would
       then talk to the other browser, whose profile holds another phase's caches,
       and a case would fail on its own bookkeeping rather than on the worker.
       With port 0 and this file the browser cannot be mistaken for another. */
    const port = await poll(async () => {
        const text = await readFile(path.join(profile, 'DevToolsActivePort'), 'utf8').catch(() => '');
        const first = (text.split('\n')[0] || '').trim();
        return /^\d+$/.test(first) ? Number(first) : null;
    }, 25000, 'the port chrome wrote to its profile');

    const version = await poll(async () => {
        const res = await fetch(`http://127.0.0.1:${port}/json/version`);
        return res.ok ? res.json() : null;
    }, 20000, 'chrome devtools endpoint');

    const ws = new WebSocket(version.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
        ws.onopen = resolve;
        ws.onerror = () => reject(new Error(`chrome websocket failed: ${stderr.slice(0, 400)}`));
    });
    const conn = new Conn(ws);

    /* Worker-side diagnostics: kept quiet unless a check fails. */
    const workerLog = [];
    conn.on((msg) => {
        if (msg.method === 'ServiceWorker.workerVersionUpdated') {
            for (const version of msg.params.versions) workerLog.push(`worker ${version.versionId}: ${version.status}/${version.runningStatus}`);
        }
        if (msg.method === 'Runtime.exceptionThrown' && msg.params.exceptionDetails) {
            const d = msg.params.exceptionDetails;
            workerLog.push(`exception: ${(d.exception && d.exception.description) || d.text}`);
        }
        if (msg.method === 'Log.entryAdded') workerLog.push(`log ${msg.params.entry.level}: ${msg.params.entry.text}`);
        if (msg.method === 'Target.targetCreated' && msg.params.targetInfo.type === 'service_worker') {
            const { targetId } = msg.params.targetInfo;
            if (workerLog.includes(`attached ${targetId}`)) return;
            workerLog.push(`attached ${targetId}`);
            conn.send('Target.attachToTarget', { targetId, flatten: true }).then(async ({ sessionId }) => {
                await conn.send('Runtime.enable', {}, sessionId).catch(() => {});
                await conn.send('Log.enable', {}, sessionId).catch(() => {});
            }).catch(() => {});
        }
    });
    await conn.send('Target.setDiscoverTargets', { discover: true }).catch(() => {});
    await conn.send('ServiceWorker.enable').catch(() => {});

    /* A fresh tab, with its own CDP session. Every phase opens one, so the last
       phase can prove the first tab was really gone. */
    const openTab = async (url = 'about:blank') => {
        const { targetId } = await conn.send('Target.createTarget', { url });
        const { sessionId } = await conn.send('Target.attachToTarget', { targetId, flatten: true });
        await conn.send('Page.enable', {}, sessionId);
        await conn.send('Runtime.enable', {}, sessionId);
        await conn.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true }, sessionId);

        const evaluate = async (body) => {
            const res = await conn.send('Runtime.evaluate', {
                expression: `(async () => {\n${body}\n})()`, returnByValue: true, awaitPromise: true,
            }, sessionId);
            if (res.exceptionDetails) {
                const d = res.exceptionDetails;
                throw new Error(`page error: ${(d.exception && d.exception.description) || d.text}`);
            }
            return res.result.value;
        };

        const goto = async (next) => {
            const loaded = conn.waitEvent('Page.loadEventFired', sessionId, 30000);
            await conn.send('Page.navigate', { url: next }, sessionId);
            await loaded;
        };

        const shot = async (name) => {
            /* Read the pixels of this tab, not of whichever tab is in front. With one
               page open it made no difference; with two, captureScreenshot on a
               background target never answers. */
            await conn.send('Target.activateTarget', { targetId }).catch(() => {});
            await mkdir(SHOTS, { recursive: true });
            /* Read the pixels only after React has painted: a shot taken on the
               load event is one uniform colour, which looks like proof and is not. */
            await poll(() => evaluate("return !!(document.querySelector('.ld-app') && document.body.innerText.length > 20);"),
                15000, 'the app painted').catch(() => {});
            await evaluate(`
                await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
                await new Promise((done) => setTimeout(done, 250));
                return true;
            `).catch(() => {});
            const { data } = await conn.send('Page.captureScreenshot', { format: 'png' }, sessionId);
            const file = path.join(SHOTS, `${name}.png`);
            await writeFile(file, Buffer.from(data, 'base64'));
            return file;
        };

        return { targetId, sessionId, evaluate, goto, shot, close: () => conn.send('Target.closeTarget', { targetId }) };
    };

    const pageTargets = async () => {
        const { targetInfos } = await conn.send('Target.getTargets');
        return targetInfos.filter((t) => t.type === 'page');
    };

    /* Every tab, including the one Chrome opened at launch: this is the state the
       offline check has to start from. */
    const closeAllTabs = async () => {
        for (let attempt = 0; attempt < 20; attempt += 1) {
            const pages = await pageTargets();
            if (!pages.length) return 0;
            for (const page of pages) await conn.send('Target.closeTarget', { targetId: page.targetId }).catch(() => {});
            await sleep(200);
        }
        return (await pageTargets()).length;
    };

    const close = async () => {
        try { ws.close(); } catch { /* ignore */ }
        proc.kill('SIGKILL');
        await rm(profile, { recursive: true, force: true }).catch(() => {});
    };

    return { conn, openTab, pageTargets, closeAllTabs, workerLog, close };
}

/* ------------------------- the stand-in project --------------------------- */
/* A second origin answering the way a Supabase project does. Nothing in it is
   ever allowed to reach the cache; it exists so the test can ask. */
async function startProject() {
    const server = createServer((req, res) => {
        /* Supabase answers cross-origin calls, so the stand-in does too. */
        const headers = {
            'content-type': 'application/json',
            'access-control-allow-origin': '*',
            'access-control-allow-headers': '*',
            'access-control-allow-methods': 'GET,POST,PATCH,DELETE,OPTIONS',
        };
        if (req.method === 'OPTIONS') {
            res.writeHead(204, headers);
            res.end();
            return;
        }
        res.writeHead(200, headers);
        res.end(JSON.stringify({ path: req.url, method: req.method }));
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    return { url: `http://127.0.0.1:${port}`, close: () => new Promise((done) => server.close(done)) };
}

/* ------------------------------ the checks -------------------------------- */

const results = [];
function record(name, ok, detail) {
    results.push({ name, ok, detail });
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  ${detail}` : ''}`);
}
async function check(name, fn) {
    try {
        const detail = await fn();
        record(name, true, typeof detail === 'string' ? detail : '');
        return true;
    } catch (err) {
        record(name, false, `- ${err.message}`);
        return false;
    }
}

/* The same function the catalog reader uses, written out for the page. */
const PAGE_SHARD = 'const shardOf = (id) => { let h = 0x811c9dc5; for (let i = 0; i < id.length; i += 1) { h ^= id.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; } return (h % 16).toString(16).padStart(2, "0"); };';

const pageCacheHas = (evaluate, url) => evaluate(`
    const hit = await caches.match(${JSON.stringify(url)});
    return hit ? hit.status : 0;
`);

const pageSwBuild = (evaluate) => evaluate(`
    const controller = navigator.serviceWorker.controller;
    if (!controller) return null;
    return await new Promise((resolve) => {
        const channel = new MessageChannel();
        const timer = setTimeout(() => resolve('timeout'), 5000);
        channel.port1.onmessage = (event) => { clearTimeout(timer); resolve(event.data.buildId || null); };
        controller.postMessage({ type: 'LOAD_BUILD' }, [channel.port2]);
    });
`);

/* The identity the build bakes into the worker it ships: a hash over the page it
   precaches and the catalog release that page reads. Recomputed here from the
   files the server actually serves, so a check can name the artifact rather than
   take the worker's word for which build it is. */
async function expectedBuild(root) {
    const html = await readFile(path.join(root, 'index.html'), 'utf8');
    let catalog = 'no-catalog';
    try {
        catalog = hash12(await readFile(path.join(root, 'data/nutrition/manifest.json'), 'utf8'));
    } catch { /* no catalog in this build */ }
    return hash12(`${html}\n${catalog}`);
}

/* One full pass over the checks, with the app served from `basePath`: '/' for a
   domain root, and a subpath for the preview the user tests on
   (…/load-fitness-preview/). Both are real, so both are run. */
async function runOnce(basePath, tag) {
    const site = await mkdtemp(path.join(tmpdir(), 'load-site-'));
    /* The server's root is the parent; the app lives one level down when it is
       served from a subpath, exactly as it does on Pages. */
    const root = path.join(site, basePath);
    await mkdir(root, { recursive: true });
    const copy = async () => {
        await mkdir(path.join(root, 'assets'), { recursive: true });
        await cp(path.join(repoDir, 'index.html'), path.join(root, 'index.html'));
        await cp(path.join(repoDir, 'sw.js'), path.join(root, 'sw.js'));
        /* Assets are not all files: the anatomy images live in a directory under
           assets/media, and a copy that only handles files fails on the first deploy
           that ships one. recursive copies either kind. */
        for (const file of await readdir(path.join(repoDir, 'assets'))) {
            await cp(path.join(repoDir, 'assets', file), path.join(root, 'assets', file), { recursive: true });
        }
        await mkdir(path.join(root, 'data/nutrition'), { recursive: true });
        await cp(CATALOG_DIR, path.join(root, 'data/nutrition'), { recursive: true });
    };
    await copy();

    let server = await startServer({ root: site, port: 0 });
    const base = new URL(basePath.replace(/^\//, ''), server.url).href;
    const project = await startProject();
    console.log(`# served from ${basePath}  (${base})`);

    const browser = await launchBrowser();
    let tab = await browser.openTab();

    try {
        /* --- 1. first visit stores the shell and the catalog ---------------- */
        await tab.goto(base);
        await poll(() => tab.evaluate("return !!(document.querySelector('.ld-app') && document.body.innerText.length > 20);"),
            20000, 'app rendered');

        await check('first visit: the worker installs and takes over the page', async () => {
            const build = await poll(async () => pageSwBuild(tab.evaluate), 25000, 'a controlling worker');
            if (!build || build === 'timeout') throw new Error('the page has no controlling worker');
            return `build ${build}`;
        });

        const shell = await poll(async () => tab.evaluate(`
            const keys = await caches.keys();
            const shellCache = keys.find((name) => name.startsWith('load-shell-'));
            if (!shellCache) return null;
            const cache = await caches.open(shellCache);
            const entries = (await cache.keys()).map((request) => new URL(request.url).pathname);
            return entries.length >= 3 ? { shellCache, entries } : null;
        `), 25000, 'the shell in the cache');
        await check('first visit: the shell holds exactly the files this build produced', async () => {
            /* The scope URL itself is stored as well, so a navigation to the
               directory finds the page: it has no file name. */
            const names = shell.entries.map((p) => p.split('/').pop()).filter(Boolean).sort();
            /* Counted and named against the build in the repository, not by eye:
               a stale precache list passes on a fresh profile and fails on the
               user's device, which is the one failure this lane exists to stop.
               The shell is the page and the two files it names, and nothing else:
               assets/ also holds pictures and directories the shell never precaches,
               so listing the directory made this check fail on the first build that
               shipped one. Naming the two files keeps it exact, and a stale hash in
               the precache list still fails here. */
            const html = await readFile(path.join(repoDir, 'index.html'), 'utf8');
            const named = html.match(/assets\/(app\.[0-9a-f]+\.js)/);
            const namedCss = html.match(/assets\/(app\.[0-9a-f]+\.css)/);
            if (!named || !namedCss) throw new Error('the built index.html names no app script or stylesheet');
            /* The images and fonts that used to be base64 inside those two files
               are files now, and the worker keeps every one of them - except the
               per-exercise Info art under assets/media/grids, which is 15 MB and
               fetched when the sheet opens (scripts/build.mjs says why). Read off
               the tree the build wrote, so a stale name still fails here. */
            const media = (await mediaFiles(path.join(repoDir, 'assets/media')))
                .filter((relative) => !relative.startsWith('grids/'))
                .map((relative) => relative.split('/').pop());
            const expected = ['index.html', named[1], namedCss[1], ...media].sort();
            if (JSON.stringify(names) !== JSON.stringify(expected)) {
                throw new Error(`cache holds ${JSON.stringify(names)}, the build made ${JSON.stringify(expected)}`);
            }
            return `${names.length} files: ${names.join(', ')}`;
        });

        const catalog = await poll(async () => tab.evaluate(`
            const name = (await caches.keys()).find((key) => key.startsWith('load-catalog-'));
            if (!name) return null;
            const keys = await (await caches.open(name)).keys();
            return keys.length ? keys.map((request) => new URL(request.url).pathname) : null;
        `), 25000, 'the catalog in the cache');
        await check('first visit: the catalog manifest, index and shards are in the cache', async () => {
            const has = (fragment) => catalog.some((p) => p.includes(fragment));
            if (!has('data/nutrition/manifest.json')) throw new Error('no manifest');
            if (!catalog.some((p) => /\/index\.json$/.test(p))) throw new Error('no index');
            const shards = catalog.filter((p) => /\/foods\/[0-9a-f]{2}\.json$/.test(p));
            if (!shards.length) throw new Error(`no shards: ${catalog.join(', ')}`);
            return `${catalog.length} files, ${shards.length} shards`;
        });

        await check('first visit: nothing is offered as an update, because nothing is waiting', async () => {
            if (await bannerWith(tab.evaluate, UPDATE_READY)) throw new Error('an update banner appeared on a first visit');
            return 'no banner';
        });

        /* --- 2. account and API calls are never stored ---------------------- */
        const api = {
            auth: `${project.url}/auth/v1/token?grant_type=password`,
            read: `${project.url}/rest/v1/workout_sessions?select=*`,
            rpc: `${project.url}/rest/v1/rpc/apply_session_op`,
        };
        await check('an account read, an RPC write and a sign-in all answer, and none of them is cached', async () => {
            const answers = await tab.evaluate(`
                const urls = ${JSON.stringify(api)};
                const out = {};
                out.auth = (await fetch(urls.auth, { method: 'POST', headers: { 'content-type': 'application/json', apikey: 'anon', authorization: 'Bearer test' }, body: '{}' })).status;
                out.read = (await fetch(urls.read, { headers: { apikey: 'anon', authorization: 'Bearer test' } })).status;
                out.rpc = (await fetch(urls.rpc, { method: 'POST', headers: { 'content-type': 'application/json', apikey: 'anon', authorization: 'Bearer test' }, body: '{}' })).status;
                return out;
            `);
            for (const [name, status] of Object.entries(answers)) {
                if (status !== 200) throw new Error(`${name} answered ${status}`);
            }
            for (const [name, url] of Object.entries(api)) {
                const hit = await pageCacheHas(tab.evaluate, url);
                if (hit) throw new Error(`${name} is in the cache (status ${hit})`);
            }
            return 'auth 200, read 200, rpc 200; no cache entry for any of them';
        });

        await check('an unauthenticated call to the same project is not cached either', async () => {
            const url = `${project.url}/rest/v1/nutrition_targets?select=*`;
            const status = await tab.evaluate(`return (await fetch(${JSON.stringify(url)})).status;`);
            if (status !== 200) throw new Error(`answered ${status}`);
            const hit = await pageCacheHas(tab.evaluate, url);
            if (hit) throw new Error('it is in the cache');
            return 'answered, not stored';
        });

        /* --- 3. every tab closed, the network cut --------------------------- */
        await tab.shot(`${tag}-offline-1-online`);
        const open = await browser.closeAllTabs();
        await check('every tab of the build is closed', async () => {
            if (open) throw new Error(`${open} page(s) still open`);
            return 'no open pages';
        });

        await server.close();
        await project.close();
        const refused = await fetch(base).then(() => false).catch(() => true);
        await check('the network is cut: the site does not answer', async () => {
            if (!refused) throw new Error('the site still answered');
            return 'connection refused';
        });

        tab = await browser.openTab();
        await tab.goto(base);
        await poll(() => tab.evaluate("return !!(document.querySelector('.ld-app') && document.body.innerText.length > 20);"),
            25000, 'the app rendered with the network off');
        await check('with the network off and every tab closed, the app opens from the cache', async () => {
            const state = await tab.evaluate(`
                const nav = performance.getEntriesByType('navigation')[0] || {};
                return {
                    text: document.body.innerText.replace(/\\s+/g, ' ').trim().slice(0, 60),
                    controller: !!navigator.serviceWorker.controller,
                    transferSize: nav.transferSize || 0,
                };
            `);
            if (!state.controller) throw new Error('the page is not controlled by the worker');
            return `controlled by the worker; first line: "${state.text}"`;
        });
        await tab.shot(`${tag}-offline-2-from-cache`);

        await check('the catalog answers from the cache with the network off', async () => {
            const read = await tab.evaluate(`
                ${PAGE_SHARD}
                const manifest = await (await fetch('data/nutrition/manifest.json')).json();
                const release = manifest.releaseId;
                const index = await (await fetch('data/nutrition/' + release + '/index.json')).json();
                const first = index.foods[0].foodId;
                const shard = await (await fetch('data/nutrition/' + release + '/foods/' + shardOf(first) + '.json')).json();
                return { release, count: index.foods.length, food: first, inShard: Object.keys(shard.foods || {}).length };
            `);
            if (!read.release) throw new Error('no release in the cached manifest');
            if (!read.inShard) throw new Error(`the shard for ${read.food} is empty`);
            return `release ${read.release}: ${read.count} foods, ${read.inShard} records in shard ${read.food}`;
        });

        await check('the account calls fail offline instead of being served from the cache', async () => {
            const outcome = await tab.evaluate(`
                const results = [];
                for (const url of ${JSON.stringify(Object.values(api))}) {
                    try { await fetch(url); results.push('answered'); } catch { results.push('refused'); }
                }
                return results;
            `);
            if (outcome.includes('answered')) throw new Error(`an account call was answered: ${outcome.join(', ')}`);
            return outcome.join(', ');
        });

        /* --- 4. a newer build is offered, not forced ------------------------ */
        /* The user's story from here: the app is open on the build it loaded, a
           new build is deployed, and the next look for one finds it. The tab that
           opened offline is closed first, because a page that came from the cache
           reloads itself as soon as the network answers: this case is about a page
           that loaded online and is running the build it was given. */
        await browser.closeAllTabs();
        await copy();
        server = await startServer({ root: site, port: Number(new URL(base).port) });
        tab = await browser.openTab();
        await tab.goto(base);
        await poll(() => tab.evaluate("return !!(document.querySelector('.ld-app') && document.body.innerText.length > 20);"),
            20000, 'app rendered online');
        await check('a page that loaded online is not marked as a saved copy', async () => {
            const marked = await tab.evaluate('return document.documentElement.getAttribute("data-load-shell");');
            const line = await savedCopyLine(tab.evaluate);
            if (marked || line) throw new Error(`mark ${marked}, notice "${line}"`);
            return 'no mark, no notice';
        });

        /* A second window on the same build, open across the deploy. This is the case
           the cleanup guard exists for and the one a single-tab pass cannot reach:
           with one tab the only window is the one the message paths exclude, so the
           cleanup runs and looks correct whether or not the guard compares anything
           that can match. */
        const second = await browser.openTab();
        await second.goto(base);
        await poll(() => second.evaluate("return !!(document.querySelector('.ld-app') && document.body.innerText.length > 20);"),
            20000, 'the second window on the same build');

        const files = (await readdir(path.join(root, 'assets'))).sort();
        const jsName = files.find((f) => f.endsWith('.js'));
        const cssName = files.find((f) => f.endsWith('.css'));
        const nextJs = jsName.replace(/^app\.[0-9a-f]+\.js$/, 'app.ffffffffffff.js');
        const nextCss = cssName.replace(/^app\.[0-9a-f]+\.css$/, 'app.eeeeeeeeeeee.css');
        await cp(path.join(root, 'assets', jsName), path.join(root, 'assets', nextJs));
        await cp(path.join(root, 'assets', cssName), path.join(root, 'assets', nextCss));
        const html = await readFile(path.join(root, 'index.html'), 'utf8');
        await writeFile(path.join(root, 'index.html'), html.replace(jsName, nextJs).replace(cssName, nextCss));
        /* A deploy ships a new worker, and what makes it new is the fingerprint the
           build bakes in: the browser installs a worker only when sw.js differs.
           Rewriting it here is the deploy the app really makes; appending a comment
           would have been a deploy that changes the shell but not the worker, which
           is the bug this whole line of work removes. */
        const shippedBuild = await expectedBuild(root);
        const shippedWorker = (await readFile(path.join(root, 'sw.js'), 'utf8'))
            .replace(/(?:const|var) BUILD = ["'][0-9a-f]{12}["']/, `var BUILD = "${shippedBuild}"`);
        if (!shippedWorker.includes(`BUILD = "${shippedBuild}"`)) {
            throw new Error('the served worker carries no build identity to rewrite');
        }
        await writeFile(path.join(root, 'sw.js'), shippedWorker);

        await check('a new build installs and takes over, and the open page keeps running', async () => {
            const before = await tab.evaluate('return document.querySelector(\'script[src*="app."]\')?.getAttribute("src") || null;');
            /* What the app itself does when it comes back to the foreground. */
            await tab.evaluate(`
                const reg = await navigator.serviceWorker.getRegistration();
                await reg.update();
                return true;
            `);
            await poll(() => bannerWith(tab.evaluate, UPDATE_READY),
                60000, 'the update banner');
            const after = await tab.evaluate(`
                const reg = await navigator.serviceWorker.getRegistration();
                const keys = await caches.keys();
                return {
                    running: document.querySelector('script[src*="app."]')?.getAttribute('src') || null,
                    waiting: !!reg.waiting,
                    shells: keys.filter((name) => name.startsWith('load-shell-')),
                };
            `);
            if (after.running !== before) throw new Error(`the open page changed under the user: ${before} -> ${after.running}`);
            if (after.waiting) throw new Error('a worker is still waiting');
            if (!after.shells.join(' ').includes('ffffffffffff-eeeeeeeeeeee')) {
                throw new Error(`the new build is not in the cache: ${after.shells.join(', ')}`);
            }
            return `page still on ${before.split('/').pop()}, cache holds ${after.shells.length} build(s)`;
        });
        await tab.shot(`${tag}-offline-3-update-ready`);

        await check('the update banner is readable in Arabic, right to left', async () => {
            if (!(await switchLanguage(tab.evaluate, 'العربية'))) throw new Error('no Arabic option in Settings');
            const arabic = await poll(() => bannerWith(tab.evaluate, 'نسخة جديدة'), 12000, 'the Arabic update banner');
            await tab.shot(`${tag}-offline-3b-update-ready-ar`);
            if (!(await switchLanguage(tab.evaluate, 'English'))) throw new Error('could not switch back to English');
            return `${arabic.dir}, "${arabic.text}"`;
        });

        await check('one tap reloads into the new build', async () => {
            const clicked = await tab.evaluate(`
                const button = Array.from(document.querySelectorAll('button')).find((b) => (b.textContent || '').trim() === 'Update');
                if (!button) return false;
                button.click();
                return true;
            `);
            if (!clicked) throw new Error('no Update button');
            await poll(async () => {
                const running = await tab
                    .evaluate('return document.querySelector(\'script[src*="app."]\')?.getAttribute("src") || null;')
                    .catch(() => null);
                return running && running.includes(nextJs) ? running : null;
            }, 30000, 'the reloaded page running the new build');
            const expected = await expectedBuild(root);
            const build = await poll(async () => {
                const id = await pageSwBuild(tab.evaluate);
                return id === expected ? id : null;
            }, 20000, `a worker whose build identity is ${expected}, the one the served files make`);
            return `running ${nextJs.split('/').pop()}, worker ${build}`;
        });
        await tab.shot(`${tag}-offline-4-updated`);

        const shellCaches = (evaluate) => evaluate("return (await caches.keys()).filter((n) => n.startsWith('load-shell-'));");

        /* The catalog is a second thing a release leaves behind, and it is pruned by
           the same deferred cleanup, so it is counted here too: one release kept, and
           the same one on both sides of the update. */
        const catalogReleases = (evaluate) => evaluate(`
            const name = (await caches.keys()).find((n) => n.startsWith('load-catalog-'));
            if (!name) return [];
            const cache = await caches.open(name);
            const seen = new Set();
            for (const key of await cache.keys()) {
                const found = new URL(key.url).pathname.match(/\\/data\\/nutrition\\/([^/]+)\\//);
                if (found) seen.add(found[1]);
            }
            return [...seen].sort();
        `);

        await check('the older build stays on the device while a window is still running it', async () => {
            const shells = await shellCaches(tab.evaluate);
            if (shells.length !== 2) throw new Error(`shell caches: ${shells.join(', ') || 'none'}`);
            const releases = await catalogReleases(tab.evaluate);
            if (releases.length !== 1) throw new Error(`catalog releases: ${releases.join(', ') || 'none'}`);
            return `two shells kept for the two windows, one catalog release (${releases[0]})`;
        });

        await check('and it goes once that window is on the new build too', async () => {
            await second.goto(base);
            await poll(async () => {
                const running = await second
                    .evaluate('return document.querySelector(\'script[src*="app."]\')?.getAttribute("src") || null;')
                    .catch(() => null);
                return running && running.includes(nextJs) ? running : null;
            }, 30000, 'the second window on the new build');
            const shells = await poll(async () => {
                const names = await shellCaches(tab.evaluate).catch(() => null);
                return names && names.length === 1 ? names : null;
            }, 30000, 'exactly one shell cache once every window is on the new build');
            const releases = await catalogReleases(tab.evaluate);
            if (releases.length !== 1) throw new Error(`catalog releases: ${releases.join(', ') || 'none'}`);
            return `one shell left (${shells[0].split('-').slice(-2).join('-')}), one catalog release (${releases[0]})`;
        });
        await second.shot(`${tag}-offline-4b-second-window`);

        /* --- 5. the new build is the one that survives a cut ---------------- */
        await browser.closeAllTabs();
        await server.close();
        tab = await browser.openTab();
        await tab.goto(base);
        await check('the build that took over is the one the cache keeps', async () => {
            await poll(() => tab.evaluate("return !!(document.querySelector('.ld-app') && document.body.innerText.length > 20);"),
                25000, 'the app rendered offline after the update');
            const state = await tab.evaluate(`
                const keys = await caches.keys();
                const shells = keys.filter((name) => name.startsWith('load-shell-'));
                const running = document.querySelector('script[src*="app."]')?.getAttribute('src') || '';
                return { shells, running };
            `);
            if (state.shells.length !== 1) throw new Error(`shell caches: ${state.shells.join(', ')}`);
            if (!state.running.includes(nextJs)) throw new Error(`running ${state.running}`);
            /* The deploy renamed the hashed files, so the cache name changed with
               them: the old build's cache has to be gone and the new one has to
               hold, and the name has to carry this scope's key. */
            const name = state.shells[0];
            const scopeKey = basePath === '/' ? 'root' : basePath.replace(/[^a-z0-9]+/gi, '-').replace(/^-+|-+$/g, '');
            if (!name.includes(`-${scopeKey}-`)) throw new Error(`the cache name carries no scope key: ${name}`);
            if (name.includes(jsName.replace(/^app\.([0-9a-f]+)\.js$/, '$1'))) throw new Error(`the old build's cache is still there: ${name}`);
            if (!name.includes('ffffffffffff')) throw new Error(`the new build's cache is not the one that holds: ${name}`);
            return `${name}, running ${nextJs.split('/').pop()}`;
        });
        await tab.shot(`${tag}-offline-5-new-build-offline`);

        /* --- 6. a slow document, and a document the host refuses ------------ */
        /* The page from phase 5 is a saved copy too, and it keeps asking for the
           document: it is closed before this phase brings a server back up, so its
           retries cannot answer for the case under test. */
        await browser.closeAllTabs();
        await runSavedCopyCases({ site, root, base, tag, copy });
    } finally {
        await browser.close();
        await server.close().catch(() => {});
        await rm(site, { recursive: true, force: true }).catch(() => {});
    }

    if (results.some((r) => !r.ok) && browser.workerLog.length) {
        console.log('# the worker said:');
        for (const line of browser.workerLog.slice(-10)) console.log(`#   ${line}`);
    }
}

/* ----------------------- the saved-copy cases ----------------------------- */
/* A reviewer found the hole these cover: the document takes longer than the
   worker's navigation wait, or the host answers 503, while a different build is
   deployed and serving. The cache answers, so the app opens, and the page has to
   say on screen that it is a saved copy, retry the document behind the scenes,
   and land the deployed build when it arrives. Each case runs in its own browser,
   so the cache it opens from is exactly the build the warm visit put there. */
const SAVED_COPY = 'saved copy of ONE MORE';

const savedCopyLine = (evaluate) => evaluate(`
    const line = Array.from(document.querySelectorAll('.ld-banner'))
        .find((el) => (el.innerText || '').includes(${JSON.stringify(SAVED_COPY)}));
    if (!line) return null;
    const box = line.getBoundingClientRect();
    if (!box.width || !box.height) return null;
    return (line.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 90);
`);

/* The language is a setting in the app, not a URL parameter (the `?lang=` one is
   compiled out of the production build), so it is switched the way the user
   would: Settings, then the option. The banner is user-facing text and the user
   reads Arabic, so its layout is checked in Arabic as well as English. */
const switchLanguage = (evaluate, label) => evaluate(`
    location.hash = '#settings';
    await new Promise((done) => setTimeout(done, 500));
    const button = Array.from(document.querySelectorAll('.ld-seg-b'))
        .find((b) => (b.textContent || '').trim() === ${JSON.stringify(label)});
    if (!button) return false;
    button.click();
    await new Promise((done) => setTimeout(done, 500));
    location.hash = '#today';
    await new Promise((done) => setTimeout(done, 500));
    return true;
`);

/* The banner that is on screen, with its direction, so a check can say what the
   user would see and not only that something was rendered. */
const bannerWith = (evaluate, fragment) => evaluate(`
    const el = Array.from(document.querySelectorAll('.ld-banner'))
        .find((n) => (n.innerText || '').includes(${JSON.stringify(fragment)}));
    if (!el) return null;
    const box = el.getBoundingClientRect();
    if (!box.width || !box.height) return null;
    return {
        text: (el.innerText || '').replace(/\\s+/g, ' ').trim(),
        dir: getComputedStyle(el).direction,
        top: Math.round(box.top),
    };
`);

const runningScript = (evaluate) => evaluate(
    'return document.querySelector(\'script[src*="app."]\')?.getAttribute("src") || null;');

async function runSavedCopyCases({ site, root, base, tag, copy }) {
    const port = Number(new URL(base).port);
    const documentPath = new URL(base).pathname;
    /* Armed for a window, then disarmed: while armed, EVERY document request is
       held (or refused), not just the first one. The browser can ask for the
       document more than once in a window, and a one-shot delay that lands on the
       wrong request would make this case measure its own bookkeeping instead of
       the worker. */
    const gate = { delayMs: 0, status: 0 };
    const server = await startServer({
        root: site,
        port,
        gate: (req, url) => {
            if (req.method !== 'GET' || url.pathname !== documentPath) return null;
            if (gate.delayMs) return { delayMs: gate.delayMs };
            if (gate.status) return { status: gate.status };
            return null;
        },
    });
    const documentReads = () => server.requests.filter((r) => r.method === 'GET' && r.path === documentPath).length;
    /* Every document request this case made, in order, with what the gate did to
       it: a failure has to say which request was held, by URL and time, rather
       than leave the next reader to guess. */
    const documentLog = () => server.requests
        .filter((r) => r.path === documentPath)
        .map((r) => `${new Date(r.at).toISOString().slice(11, 23)} ${r.method} ${r.mode || '-'}${r.delayedMs ? ` held ${r.delayedMs}ms` : ''}${r.status ? ` answered ${r.status}` : ''}`)
        .join(' | ') || 'none';
    /* What the site is serving right now, as opposed to what the page is running. */
    const servedScript = async () => {
        const html = await readFile(path.join(root, 'index.html'), 'utf8');
        const found = html.match(/assets\/app\.[0-9a-f]+\.js/);
        /* A miss used to come back as a sentence, which made the assertion below
           impossible to satisfy and so quietly stopped checking anything. */
        if (!found) throw new Error('the served index.html names no app script');
        return found[0];
    };
    /* A control, not a product change: with SABOTAGE=no-mark the served worker
       script never marks a cached document, and with SABOTAGE=no-retry the page
       asks for a message the worker does not answer. The case has to fail then,
       or it is not measuring the fix. */
    const sabotage = process.env.SABOTAGE || '';
    const sabotageSite = async () => {
        if (sabotage !== 'no-retry') return;
        for (const name of (await readdir(path.join(root, 'assets'))).filter((f) => f.endsWith('.js'))) {
            const file = path.join(root, 'assets', name);
            const text = await readFile(file, 'utf8');
            if (text.includes('LOAD_REFRESH_SHELL')) await writeFile(file, text.replaceAll('LOAD_REFRESH_SHELL', 'LOAD_REFRESH_SHELX'));
        }
    };

    /* A deploy: the app files get new hashes and index.html names them. sw.js is
       left byte-identical, so no worker update competes with the case under test. */
    const deploy = async (jsHex, cssHex) => {
        await copy();
        /* copy() restores the worker script from the repository; put back the bytes
           the warm visit installed, so no worker update fires during the case. */
        await writeFile(path.join(root, 'sw.js'), workerBytes);
        await sabotageSite();
        /* Which build is deployed is what the document names, not whichever asset
           sorts first in the directory. An earlier deploy leaves its own
           app.aaaaaaaaaaaa.js behind, and that name sorts before a build whose hash
           starts above 'a', so a listing-driven deploy renamed a file the document
           never referenced: the document kept the old build, the worker answered
           "nothing changed", and the case measured its own bookkeeping. */
        const html = await readFile(path.join(root, 'index.html'), 'utf8');
        const named = html.match(/assets\/(app\.[0-9a-f]+\.js)/);
        const namedCss = html.match(/assets\/(app\.[0-9a-f]+\.css)/);
        if (!named || !namedCss) throw new Error('the served index.html names no app script or stylesheet');
        const jsName = named[1];
        const cssName = namedCss[1];
        const nextJs = jsName.replace(/^app\.[0-9a-f]+\.js$/, `app.${jsHex}.js`);
        const nextCss = cssName.replace(/^app\.[0-9a-f]+\.css$/, `app.${cssHex}.css`);
        await cp(path.join(root, 'assets', jsName), path.join(root, 'assets', nextJs));
        await cp(path.join(root, 'assets', cssName), path.join(root, 'assets', nextCss));
        /* replaceAll, not replace: a document that names the app script twice
           would otherwise keep the second reference stale while the guard below
           passed on the first. */
        const rewritten = html.replaceAll(jsName, nextJs).replaceAll(cssName, nextCss);
        if (!rewritten.includes(nextJs) || !rewritten.includes(nextCss)) {
            throw new Error(`the deployed document does not name ${nextJs} and ${nextCss}`);
        }
        await writeFile(path.join(root, 'index.html'), rewritten);
        /* What is on disk after the write, not what the write was given: a case that
           runs against a document naming the previous build can only report on the
           previous build. */
        const served = await servedScript();
        if (served !== `assets/${nextJs}`) {
            throw new Error(`the deployed document still names ${served} instead of assets/${nextJs}`);
        }
        console.log(`deploy: the served document names ${nextJs} and ${nextCss}`);
        return { nextJs, nextCss };
    };

    /* The worker script the warm visit installs, so a later deploy can keep it
       byte-identical and no worker update fires during a case. */
    let workerBytes = '';
    const browser = await launchBrowser();
    try {
        /* The warm visit: a normal load of the build that is deployed now. */
        await copy();
        workerBytes = await readFile(path.join(root, 'sw.js'), 'utf8');
        if (sabotage === 'no-mark') workerBytes = workerBytes.replaceAll('data-load-shell="cache"', 'data-load-shell="never"');
        await writeFile(path.join(root, 'sw.js'), workerBytes);
        await sabotageSite();
        let tab = await browser.openTab();
        await tab.goto(base);
        await poll(() => tab.evaluate("return !!(document.querySelector('.ld-app') && document.body.innerText.length > 20);"),
            20000, 'app rendered on the warm visit');
        await poll(async () => pageSwBuild(tab.evaluate), 25000, 'a controlling worker on the warm visit');
        const warm = await runningScript(tab.evaluate);
        await browser.closeAllTabs();

        /* --- the document is slower than the navigation wait --------------- */
        const slow = await deploy('aaaaaaaaaaaa', 'eeeeeeeeeeee');
        const served = await servedScript();
        const beforeDoc = documentReads();
        /* Held for three times the worker's 5s navigation wait, so the assertion
           below is "the page was up before the host would have released the
           document" with 10s of room rather than a wall-clock ceiling 1.4s above
           the timeout: a loaded box must not be able to fail this as though the
           host answered. The release time is the one the host was due to keep,
           not one it was seen to make: the check runs while the request is still
           held, so it is a lower bound on when the response could have gone out,
           which is the conservative direction for this assertion. */
        gate.delayMs = 15000;
        tab = await browser.openTab();
        await tab.goto(base);
        const openedAt = Date.now();
        const held = server.requests.filter((r) => r.path === documentPath && r.delayedMs).pop();
        const releasedAt = held ? held.at + held.delayedMs : 0;
        const opened = openedAt - (held ? held.at : openedAt);
        const line = await poll(() => savedCopyLine(tab.evaluate), 15000, 'the saved-copy line');
        const shown = await runningScript(tab.evaluate);
        await check('slow document (6.5s): the app opens, and the page says it is a saved copy', async () => {
            if (!releasedAt || openedAt >= releasedAt) {
                throw new Error(`the page was not up before the host would have released the held document (up ${openedAt}, due to release ${releasedAt}). document requests: ${documentLog()}`);
            }
            if (documentReads() <= beforeDoc) throw new Error(`the document was never asked for. document requests: ${documentLog()}`);
            if (!shown || !shown.includes(warm.split('/').pop())) {
                /* The sensitivity of this case: the site is serving a different
                   build, so a page that is not the one the cache holds means the
                   worker answered with the network and the fix did not run. */
                throw new Error(`the page is not the saved copy: running ${shown}, the warm visit ran ${warm}, the site serves ${served}. document requests: ${documentLog()}`);
            }
            if (served.includes(shown.split('/').pop())) {
                throw new Error(`the page runs the build the site serves (${served}), so this case is not exercising the cache. document requests: ${documentLog()}`);
            }
            return `up ${Math.round((releasedAt - openedAt) / 100) / 10}s before the host would have released the document (${opened}ms into a ${held.delayedMs}ms hold), on ${shown.split('/').pop()} while the site served ${served.split('/').pop()}; on screen: "${line}"`;
        });
        /* While the line is on screen, not after it has gone: a shot of the page
           the fix is about is the evidence, and a shot of the page afterwards is
           the same picture a broken build would produce. The hold stays armed
           until the pixels are read, so the background retry cannot land a reload
           under the shot: that is by construction, not by a 1.4s margin. */
        await tab.shot(`${tag}-offline-6-slow-document`);
        gate.delayMs = 0;

        await check('slow document: the page retries the document and reloads into the deployed build', async () => {
            const before = documentReads();
            await poll(() => (documentReads() > before ? true : null), 25000, 'a second document request');
            const running = await poll(async () => {
                const now = await runningScript(tab.evaluate).catch(() => null);
                return now && now.includes(slow.nextJs) ? now : null;
            }, 45000, 'the page reloaded into the deployed build');
            return `${documentReads()} document requests, running ${running.split('/').pop()}`;
        });

        await check('slow document: the notice is gone once the page is the deployed build', async () => {
            await poll(async () => ((await savedCopyLine(tab.evaluate)) ? null : true), 25000, 'the notice to clear');
            return 'no notice on the deployed build';
        });

        /* --- the host refuses the document --------------------------------- */
        const refused = await deploy('bbbbbbbbbbbb', 'dddddddddddd');
        gate.status = 503;
        const beforeRefused = documentReads();
        await tab.goto(base);
        const refusedLine = await poll(() => savedCopyLine(tab.evaluate), 15000, 'the saved-copy line after a 503');
        gate.status = 0;
        await check('document answers 503: the app opens, and the page says it is a saved copy', async () => {
            if (documentReads() <= beforeRefused) throw new Error('the document was never asked for');
            const shown2 = await runningScript(tab.evaluate);
            if (!shown2 || !shown2.includes(slow.nextJs.split('/').pop())) {
                throw new Error(`the page is not the saved copy: running ${shown2}. document requests: ${documentLog()}`);
            }
            return `on screen: "${refusedLine}"`;
        });
        await tab.shot(`${tag}-offline-7-refused-document`);

        await check('document answers 503: the page retries the document and reloads into the deployed build', async () => {
            const before = documentReads();
            await poll(() => (documentReads() > before ? true : null), 25000, 'a second document request after the 503');
            const running = await poll(async () => {
                const now = await runningScript(tab.evaluate).catch(() => null);
                return now && now.includes(refused.nextJs) ? now : null;
            }, 45000, 'the page reloaded into the build that is deployed');
            return `${documentReads() - beforeRefused} document requests, running ${running.split('/').pop()}`;
        });

        /* --- a normal load says nothing ------------------------------------ */
        await check('a normal fast load shows no saved-copy notice at all', async () => {
            const before = documentReads();
            await tab.goto(base);
            await poll(() => tab.evaluate("return !!(document.querySelector('.ld-app') && document.body.innerText.length > 20);"),
                20000, 'app rendered on a normal load');
            const marked = await tab.evaluate('return document.documentElement.getAttribute("data-load-shell");');
            if (marked) throw new Error(`the page came from the cache on a normal load: ${marked}`);
            /* Long enough for the retry a saved-copy page starts at 1.5s. */
            await sleep(4000);
            const late = await savedCopyLine(tab.evaluate);
            if (late) throw new Error(`a notice appeared on a normal load: "${late}"`);
            const asked = documentReads() - before;
            if (asked > 1) throw new Error(`the page asked for the document ${asked} times on a normal load`);
            return `no notice, ${asked} document request`;
        });
        await tab.shot(`${tag}-offline-8-fast-load`);

        /* --- the saved-copy line in the language the user reads ------------ */
        await check('the saved-copy notice is readable in Arabic, right to left', async () => {
            if (!(await switchLanguage(tab.evaluate, 'العربية'))) throw new Error('no Arabic option in Settings');
            gate.status = 503;
            await tab.goto(base);
            const arabic = await poll(() => bannerWith(tab.evaluate, 'النسخة المحفوظة'), 15000, 'the Arabic saved-copy line');
            gate.status = 0;
            await tab.shot(`${tag}-offline-9-saved-copy-ar`);
            return `${arabic.dir}, "${arabic.text}"`;
        });
    } finally {
        await browser.close();
        await server.close().catch(() => {});
    }
}

/* Both paths a real build is served from: the root of a domain, and the subpath
   the preview lives under. A worker that only works at / passes one and fails
   the other. */
async function run() {
    /* Both by default. BASES=root runs one of them, for a run that has to fit in
       a shorter window. */
    const wanted = (process.env.BASES || 'root,subpath').split(',').map((v) => v.trim());
    for (const [basePath, tag] of [['/', 'root'], ['/load-fitness-preview/', 'subpath']]) {
        if (wanted.includes(tag)) await runOnce(basePath, tag);
    }
    const failed = results.filter((r) => !r.ok);
    console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
    console.log(`screenshots: ${SHOTS}`);
    process.exit(failed.length ? 1 : 0);
}

run().catch((err) => {
    console.error(`\nrun failed: ${err.message}`);
    process.exit(1);
});
