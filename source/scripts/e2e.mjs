/* Acceptance tests for the built site, run in headless Chrome at phone size.

     npm run build && npm run test:e2e                    # against the local build
     BASE=https://radi454.github.io/load-fitness/ npm run test:e2e   # against the deployed site
     node scripts/e2e.mjs --dev-control                   # negative control (dev build)

   What it checks:
     1. The workout session still works end to end: setup -> quick start -> log a
        set -> the set and the rest timer land in IndexedDB -> reload keeps them.
     2. P0: in the production build, development URL parameters change nothing in
        a profile that already has history and a running session, and the test
        hooks are not on window.
     3. The shipped bundle contains no dev-only code.
   --dev-control builds the same source with __DEV__ on and proves the P0 test
   can see a wipe when one exists, so the pass in (2) is not vacuous.
*/
import { spawn } from 'node:child_process';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm, writeFile, mkdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { startServer } from './serve.mjs';

const sourceDir = path.resolve(import.meta.dirname, '..');
const repoRoot = path.resolve(sourceDir, '..');
const CHROME = process.env.CHROME_BIN || '/usr/bin/google-chrome';
const SHOTS = process.env.SHOT_DIR || path.join(tmpdir(), 'load-shots');

/* The app opens in English by default (DEFAULT_SETTINGS.lang = 'en'), so the
   test drives the English labels. */
const L = {
    setupTitle: 'Quick setup',
    save: 'Save',
    quickStart: 'Quick start',
    logSet: 'Log set',
    skipRest: 'Skip rest',
    /* The session screen the design lane landed: the header counter reads
       "<done>/<total> done", with warm-up sets tallied beside it, and the finish is
       "Session summary" in the session plan, whose sheet carries "Finish session". */
    summary: 'Session summary',
    finishSession: 'Finish session',
    today: 'Today',
};

/* In-page helpers, prepended to every evaluate. */
const HELPERS = [
    "const T = (e) => ((e && e.textContent) || '').replace(/\\s+/g, ' ').trim();",
    "const ALL = (sel) => Array.from(document.querySelectorAll(sel));",
    "const labelled = (label) => ALL('button,[role=\"button\"],a').filter((e) => T(e) === label);",
    "const click = (label) => { const b = labelled(label); if (!b.length) return false; b[b.length - 1].click(); return true; };",
    "const bodyText = () => document.body.innerText || '';",
    "const dbName = async () => { let name = 'load-db'; if (indexedDB.databases) { try { const list = await indexedDB.databases(); const names = (list || []).map((d) => (d && d.name) || '').filter((n) => n.indexOf('load-db') === 0); names.sort((a, b) => b.length - a.length); if (names.length) name = names[0]; } catch (e) {} } return name; };",
    "const snapshot = async () => { const name = await dbName(); return await new Promise((resolve) => { const req = indexedDB.open(name, 1); req.onsuccess = () => { try { const tx = req.result.transaction('state', 'readonly'); const g = tx.objectStore('state').get('snapshot'); g.onsuccess = () => resolve(g.result || null); g.onerror = () => resolve(null); } catch (e) { resolve(null); } }; req.onerror = () => resolve(null); }); };",
    "const state = async () => { const s = await snapshot(); if (!s) return null; return { settings: s.settings, sessions: s.sessions.length, active: s.active ? { id: s.active.session.id, ex: s.active.ex, set: s.active.set, phase: s.active.phase, endsAt: s.active.endsAt, done: s.active.session.entries.reduce((n, e) => n + e.sets.filter((x) => x.done).length, 0), total: s.active.session.entries.reduce((n, e) => n + e.sets.length, 0) } : null }; };",
].join('\n');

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

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function poll(fn, timeoutMs, label) {
    const started = Date.now();
    let lastErr = null;
    while (Date.now() - started < timeoutMs) {
        try {
            const value = await fn();
            if (value) return value;
        } catch (err) { lastErr = err; }
        await sleep(100);
    }
    throw new Error(`timeout: ${label}${lastErr ? ` (${lastErr.message})` : ''}`);
}

