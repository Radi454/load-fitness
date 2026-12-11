/* Build the gym-mode harness, drive it in headless Chrome at phone size and
   write the screenshots. DEV ONLY.
 *
 *   node src/features/workout/ui/dev/shots.mjs [--out DIR] [--only NN] [--audit]
 *
 * Uses the same headless-Chrome-over-CDP approach as scripts/e2e.mjs, so no test
 * framework and no browser download is needed. */
import { build } from 'esbuild';
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile, mkdir, copyFile, readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';

const here = path.dirname(new URL(import.meta.url).pathname);
const outDir = (() => {
    const i = process.argv.indexOf('--out');
    return i > -1 ? path.resolve(process.argv[i + 1]) : '/downloads/gym-shots';
})();
const dist = await mkdtemp(path.join(tmpdir(), 'ld-gym-preview-'));
const CHROME = process.env.CHROME_BIN || '/usr/bin/google-chrome';

/* ------------------------------- build ----------------------------------- */
await build({
    entryPoints: [path.join(here, 'preview.tsx')],
    bundle: true,
    outdir: dist,
    entryNames: 'preview',
    format: 'iife',
    jsx: 'automatic',
    target: ['es2020'],
    define: { 'process.env.NODE_ENV': '"development"', __DEV__: 'false' },
    loader: { '.ttf': 'dataurl', '.webp': 'dataurl', '.png': 'dataurl', '.svg': 'dataurl' },
    logLevel: 'warning',
});
await copyFile(path.join(here, 'index.html'), path.join(dist, 'index.html'));

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };
const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const file = path.join(dist, url.pathname === '/' ? 'index.html' : url.pathname);
    try {
        const body = await readFile(file);
        res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
        res.end(body);
    } catch {
        res.writeHead(404).end('not found');
    }
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
const base = `http://127.0.0.1:${port}/index.html`;

/* ------------------------------- chrome ---------------------------------- */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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

async function poll(fn, timeoutMs, label) {
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
        const value = await fn().catch(() => null);
        if (value) return value;
        await sleep(80);
    }
    throw new Error(`timeout: ${label}`);
}

async function launch({ width, height }) {
    const profile = await mkdtemp(path.join(tmpdir(), 'ld-gym-chrome-'));
    const devPort = 9600 + Math.floor(Math.random() * 300);
    const proc = spawn(CHROME, [
        '--headless=new', '--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage',
        '--hide-scrollbars', '--no-first-run', '--no-default-browser-check', '--disable-extensions',
        '--mute-audio', `--window-size=${width},${height}`, `--remote-debugging-port=${devPort}`,
        `--user-data-dir=${profile}`, 'about:blank',
    ], { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    proc.stderr.on('data', (d) => { stderr += String(d); });
    const version = await poll(async () => {
        const res = await fetch(`http://127.0.0.1:${devPort}/json/version`);
        return res.ok ? res.json() : null;
    }, 20000, 'chrome devtools endpoint');
    const ws = new WebSocket(version.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
        ws.onopen = resolve;
        ws.onerror = () => reject(new Error(`chrome websocket failed: ${stderr.slice(0, 300)}`));
    });
    const conn = new Conn(ws);
    const { targetId } = await conn.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await conn.send('Target.attachToTarget', { targetId, flatten: true });
    await conn.send('Page.enable', {}, sessionId);
    await conn.send('Runtime.enable', {}, sessionId);
    await conn.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: true }, sessionId);
    return { conn, sessionId, proc, profile, ws };
}