async function launch({ width = 390, height = 844 } = {}) {
    const profile = await mkdtemp(path.join(tmpdir(), 'load-e2e-'));
    const port = 9300 + Math.floor(Math.random() * 500);
    const proc = spawn(CHROME, [
        '--headless=new', '--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage',
        '--hide-scrollbars', '--no-first-run', '--no-default-browser-check', '--disable-extensions',
        '--mute-audio', '--disable-background-timer-throttling',
        `--window-size=${width},${height}`, `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
        'about:blank',
    ], { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    proc.stderr.on('data', (d) => { stderr += String(d); });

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
    const { targetId } = await conn.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await conn.send('Target.attachToTarget', { targetId, flatten: true });
    await conn.send('Page.enable', {}, sessionId);
    await conn.send('Runtime.enable', {}, sessionId);
    await conn.send('Emulation.setDeviceMetricsOverride',
        { width, height, deviceScaleFactor: 2, mobile: true }, sessionId);

    const pageErrors = [];
    conn.on((msg) => {
        if (msg.sessionId !== sessionId) return;
        if (msg.method === 'Runtime.exceptionThrown') {
            const d = msg.params.exceptionDetails;
            pageErrors.push((d.exception && d.exception.description) || d.text || 'exception');
        }
        if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error') {
            pageErrors.push(msg.params.entry.text);
        }
    });

    const evaluate = async (body) => {
        const expression = `(async () => {\n${HELPERS}\n${body}\n})()`;
        const res = await conn.send('Runtime.evaluate', {
            expression, returnByValue: true, awaitPromise: true,
        }, sessionId);
        if (res.exceptionDetails) {
            const d = res.exceptionDetails;
            throw new Error(`page error: ${(d.exception && d.exception.description) || d.text}`);
        }
        return res.result.value;
    };

    const waitApp = () => poll(async () => evaluate(
        "return !!(document.querySelector('.ld-app:not(.ld-boot)') && bodyText().length > 20);",
    ), 20000, 'app rendered');

    const goto = async (url) => {
        const loaded = conn.waitEvent('Page.loadEventFired', sessionId, 30000);
        await conn.send('Page.navigate', { url }, sessionId);
        await loaded;
        await waitApp();
    };

    const reload = async () => {
        const loaded = conn.waitEvent('Page.loadEventFired', sessionId, 30000);
        await conn.send('Page.reload', {}, sessionId);
        await loaded;
        await waitApp();
    };

    const screenshot = async (file) => {
        await mkdir(path.dirname(file), { recursive: true });
        const { data } = await conn.send('Page.captureScreenshot', { format: 'png' }, sessionId);
        await writeFile(file, Buffer.from(data, 'base64'));
        return file;
    };

    const close = async () => {
        try { ws.close(); } catch { /* ignore */ }
        proc.kill('SIGKILL');
        await rm(profile, { recursive: true, force: true }).catch(() => {});
    };

    return { conn, sessionId, evaluate, goto, reload, screenshot, close, pageErrors, waitApp };
}

/* ------------------------------- the checks ------------------------------- */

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

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

async function run() {
    const devControl = process.argv.includes('--dev-control');
    const baseArg = (process.argv.find((a) => a.startsWith('--base=')) || '').split('=')[1]
        || process.env.BASE;

    let server = null;
    let base = baseArg;
    if (!base) {
        const root = devControl ? path.join(sourceDir, '.tmp/devdist') : repoRoot;
        if (devControl) {
            const built = spawnSync(process.execPath, [path.join(sourceDir, 'scripts/build.mjs'), '--dev'],
                { cwd: sourceDir, encoding: 'utf8' });
            if (built.status !== 0) throw new Error(`dev build failed: ${built.stderr || built.stdout}`);
        }
        server = await startServer({ root });
        base = server.url;
    }
    if (!base.endsWith('/')) base += '/';
    console.log(`# base: ${base}${devControl ? '  (dev build, __DEV__ on)' : ''}\n`);

    const browser = await launch();
    const { evaluate, goto, reload, screenshot, close, pageErrors } = browser;

    /* The session header counter, read as numbers rather than as a phrase, so a check
       can say what the screen showed when it disagrees. It reads
       "<done>/<total> done", with " · <n> Warm-up" beside it once warm-ups are done. */
    const counter = async () => {
        const raw = await evaluate(
            "const el = document.querySelector('.ld-session-right .ld-kicker'); return el ? T(el) : '';",
        );
        const m = /(\d+)\s*\/\s*(\d+)\s*done/i.exec(raw);
        if (!m) throw new Error(`no "done" counter on screen, the header reads ${JSON.stringify(raw)}`);
        const w = /(\d+)\s*warm-?up/i.exec(raw);
        return { raw, workDone: Number(m[1]), workTotal: Number(m[2]), warmDone: w ? Number(w[1]) : 0 };
    };

    try {
        /* 1. The existing workout session still works end to end. */
        await goto(base);

        await check('onboarding: a fresh profile gets the quick setup', async () => {
            const text = await evaluate('return bodyText();');
            if (!text.includes(L.setupTitle)) throw new Error('setup sheet did not appear');
            return 'sheet shown';
        });

        await check('onboarding: saving the setup closes it', async () => {
            const clicked = await evaluate(`return click(${JSON.stringify(L.save)});`);
            if (!clicked) throw new Error('no «حفظ» button');
            await poll(async () => evaluate(`return !bodyText().includes(${JSON.stringify(L.setupTitle)});`),
                5000, 'setup sheet closed');
            /* Writes are debounced, so wait for the value instead of reading once. */
            await poll(async () => {
                const st = await evaluate('return await state();');
                return st && st.settings.onboarded;
            }, 5000, 'settings.onboarded saved');
            return 'settings.onboarded = true';
        });

        await check('session: quick start opens the session screen', async () => {
            const clicked = await evaluate(`return click(${JSON.stringify(L.quickStart)});`);
            if (!clicked) throw new Error('no «بداية سريعة» button');
            await poll(async () => evaluate(`return bodyText().includes(${JSON.stringify(L.logSet)});`),
                8000, 'session screen');
            const st = await poll(async () => {
                const s = await evaluate('return await state();');
                return s && s.active ? s : null;
            }, 5000, 'active session in storage');
            if (st.active.done !== 0) throw new Error('session started with sets already done');
            /* The counter must be there and must read zero before anything is logged. */
            const c = await counter();
            if (c.workDone !== 0) throw new Error(`counter reads ${c.raw} before the first set`);
            /* The header counts working sets; the session's total includes the warm-ups,
               so the counter can only be smaller. A counter larger than the session, or
               with no total at all, is a counter that is not reading the session. */
            if (c.workTotal <= 0 || c.workTotal > st.active.total) {
                throw new Error(`counter total ${c.workTotal} cannot be the session's ${st.active.total} sets`);
            }
            return `active session, ${st.active.total} sets, counter ${c.raw}`;
        });

        let before = null;
        await check('session: logging a set writes the set, the next position and the rest timer', async () => {
            const clicked = await evaluate(`return click(${JSON.stringify(L.logSet)});`);
            if (!clicked) throw new Error('no «سجّل المجموعة» button');
            const st = await poll(async () => {
                const s = await evaluate('return await state();');
                return s && s.active && s.active.done === 1 ? s : null;
            }, 8000, 'set written to IndexedDB');
            if (st.active.phase !== 'rest') throw new Error(`phase is ${st.active.phase}, expected rest`);
            if (!(st.active.endsAt > Date.now())) throw new Error('rest timer has no future end time');
            /* The counter has to move, by exactly one, on the set that was just logged.
               Warm-up sets are tallied beside the working sets, so the one set that
               moved is counted in whichever of the two it belongs to. A counter that
               renders but never moves fails here. */
            const c = await poll(async () => {
                const now = await counter();
                return now.workDone + now.warmDone === 1 ? now : null;
            }, 5000, 'the counter to count the logged set');
            if (c.workTotal <= 0 || c.workTotal > st.active.total) {
                throw new Error(`counter total ${c.workTotal} cannot be the session's ${st.active.total} sets`);
            }
            before = st;
            const secs = Math.round((st.active.endsAt - Date.now()) / 1000);
            return `1/${st.active.total} done, phase rest, ${secs}s left`;
        });

        await check('session: reload keeps the running session', async () => {
            await reload();
            const st = await poll(async () => {
                const s = await evaluate('return await state();');
                return s && s.active ? s : null;
            }, 8000, 'session survived reload');
            if (st.active.id !== before.active.id) throw new Error('session id changed');
            if (st.active.done !== 1) throw new Error(`done sets = ${st.active.done}, expected 1`);
            /* Back on the session screen: the header counter is there and still counts
               the set that was logged before the reload. During the rest the primary
               action is the rest's own, so the counter is what says "this screen". */
            const c = await counter();
            if (c.workDone + c.warmDone !== 1) throw new Error(`after the reload the counter reads ${c.raw}`);
            return `same session ${st.active.id.slice(0, 8)}..., counter ${c.raw}`;
        });

        await check('session: finishing stores the session and clears the running one', async () => {
            const shot = await screenshot(path.join(SHOTS, 'session.png'));
            if (!await evaluate(`return click(${JSON.stringify(L.summary)});`)) throw new Error('no «Session summary» button');
            await poll(async () => evaluate(`return bodyText().includes(${JSON.stringify(L.finishSession)});`),
                5000, 'summary sheet');
            if (!await evaluate(`return click(${JSON.stringify(L.finishSession)});`)) throw new Error('no «Finish session» button');
            const st = await poll(async () => {
                const s = await evaluate('return await state();');
                return s && s.sessions === 1 && !s.active ? s : null;
            }, 8000, 'session stored, active cleared');
            const text = await evaluate('return bodyText();');
            if (!text.includes('Progress')) throw new Error('did not land on the progress tab');
            return `1 session stored, active cleared (screenshot ${shot})`;
        });

        await check('session: a second session can be started and left as a draft', async () => {
            if (!await evaluate(`return click(${JSON.stringify(L.today)});`)) throw new Error('no Today tab');
            await poll(async () => evaluate(`return bodyText().includes(${JSON.stringify(L.quickStart)});`), 5000, 'today screen');
            if (!await evaluate(`return click(${JSON.stringify(L.quickStart)});`)) throw new Error('no Quick start');
            await poll(async () => evaluate(`return bodyText().includes(${JSON.stringify(L.logSet)});`), 8000, 'session screen');
            if (!await evaluate(`return click(${JSON.stringify(L.logSet)});`)) throw new Error('no Log set');
            const st = await poll(async () => {
                const s = await evaluate('return await state();');
                return s && s.active && s.active.done === 1 ? s : null;
            }, 8000, 'draft set written');
            /* Park the rest timer so no timed write happens while the P0 checks run. */
            await evaluate(`return click(${JSON.stringify(L.skipRest)});`);
            await sleep(400);
            return `history: ${st.sessions} session, draft: 1 set done`;
        });

        /* 2. P0: development parameters must not change anything in production. */
        await check(devControl ? 'control: dev hooks are on window in a dev build' : 'P0: no development hooks on window', async () => {
            const hooks = await evaluate('return typeof window.__load;');
            if (devControl) {
                if (hooks === 'undefined') throw new Error('dev build has no window.__load: the check cannot see anything');
                return `window.__load is ${hooks}`;
            }
            if (hooks !== 'undefined') throw new Error(`window.__load is ${hooks}`);
            return 'window.__load undefined';
        });

        const baseline = await evaluate('return await state();');
        if (!baseline || (!baseline.sessions && !baseline.active)) throw new Error('no baseline state to compare');

        /* Production: none of these may touch the profile.
           Dev build: the same URLs must wipe it, which is what proves the
           production pass above is not vacuous. */
        const params = devControl ? ['?dev=1&fresh=1'] : [
            '?dev=1&fresh=1',
            '?dev=1&seed=1',
            '?dev=1&onboarded=1',
            '?dev=1&fresh=1&seed=1',
            '?lang=en&theme=dark',
        ];

        for (const param of params) {
            const name = devControl
                ? `control: ${param} wipes a dev build`
                : `P0: ${param} leaves the profile untouched`;
            await check(name, async () => {
                await goto(base + param);
                await sleep(1200);
                const after = await evaluate('return await state();');
                if (!after) throw new Error('storage unreadable after load');
                const changed = Object.keys(baseline).filter((k) => !same(after[k], baseline[k]));
                if (devControl) {
                    if (!changed.length) throw new Error('nothing changed: the P0 check cannot detect a wipe');
                    return `changed: ${changed.join(', ')}`;
                }
                if (changed.length) throw new Error(`state changed in: ${changed.join(', ')}`);
                return 'unchanged';
            });
        }

        await check(devControl ? 'control: the dev bundle does carry dev code' : 'bundle: no dev-only code in the shipped JavaScript', async () => {
            const script = await evaluate("return Array.from(document.querySelectorAll('script[src]')).map((s) => s.src).pop() || '';");
            if (!script) throw new Error('no script tag found');
            const res = await fetch(script);
            if (!res.ok) throw new Error(`fetch ${script} -> ${res.status}`);
            const js = await res.text();
            const markers = ['__load', 'load-devtools', 'get("dev")', "get('dev')", 'get("fresh")', 'get("seed")'];
            const found = markers.filter((m) => js.includes(m));
            if (devControl) {
                if (!found.length) throw new Error('dev bundle has no markers: the check cannot see anything');
                return `found ${found.length} markers (expected in a dev build)`;
            }
            if (found.length) throw new Error(`bundle still contains: ${found.join(', ')}`);
            return `${path.basename(new URL(script).pathname)}, ${(js.length / 1024 / 1024).toFixed(1)} MB, no dev markers`;
        });

        await check('layout: the stylesheet is applied', async () => {
            const style = await evaluate(`const el = document.querySelector('.ld-app');
                if (!el) return null;
                const cs = getComputedStyle(el);
                return { maxWidth: cs.maxWidth, bg: cs.backgroundColor, gap: cs.gap, sheets: document.styleSheets.length };`);
            if (!style) throw new Error('no .ld-app element');
            if (!style.sheets) throw new Error('no stylesheet loaded');
            if (style.maxWidth !== '620px') throw new Error(`.ld-app max-width is ${style.maxWidth}, expected 620px`);
            if (style.bg === 'rgba(0, 0, 0, 0)') throw new Error('.ld-app has no background colour');
            return `.ld-app ${style.maxWidth}, background ${style.bg}, ${style.sheets} stylesheet(s)`;
        });

        await check('page: no uncaught errors during the run', async () => {
            if (pageErrors.length) throw new Error(pageErrors.slice(0, 3).join(' | '));
            return '0 exceptions';
        });

        await goto(base);
        await screenshot(path.join(SHOTS, 'today.png'));
    } finally {
        await close();
        if (server) await server.close();
    }

    const failed = results.filter((r) => !r.ok);
    console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
    if (failed.length) process.exit(1);
}

run().catch((err) => {
    console.error(`e2e aborted: ${err.message}`);
    process.exit(1);
});