const HELPERS = `
const T = (e) => ((e && e.textContent) || '').replace(/\\s+/g, ' ').trim();
const ALL = (sel) => Array.from(document.querySelectorAll(sel));
const byText = (label, sel) => ALL(sel || 'button,a,[role="button"]').filter((e) => T(e) === label);
const clickText = (label, sel) => { const b = byText(label, sel); if (!b.length) throw new Error('no control: ' + label); b[b.length - 1].click(); return true; };
const setValue = (el, value) => {
  const proto = el.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : el.tagName === 'SELECT' ? window.HTMLSelectElement.prototype : window.HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
};
const fillByLabel = (label, value) => {
  const field = ALL('label').find((l) => T(l).startsWith(label));
  const input = field && field.querySelector('input,select,textarea');
  if (!input) throw new Error('no field: ' + label);
  setValue(input, value);
  return true;
};
const bodyText = () => document.body.innerText || '';
/* Which meal card holds an entry, by the meal heading on that card. */
const mealOfEntry = (name) => {
  const card = ALL('.ld-card').find((c) => c.querySelector('.ld-card-h') && T(c).includes(name));
  const h = card && card.querySelector('.ld-card-h');
  return h ? T(h) : null;
};
const mealCard = (label) => ALL('.ld-card').find((c) => {
  const h = c.querySelector('.ld-card-h');
  return h && T(h) === label;
});
/* The rendered value of one nutrient row in the details sheet. */
const nutrientRow = (label) => {
  const li = ALL('.ld-nt-nrow').find((r) => { const l = r.querySelector('.ld-nt-nrow-l'); return l && T(l).startsWith(label); });
  const v = li && li.querySelector('.ld-nt-nrow-v');
  return v ? T(v) : null;
};
const countIn = (label) => {
  const c = mealCard(label);
  return c ? c.querySelectorAll('.ld-nt-entry').length : -1;
};
const gymAttr = (name) => { const el = document.querySelector('[data-gym="' + name + '"]'); return el ? T(el) : null; };
const primary = () => { const b = document.querySelector('.ld-gm-primary'); return b ? T(b) : null; };
const openWeight = () => { const b = document.querySelector('[data-gym="weight"]'); if (!b) throw new Error('no weight value'); (b.closest('button') || b).click(); return true; };
const openReps = () => { const b = document.querySelector('[data-gym="reps"]'); if (!b) throw new Error('no reps value'); (b.closest('button') || b).click(); return true; };
const openAddFrom = (label) => {
  const card = mealCard(label);
  if (!card) throw new Error('no meal card: ' + label);
  const b = card.querySelector('.ld-mini-btn');
  if (!b) throw new Error('no add button in ' + label);
  b.click();
  return true;
};
`;

async function makePage(conn, sessionId) {
    const evaluate = async (body) => {
        const expression = `(async () => {\n${HELPERS}\n${body}\n})()`;
        const res = await conn.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId);
        if (res.exceptionDetails) {
            const d = res.exceptionDetails;
            throw new Error(`page error: ${(d.exception && d.exception.description) || d.text}`);
        }
        return res.result.value;
    };
    const goto = async (url) => {
        const loaded = conn.waitEvent('Page.loadEventFired', sessionId, 30000);
        await conn.send('Page.navigate', { url }, sessionId);
        await loaded;
        await poll(() => evaluate("return !!document.querySelector('.ld-app') && bodyText().length > 30;"), 20000, 'app rendered');
    };
    const shot = async (file) => {
        await mkdir(path.dirname(file), { recursive: true });
        const { data } = await conn.send('Page.captureScreenshot', { format: 'png' }, sessionId);
        await writeFile(file, Buffer.from(data, 'base64'));
        return file;
    };
    return { evaluate, goto, shot };
}

/* -------------------------------- shots ---------------------------------- */
const SHOTS = [
    {
        /* The default path: measurement off, the numbers seeded from settings, one
         * press logs the set and starts the rest. */
        name: '01-ready-fast', query: 'screen=ready-fast',
        async act(p) {
            await poll(() => p.evaluate("return !!document.querySelector('[data-gym=\"weight\"]');"), 10000, 'screen');
            const setText = await p.evaluate("return gymAttr('set');");
            if (!/2/.test(setText) || !/4/.test(setText)) throw new Error(`set counter reads ${setText}`);
            const w = await p.evaluate("return gymAttr('weight');");
            if (!/20/.test(w)) throw new Error(`weight reads ${w}`);
            const r = await p.evaluate("return gymAttr('reps');");
            if (!/10/.test(r)) throw new Error(`reps reads ${r}`);
            const last = await p.evaluate("return gymAttr('last-time');");
            if (!/60/.test(last) || !/8/.test(last)) throw new Error(`last time reads ${last}`);
            const prim = await p.evaluate("return primary();");
            if (prim !== 'سجّل المجموعة') throw new Error(`primary reads ${prim}`);
            await sleep(200);
        },
    },
    {
        /* Measurement on: the first press starts the set's stopwatch instead. */
        name: '02-ready-measured', query: 'screen=ready-measured',
        async act(p) {
            await poll(() => p.evaluate("return !!document.querySelector('[data-gym=\"weight\"]');"), 10000, 'screen');
            const prim = await p.evaluate("return primary();");
            if (prim !== 'ابدأ المجموعة') throw new Error(`primary reads ${prim}`);
            await sleep(200);
        },
    },
    {
        /* A set running: the stopwatch counts up from the start stamp, and the one
         * action is finishing the set. */
        name: '03-work-measured', query: 'screen=work',
        async act(p) {
            await poll(() => p.evaluate("return !!document.querySelector('[data-gym=\"timer\"]');"), 10000, 'set timer');
            const timer = await p.evaluate("return gymAttr('timer');");
            if (!/^0:(3[5-9]|4[0-9])$/.test(timer)) throw new Error(`set timer reads ${timer}`);
            const prim = await p.evaluate("return primary();");
            if (prim !== 'خلصت المجموعة') throw new Error(`primary reads ${prim}`);
            await sleep(200);
        },
    },
    {
        /* Finished, rest running, numbers still editable: confirm is the action. */
        name: '04-confirm-measured', query: 'screen=confirm',
        async act(p) {
            await poll(() => p.evaluate("return !!document.querySelector('[data-gym=\"rest\"]');"), 10000, 'rest');
            const rest = await p.evaluate("return gymAttr('rest');");
            if (!/^1:(0[0-9]|1[0-9]|2[0-9])$/.test(rest)) throw new Error(`rest reads ${rest}`);
            const prim = await p.evaluate("return primary();");
            if (prim !== 'تأكيد') throw new Error(`primary reads ${prim}`);
            const w = await p.evaluate("return gymAttr('weight');");
            if (!/25/.test(w)) throw new Error(`weight reads ${w}`);
            await sleep(200);
        },
    },
    {
        name: '05-rest', query: 'screen=rest',
        async act(p) {
            await poll(() => p.evaluate("return !!document.querySelector('[data-gym=\"rest\"]');"), 10000, 'rest');
            const rest = await p.evaluate("return gymAttr('rest');");
            if (!/^0:[0-5][0-9]$/.test(rest)) throw new Error(`rest reads ${rest}`);
            const prim = await p.evaluate("return primary();");
            if (prim !== null) throw new Error(`a primary action is showing during the rest: ${prim}`);
            await sleep(200);
        },
    },
    {
        /* The rest is over: the next set is offered, and starting stays the person's call. */
        name: '06-rest-over', query: 'screen=rest-over',
        async act(p) {
            await poll(() => p.evaluate("return !!document.querySelector('[data-gym=\"rest\"]');"), 10000, 'rest');
            const rest = await p.evaluate("return gymAttr('rest');");
            if (rest !== '0:00') throw new Error(`rest reads ${rest}`);
            const prim = await p.evaluate("return primary();");
            if (prim !== 'ابدأ المجموعة التالية') throw new Error(`primary reads ${prim}`);
            await sleep(200);
        },
    },
    {
        name: '07-last-set', query: 'screen=last-set',
        async act(p) {
            await poll(() => p.evaluate("return !!primary();"), 10000, 'primary');
            const prim = await p.evaluate("return primary();");
            if (prim !== 'إنهاء الحصة') throw new Error(`primary reads ${prim}`);
            await sleep(200);
        },
    },
    {
        /* The weight list: common numbers, one custom field, and no bodyweight on a
         * barbell movement. */
        name: '08-picker-weight', query: 'screen=ready-fast',
        async act(p) {
            await poll(() => p.evaluate("return !!document.querySelector('[data-gym=\"weight\"]');"), 10000, 'screen');
            await p.evaluate("openWeight(); return true;");
            await poll(() => p.evaluate("return !!document.querySelector('[data-gym=\"custom-input\"]');"), 8000, 'custom field');
            const opts = await p.evaluate("return ALL('.ld-gm-num').length;");
            if (opts < 15) throw new Error(`only ${opts} common weights offered`);
            const bw = await p.evaluate("return ALL('.ld-gm-bw').length;");
            if (bw !== 0) throw new Error('bodyweight offered on a barbell movement');
            await sleep(250);
        },
    },
    {
        name: '09-picker-reps', query: 'screen=ready-fast',
        async act(p) {
            await poll(() => p.evaluate("return !!document.querySelector('[data-gym=\"reps\"]');"), 10000, 'screen');
            await p.evaluate("openReps(); return true;");
            await poll(() => p.evaluate("return !!document.querySelector('[data-gym=\"custom-input\"]');"), 8000, 'custom field');
            const opts = await p.evaluate("return ALL('.ld-gm-num').length;");
            if (opts < 14) throw new Error(`only ${opts} rep counts offered`);
            await sleep(250);
        },
    },
    {
        /* A bodyweight movement offers bodyweight, and the set reads as one. */
        name: '10-bodyweight', query: 'screen=bodyweight',
        async act(p) {
            await poll(() => p.evaluate("return !!document.querySelector('[data-gym=\"weight\"]');"), 10000, 'screen');
            const w = await p.evaluate("return gymAttr('weight');");
            if (!w.includes('وزن الجسم')) throw new Error(`weight reads ${w}`);
            await p.evaluate("openWeight(); return true;");
            await poll(() => p.evaluate("return !!document.querySelector('.ld-gm-bw');"), 8000, 'bodyweight choice');
            await sleep(250);
        },
    },
    {
        /* 17.5 is a weight: the custom field takes a fraction, and the reps take 13. */
        name: '11-fractional', query: 'screen=fractional',
        async act(p) {
            await poll(() => p.evaluate("return !!document.querySelector('[data-gym=\"weight\"]');"), 10000, 'screen');
            const w = await p.evaluate("return gymAttr('weight');");
            if (!w.includes('17.5')) throw new Error(`weight reads ${w}`);
            const r = await p.evaluate("return gymAttr('reps');");
            if (!/13/.test(r)) throw new Error(`reps reads ${r}`);
            await p.evaluate("openWeight(); return true;");
            await poll(() => p.evaluate("return !!document.querySelector('[data-gym=\"custom-input\"]');"), 8000, 'custom field');
            await p.evaluate("setValue(document.querySelector('[data-gym=\"custom-input\"]'), '17.5'); return true;");
            await sleep(200);
        },
    },
    {
        /* Measured summary: the session time, the measured set time and the rest are
         * three different numbers. */
        name: '12-summary-measured', query: 'screen=summary-measured',
        async act(p) {
            await poll(() => p.evaluate("return !!document.querySelector('[data-gym=\"summary-session\"]');"), 10000, 'summary');
            const s = await p.evaluate("return gymAttr('summary-session');");
            if (!/^0?14:/.test(s) && !/^14:/.test(s)) throw new Error(`session time reads ${s}`);
            const st = await p.evaluate("return gymAttr('summary-set-time');");
            if (st.includes('غير مقاس')) throw new Error('a measured set reads as not measured');
            const rest = await p.evaluate("return gymAttr('summary-rest');");
            if (rest === '0:00') throw new Error('rest reads zero after a rest ran');
            await sleep(250);
        },
    },
    {
        /* Fast summary: no measured set time, and it says so instead of showing 0:00. */
        name: '13-summary-fast', query: 'screen=summary-fast',
        async act(p) {
            await poll(() => p.evaluate("return !!document.querySelector('[data-gym=\"summary-set-time\"]');"), 10000, 'summary');
            const st = await p.evaluate("return gymAttr('summary-set-time');");
            if (!st.includes('غير مقاس')) throw new Error(`fast set time reads ${st}`);
            await sleep(250);
        },
    },
    {
        /* While the write is unresolved the action says saving and cannot be pressed twice. */
        name: '14-saving', query: 'screen=saving',
        async act(p) {
            await poll(() => p.evaluate("return !!document.querySelector('.ld-gm-primary');"), 10000, 'primary');
            const prim = await p.evaluate("return primary();");
            if (prim !== 'بيتحفظ…') throw new Error(`primary reads ${prim}`);
            const disabled = await p.evaluate("return document.querySelector('.ld-gm-primary').disabled;");
            if (!disabled) throw new Error('the action is pressable while the write is unresolved');
            await sleep(200);
        },
    },
    {
        /* A refused write says so, and the action stays live for the retry. */
        name: '15-error', query: 'screen=error',
        async act(p) {
            await poll(() => p.evaluate("return !!document.querySelector('.ld-gm-error');"), 10000, 'error line');
            const err = await p.evaluate("return T(document.querySelector('.ld-gm-error'));");
            if (!err.includes('ماتحفظتش')) throw new Error(`error reads ${err}`);
            const disabled = await p.evaluate("return document.querySelector('.ld-gm-primary').disabled;");
            if (disabled) throw new Error('the retry is disabled after a refusal');
            await sleep(200);
        },
    },
    { name: '16-defaults', query: 'screen=defaults', async act(p) { await poll(() => p.evaluate("return bodyText().includes('الوزن الافتراضي');"), 10000, 'defaults card'); await sleep(200); } },
    {
        name: '17-lb', query: 'screen=lb&lang=en',
        async act(p) {
            await poll(() => p.evaluate("return !!document.querySelector('[data-gym=\"weight\"]');"), 10000, 'screen');
            const w = await p.evaluate("return gymAttr('weight');");
            if (!/lb/.test(w)) throw new Error(`weight reads ${w}`);
            await sleep(200);
        },
    },
    {
        name: '18-partial', query: 'screen=partial',
        async act(p) {
            await poll(() => p.evaluate("return !!document.querySelector('[data-gym=\"set\"]');"), 10000, 'screen');
            const setText = await p.evaluate("return gymAttr('set');");
            if (!/3/.test(setText)) throw new Error(`set counter reads ${setText}`);
            await sleep(200);
        },
    },
    { name: '19-ready-fast-english', query: 'screen=ready-fast&lang=en', async act(p) { await poll(() => p.evaluate("return primary() === 'Log set';"), 10000, 'Log set'); await sleep(150); } },
    { name: '20-ready-measured-english', query: 'screen=ready-measured&lang=en', async act(p) { await poll(() => p.evaluate("return primary() === 'Start set';"), 10000, 'Start set'); await sleep(150); } },
    { name: '21-work-english', query: 'screen=work&lang=en', async act(p) { await poll(() => p.evaluate("return primary() === 'Finish set';"), 10000, 'Finish set'); await sleep(150); } },
    { name: '22-confirm-english', query: 'screen=confirm&lang=en', async act(p) { await poll(() => p.evaluate("return primary() === 'Confirm';"), 10000, 'Confirm'); await sleep(150); } },
    { name: '23-rest-english', query: 'screen=rest&lang=en', async act(p) { await poll(() => p.evaluate("return !!document.querySelector('[data-gym=\"rest\"]');"), 10000, 'rest'); await sleep(150); } },
    { name: '24-rest-over-english', query: 'screen=rest-over&lang=en', async act(p) { await poll(() => p.evaluate("return primary() === 'Start the next set';"), 10000, 'next set'); await sleep(150); } },
    { name: '25-summary-fast-english', query: 'screen=summary-fast&lang=en', async act(p) { await poll(() => p.evaluate("return (gymAttr('summary-set-time') || '').includes('Not measured');"), 10000, 'Not measured'); await sleep(150); } },
    { name: '26-summary-measured-english', query: 'screen=summary-measured&lang=en', async act(p) { await poll(() => p.evaluate("return !!document.querySelector('[data-gym=\"summary-session\"]');"), 10000, 'summary'); await sleep(150); } },
    { name: '27-picker-weight-english', query: 'screen=ready-fast&lang=en', async act(p) { await poll(() => p.evaluate("return !!document.querySelector('[data-gym=\"weight\"]');"), 10000, 'screen'); await p.evaluate("openWeight(); return true;"); await poll(() => p.evaluate("return !!document.querySelector('[data-gym=\"custom-input\"]');"), 8000, 'custom'); await sleep(200); } },
    { name: '28-defaults-english', query: 'screen=defaults&lang=en', async act(p) { await poll(() => p.evaluate("return bodyText().includes('Default weight');"), 10000, 'defaults'); await sleep(150); } },
    { name: '29-ready-fast-360', query: 'screen=ready-fast', width: 360, height: 800, async act(p) { await poll(() => p.evaluate("return !!primary();"), 10000, 'primary'); await sleep(150); } },
    { name: '30-ready-fast-english-360', query: 'screen=ready-fast&lang=en', width: 360, height: 800, async act(p) { await poll(() => p.evaluate("return primary() === 'Log set';"), 10000, 'Log set'); await sleep(150); } },
    { name: '31-work-360', query: 'screen=work', width: 360, height: 800, async act(p) { await poll(() => p.evaluate("return !!document.querySelector('[data-gym=\"timer\"]');"), 10000, 'timer'); await sleep(150); } },
    { name: '32-confirm-360-english', query: 'screen=confirm&lang=en', width: 360, height: 800, async act(p) { await poll(() => p.evaluate("return primary() === 'Confirm';"), 10000, 'Confirm'); await sleep(150); } },
    { name: '33-picker-weight-360', query: 'screen=ready-fast', width: 360, height: 800, async act(p) { await poll(() => p.evaluate("return !!document.querySelector('[data-gym=\"weight\"]');"), 10000, 'screen'); await p.evaluate("openWeight(); return true;"); await poll(() => p.evaluate("return !!document.querySelector('[data-gym=\"custom-input\"]');"), 8000, 'custom'); await sleep(200); } },
];

/* --------------------------------- run ----------------------------------- */
let failed = 0;
const onlyIdx = process.argv.indexOf('--only');
const only = onlyIdx > -1 ? process.argv[onlyIdx + 1] : null;
const audit = process.argv.includes('--audit');
const chosen = audit ? [] : (only ? SHOTS.filter((s) => s.name.startsWith(only)) : SHOTS);
for (const spec of chosen) {
    const width = spec.width || 390;
    const height = spec.height || 844;
    const chrome = await launch({ width, height });
    try {
        const page = await makePage(chrome.conn, chrome.sessionId);
        await page.goto(`${base}?${spec.query}`);
        if (spec.act) await spec.act(page);
        const file = path.join(outDir, `${spec.name}.png`);
        await page.shot(file);
        console.log(`shot ${file}`);
    } catch (err) {
        failed += 1;
        console.error(`FAILED ${spec.name}: ${err.message}`);
    } finally {
        try { chrome.ws.close(); } catch { /* ignore */ }
        chrome.proc.kill('SIGKILL');
        await rm(chrome.profile, { recursive: true, force: true }).catch(() => {});
    }
}

/* `--audit` walks every state in Arabic and English and flags any text that is
 * a bare string key instead of a sentence. */
if (audit) {
    const i18nSrc = await readFile(path.join(here, '..', 'i18n.ts'), 'utf8');
    const keys = [...i18nSrc.matchAll(/^\s{4}([A-Za-z][A-Za-z0-9_]*):\s*\[/gm)]
        .map((m) => m[1])
        .filter((k) => /[A-Z_]/.test(k));
    const keyRe = new RegExp(`\\b(${keys.join('|')})\\b`);
    const findings = [];
    let screens = 0;
    let pickerStates = 0;
    for (const lg of ['ar', 'en']) {
        const chrome = await launch({ width: 390, height: 844 });
        try {
            const p = await makePage(chrome.conn, chrome.sessionId);
            for (const spec of (only ? SHOTS.filter((x) => x.name.includes(only)) : SHOTS)) {
                const q = spec.query.includes('lang=') ? spec.query : `${spec.query}&lang=${lg}`;
                await p.goto(`${base}?${q}`);
                if (spec.act) { try { await spec.act(p); } catch { /* the state may not apply here */ } }
                screens += 1;
                console.log(`audit ${lg} ${spec.name}`);
                const texts = await p.evaluate(`const out = [];
                    document.querySelectorAll('*').forEach((el) => {
                        for (const n of el.childNodes) if (n.nodeType === 3) out.push(n.nodeValue);
                        for (const a of ['aria-label', 'placeholder', 'title', 'alt']) {
                            const v = el.getAttribute && el.getAttribute(a);
                            if (v) out.push(v);
                        }
                    });
                    return out.map((t) => String(t).trim()).filter(Boolean);`);
                for (const t of texts) {
                    const hit = t.match(keyRe);
                    if (hit) findings.push({ lang: lg, screen: spec.name, key: hit[1], text: t.slice(0, 140) });
                }
                /* The weight picker holds the whole grid and the custom field, so
                 * open it and audit that branch too. */
                const opened = await p.evaluate(`const b = document.querySelector('[data-gym="weight"]');
                    if (!b) return false; (b.closest('button') || b).click(); return true;`);
                if (opened) {
                    pickerStates += 1;
                    await sleep(300);
                    const more = await p.evaluate(`const out = [];
                        document.querySelectorAll('*').forEach((el) => {
                            for (const n of el.childNodes) if (n.nodeType === 3) out.push(n.nodeValue);
                            for (const a of ['aria-label', 'placeholder', 'title', 'alt']) {
                                const v = el.getAttribute && el.getAttribute(a);
                                if (v) out.push(v);
                            }
                        });
                        return out.map((t) => String(t).trim()).filter(Boolean);`);
                    for (const t of more) {
                        const hit = t.match(keyRe);
                        if (hit) findings.push({ lang: lg, screen: `${spec.name} (portions)`, key: hit[1], text: t.slice(0, 140) });
                    }
                }
            }
        } finally {
            try { chrome.ws.close(); } catch { /* ignore */ }
            chrome.proc.kill('SIGKILL');
            await rm(chrome.profile, { recursive: true, force: true }).catch(() => {});
        }
    }
    console.log(`audited ${screens} screen states (${pickerStates} with the weight picker open), ${keys.length} key-shaped strings`);
    console.log(findings.length ? JSON.stringify(findings, null, 1) : 'no bare keys found');
    if (findings.length) process.exitCode = 1;
}

server.close();
await rm(dist, { recursive: true, force: true }).catch(() => {});
if (failed) {
    console.error(`${failed} shot(s) failed`);
    process.exit(1);
}
