/* Build the nutrition UI harness, drive it in headless Chrome at phone size and
   write the screenshots. DEV ONLY.
 *
 *   node src/features/nutrition/ui/dev/shots.mjs [--out DIR]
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
    return i > -1 ? path.resolve(process.argv[i + 1]) : '/downloads/nutrition-shots';
})();
const dist = await mkdtemp(path.join(tmpdir(), 'ld-nutrition-preview-'));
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
    const profile = await mkdtemp(path.join(tmpdir(), 'ld-nutrition-chrome-'));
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
    { name: '01-card-with-target', query: 'screen=card' },
    { name: '02-card-empty-day', query: 'screen=card-empty' },
    { name: '03-card-no-target', query: 'screen=card-notarget' },
    {
        name: '04-log-day', query: 'screen=log',
        async act(p) {
            await poll(() => p.evaluate("return bodyText().includes('كشري');"), 10000, 'log rendered');
        },
    },
    { name: '05-log-empty-day', query: 'screen=log-empty' },
    {
        name: '06-add-search-arabic', query: 'screen=add',
        async act(p) {
            await p.evaluate("const i = ALL('input[type=search]')[0]; setValue(i, 'عيش'); return true;");
            await poll(() => p.evaluate("return ALL('.ld-nt-result').length === 1 && !bodyText().includes('بيحمّل');"), 10000, 'search results');
        },
    },
    {
        name: '07-add-search-latin', query: 'screen=add',
        async act(p) {
            await p.evaluate("const i = ALL('input[type=search]')[0]; setValue(i, 'koshary'); return true;");
            await poll(() => p.evaluate("return ALL('.ld-nt-result').length === 1 && !bodyText().includes('بيحمّل');"), 10000, 'search results');
        },
    },
    {
        name: '08-add-quantity-preview', query: 'screen=add',
        async act(p) {
            await p.evaluate("const i = ALL('input[type=search]')[0]; setValue(i, 'فول'); return true;");
            await poll(() => p.evaluate("return ALL('.ld-nt-result').length >= 1 && !bodyText().includes('بيحمّل');"), 10000, 'search results');
            await p.evaluate("const b = ALL('.ld-nt-result')[0]; if (!b) throw new Error('no result'); b.click(); return true;");
            await poll(() => p.evaluate("return !!document.querySelector('.ld-nt-preview') && !!document.querySelector('.ld-nt-amount');"), 10000, 'quantity step');
            await sleep(250);
        },
    },
    {
        name: '09-add-from-label', query: 'screen=add',
        async act(p) {
            await p.evaluate("clickText('أضف من الملصق'); return true;");
            await poll(() => p.evaluate("return bodyText().includes('اسم الصنف');"), 8000, 'label form');
            await p.evaluate(`
                fillByLabel('اسم الصنف', 'زبادي يوناني بلدي');
                fillByLabel('الكمية اللي الملصق ليها', '170');
                fillByLabel('السعرات', '97');
                fillByLabel('بروتين (جم)', '9');
                fillByLabel('كارب (جم)', '3.6');
                fillByLabel('دهون (جم)', '5');
                fillByLabel('ألياف (جم)', '0');
                return true;`);
            await sleep(200);
        },
    },
    {
        name: '10-calories-only', query: 'screen=add',
        async act(p) {
            await p.evaluate("clickText('سعرات فقط'); return true;");
            await poll(() => p.evaluate("return bodyText().includes('سعرات فقط') && bodyText().includes('اللي هيكون ناقص');"), 8000, 'energy form');
            await p.evaluate(`
                fillByLabel('اسم الصنف', 'ساندوتش من بره');
                fillByLabel('الكمية اللي الملصق ليها', '220');
                fillByLabel('السعرات', '480');
                return true;`);
            await sleep(200);
        },
    },
    {
        /* The post-save state: a calories-only food lands in the log with its
         * macros unknown, which is where the day totals must agree with the row. */
        name: '29-calories-only-saved', query: 'screen=add',
        async act(p) {
            await p.evaluate("clickText('سعرات فقط'); return true;");
            await poll(() => p.evaluate("return bodyText().includes('اللي هيكون ناقص');"), 8000, 'energy form');
            await p.evaluate(`
                fillByLabel('اسم الصنف', 'ساندوتش من بره');
                fillByLabel('الكمية اللي الملصق ليها', '220');
                fillByLabel('السعرات', '480');
                return true;`);
            await sleep(200);
            await p.evaluate("clickText('احفظ وأضف'); return true;");
            await poll(() => p.evaluate("return bodyText().includes('ساندوتش من بره') && !document.querySelector('.ld-nt-sheet');"), 10000, 'saved entry');
            await sleep(300);
        },
    },
    {
        /* The same save on an otherwise empty day: every macro in the day is
         * unknown, which is where a 0 g total claims more than it knows. */
        name: '30-calories-only-only-entry', query: 'screen=add&empty=1',
        async act(p) {
            await p.evaluate("clickText('سعرات فقط'); return true;");
            await poll(() => p.evaluate("return bodyText().includes('اللي هيكون ناقص');"), 8000, 'energy form');
            await p.evaluate(`
                fillByLabel('اسم الصنف', 'ساندوتش من بره');
                fillByLabel('الكمية اللي الملصق ليها', '220');
                fillByLabel('السعرات', '480');
                return true;`);
            await sleep(200);
            await p.evaluate("clickText('احفظ وأضف'); return true;");
            await poll(() => p.evaluate("return bodyText().includes('ساندوتش من بره') && !document.querySelector('.ld-nt-sheet');"), 10000, 'saved entry');
            await sleep(300);
        },
    },
    {
        name: '31-calories-only-saved-english', query: 'screen=add&lang=en',
        async act(p) {
            await p.evaluate("clickText('Calories only'); return true;");
            await poll(() => p.evaluate("return bodyText().includes('missing');"), 8000, 'energy form');
            await p.evaluate(`
                fillByLabel('Food name', 'Sandwich');
                fillByLabel('The amount the label is for', '220');
                fillByLabel('Calories', '480');
                return true;`);
            await sleep(200);
            await p.evaluate("clickText('Save and add'); return true;");
            await poll(() => p.evaluate("return bodyText().includes('Sandwich') && !document.querySelector('.ld-nt-sheet');"), 10000, 'saved entry');
            await sleep(300);
        },
    },
    {
        name: '32-calories-only-only-entry-english', query: 'screen=add&lang=en&empty=1',
        async act(p) {
            await p.evaluate("clickText('Calories only'); return true;");
            await poll(() => p.evaluate("return bodyText().includes('missing');"), 8000, 'energy form');
            await p.evaluate(`
                fillByLabel('Food name', 'Sandwich');
                fillByLabel('The amount the label is for', '220');
                fillByLabel('Calories', '480');
                return true;`);
            await sleep(200);
            await p.evaluate("clickText('Save and add'); return true;");
            await poll(() => p.evaluate("return bodyText().includes('Sandwich') && !document.querySelector('.ld-nt-sheet');"), 10000, 'saved entry');
            await sleep(300);
        },
    },
    {
        /* Opened from the dinner row: the saved meal must land in dinner, not in
         * whatever meal the clock is nearest to. */
        name: '33-saved-meal-into-dinner', query: 'screen=log',
        async act(p) {
            await poll(() => p.evaluate("return !!mealCard('عشا');"), 10000, 'log');
            const before = await p.evaluate("return countIn('عشا');");
            await p.evaluate("openAddFrom('عشا'); return true;");
            await poll(() => p.evaluate("return bodyText().includes('فطاري المعتاد');"), 8000, 'saved meals');
            await p.evaluate("const b = ALL('.ld-nt-savedrow').find((x) => T(x).includes('فطاري المعتاد')); if (!b) throw new Error('no saved row'); b.click(); return true;");
            await poll(() => p.evaluate("return bodyText().includes('راجع الكميات');"), 8000, 'review');
            const chip = await p.evaluate("const c = document.querySelector('.ld-chip.is-on'); return c ? T(c) : null;");
            if (chip !== 'عشا') throw new Error(`sheet opened on ${chip}, expected عشا`);
            await p.evaluate("clickText('سجّلها'); return true;");
            await poll(() => p.evaluate("return !document.querySelector('.ld-nt-sheet');"), 10000, 'sheet closed');
            await poll(() => p.evaluate("return countIn('عشا') !== " + before + ";"), 10000, 'entry to appear in عشا');
            const after = await p.evaluate("const c = mealCard('عشا'); if (c) c.scrollIntoView({ block: 'center' }); return countIn('عشا');");
            if (after !== before + 3) throw new Error(`عشا went from ${before} to ${after} entries, expected 3 more`);
            await sleep(250);
        },
    },
    {
        name: '34-saved-meal-into-breakfast', query: 'screen=log',
        async act(p) {
            await poll(() => p.evaluate("return !!mealCard('فطار');"), 10000, 'log');
            const before = await p.evaluate("return countIn('فطار');");
            await p.evaluate("openAddFrom('فطار'); return true;");
            await poll(() => p.evaluate("return bodyText().includes('فطاري المعتاد');"), 8000, 'saved meals');
            await p.evaluate("const b = ALL('.ld-nt-savedrow').find((x) => T(x).includes('فطاري المعتاد')); if (!b) throw new Error('no saved row'); b.click(); return true;");
            await poll(() => p.evaluate("return bodyText().includes('راجع الكميات');"), 8000, 'review');
            const chip = await p.evaluate("const c = document.querySelector('.ld-chip.is-on'); return c ? T(c) : null;");
            if (chip !== 'فطار') throw new Error(`sheet opened on ${chip}, expected فطار`);
            await p.evaluate("clickText('سجّلها'); return true;");
            await poll(() => p.evaluate("return !document.querySelector('.ld-nt-sheet');"), 10000, 'sheet closed');
            await poll(() => p.evaluate("return countIn('فطار') !== " + before + ";"), 10000, 'entry to appear in فطار');
            const after = await p.evaluate("const c = mealCard('فطار'); if (c) c.scrollIntoView({ block: 'center' }); return countIn('فطار');");
            if (after !== before + 3) throw new Error(`فطار went from ${before} to ${after} entries, expected 3 more`);
            await sleep(250);
        },
    },
    {
        /* A small positive micronutrient must never print as zero: 150 g of foul
         * carries 0.15 mg of thiamin, which at 0 decimals used to read "0". */
        name: '35-small-micronutrient', query: 'screen=sheet-details',
        async act(p) {
            await poll(() => p.evaluate("return bodyText().includes('الفيتامينات والمعادن');"), 8000, 'details');
            const v = await p.evaluate("return nutrientRow('ثيامين');");
            if (v === null) throw new Error('no thiamin row');
            if (!(parseFloat(v.replace(/[^0-9.]/g, '')) > 0)) throw new Error(`thiamin rendered as ${v}`);
            await p.evaluate("const li = ALL('.ld-nt-nrow').find((r) => T(r).startsWith('ثيامين')); if (li) li.scrollIntoView({ block: 'center' }); return true;");
            await sleep(250);
        },
    },
    {
        name: '36-small-micronutrient-english', query: 'screen=sheet-details&lang=en',
        async act(p) {
            await poll(() => p.evaluate("return bodyText().includes('Vitamins and minerals');"), 8000, 'details');
            const v = await p.evaluate("return nutrientRow('Thiamin');");
            if (v === null) throw new Error('no thiamin row');
            if (!(parseFloat(v.replace(/[^0-9.]/g, '')) > 0)) throw new Error(`thiamin rendered as ${v}`);
            await p.evaluate("const li = ALL('.ld-nt-nrow').find((r) => T(r).startsWith('Thiamin')); if (li) li.scrollIntoView({ block: 'center' }); return true;");
            await sleep(250);
        },
    },
    {
        /* The erase sheet names what goes and what stays before anything is deleted. */
        name: '37-erase-sheet', query: 'screen=settings',
        async act(p) {
            await poll(() => p.evaluate("return bodyText().includes('امسح بيانات التغذية');"), 8000, 'settings');
            await p.evaluate("const b = ALL('button').find((x) => T(x) === 'امسح'); if (!b) throw new Error('no erase button'); b.click(); return true;");
            await poll(() => p.evaluate("return bodyText().includes('تمارينك وتاريخ تدريبك مش هيتلمسوا');"), 8000, 'erase sheet');
            await sleep(250);
        },
    },
    {
        name: '38-erase-confirmed', query: 'screen=settings',
        async act(p) {
            await poll(() => p.evaluate("return bodyText().includes('امسح بيانات التغذية');"), 8000, 'settings');
            await p.evaluate("const b = ALL('button').find((x) => T(x) === 'امسح'); if (!b) throw new Error('no erase button'); b.click(); return true;");
            await poll(() => p.evaluate("return bodyText().includes('تمارينك وتاريخ تدريبك مش هيتلمسوا');"), 8000, 'erase sheet');
            await p.evaluate("clickText('امسح سجل الأكل والوجبات المحفوظة والهدف'); return true;");
            await poll(() => p.evaluate("return bodyText().includes('بيانات التغذية اتمسحت');"), 8000, 'erase done');
            await sleep(250);
        },
    },
    {
        name: '39-erase-confirmed-english', query: 'screen=settings&lang=en',
        async act(p) {
            await poll(() => p.evaluate("return bodyText().includes('Erase nutrition data');"), 8000, 'settings');
            await p.evaluate("const b = ALL('button').find((x) => T(x) === 'Erase'); if (!b) throw new Error('no erase button'); b.click(); return true;");
            await poll(() => p.evaluate("return bodyText().includes('Your workouts and training history are not touched');"), 8000, 'erase sheet');
            await p.evaluate("clickText('Erase the food log, saved meals and target'); return true;");
            await poll(() => p.evaluate("return bodyText().includes('Nutrition data erased');"), 8000, 'erase done');
            await sleep(250);
        },
    },
    {
        /* A wipe that the store refuses must show a failure, never a success. */
        name: '40-erase-failed', query: 'screen=settings&fail=wipe',
        async act(p) {
            await poll(() => p.evaluate("return bodyText().includes('امسح بيانات التغذية');"), 8000, 'settings');
            await p.evaluate("const b = ALL('button').find((x) => T(x) === 'امسح'); if (!b) throw new Error('no erase button'); b.click(); return true;");
            await poll(() => p.evaluate("return bodyText().includes('تمارينك وتاريخ تدريبك مش هيتلمسوا');"), 8000, 'erase sheet');
            await p.evaluate("clickText('امسح سجل الأكل والوجبات المحفوظة والهدف'); return true;");
            await poll(() => p.evaluate("return bodyText().includes('مقدرناش نمسح');"), 8000, 'erase failure');
            if (await p.evaluate("return bodyText().includes('بيانات التغذية اتمسحت');")) throw new Error('reported success after a failed wipe');
            await sleep(250);
        },
    },
    {
        /* The log after a wipe: empty, and the training card above it is untouched. */
        name: '41-log-after-erase', query: 'screen=log&erased=1',
        async act(p) {
            await poll(() => p.evaluate("return bodyText().includes('مفيش إدخالات في اليوم ده');"), 8000, 'empty log');
            await sleep(250);
        },
    },
    {
        /* Export: the file handed to the download carries the entries. */
        name: '42-export', query: 'screen=settings',
        async act(p) {
            await poll(() => p.evaluate("return bodyText().includes('صدّر بيانات التغذية');"), 8000, 'settings');
            await p.evaluate(`window.__blob = null; const orig = URL.createObjectURL;
                URL.createObjectURL = (b) => { window.__blob = b; return orig.call(URL, b); }; return true;`);
            await p.evaluate("const b = ALL('button').find((x) => T(x) === 'صدّر'); if (!b) throw new Error('no export button'); b.click(); return true;");
            await poll(() => p.evaluate("return bodyText().includes('one-more-nutrition-') || bodyText().includes('اتحفظ');"), 8000, 'export toast');
            const text = await p.evaluate("return window.__blob ? await window.__blob.text() : null;");
            if (!text) throw new Error('no file handed to the download');
            const parsed = JSON.parse(text);
            const entries = parsed.data && parsed.data.foodEntries ? parsed.data.foodEntries.length : 0;
            if (!(entries > 0)) throw new Error(`exported file has ${entries} entries`);
            await sleep(200);
        },
    },
    { name: '11-details', query: 'screen=sheet-details', async act(p) { await poll(() => p.evaluate("return bodyText().includes('الفيتامينات والمعادن');"), 8000, 'details'); } },
    { name: '12-saved-meal-review', query: 'screen=sheet-saved', async act(p) { await poll(() => p.evaluate("return bodyText().includes('راجع الكميات');"), 8000, 'review'); await sleep(250); } },
    { name: '13-edit-quantity', query: 'screen=sheet-qty', async act(p) { await poll(() => p.evaluate("return !!document.querySelector('.ld-nt-preview');"), 8000, 'qty'); await sleep(250); } },
    { name: '14-move-entry', query: 'screen=sheet-move' },
    { name: '15-repeat-past-day', query: 'screen=sheet-repeat', async act(p) { await poll(() => p.evaluate("return bodyText().includes('كرّر الوجبة كلها');"), 8000, 'repeat'); } },
    { name: '16-save-meal', query: 'screen=sheet-savemeal' },
    {
        name: '17-delete-undo', query: 'screen=log',
        async act(p) {
            await poll(() => p.evaluate("return bodyText().includes('كشري');"), 10000, 'log');
            await p.evaluate("const b = ALL('.ld-nt-act.is-danger')[0]; if (!b) throw new Error('no delete'); b.click(); return true;");
            await poll(() => p.evaluate("return !!document.querySelector('.ld-nt-toast');"), 8000, 'toast');
            await sleep(200);
        },
    },
    {
        name: '18-search-failure', query: 'screen=add&fail=search',
        async act(p) {
            await p.evaluate("const i = ALL('input[type=search]')[0]; setValue(i, 'فول'); return true;");
            await poll(() => p.evaluate("return bodyText().includes('البحث مشتغلش');"), 10000, 'failure state');
        },
    },
    { name: '19-log-english-dark', query: 'screen=log&lang=en&theme=dark', async act(p) { await poll(() => p.evaluate("return bodyText().includes('Koshari');"), 10000, 'log en'); } },
    { name: '20-settings', query: 'screen=settings' },
    { name: '26-settings-english', query: 'screen=settings&lang=en' },
    { name: '27-settings-no-target', query: 'screen=settings-notarget' },
    { name: '28-settings-no-target-english', query: 'screen=settings-notarget&lang=en' },
    { name: '24-storage-unavailable', query: 'screen=log&fail=storage', async act(p) { await poll(() => p.evaluate("return bodyText().includes('التخزين على الجهاز مش متاح');"), 10000, 'storage failure'); } },
    { name: '25-card-storage-unavailable', query: 'screen=card&fail=storage', async act(p) { await poll(() => p.evaluate("return bodyText().includes('التخزين على الجهاز مش متاح');"), 10000, 'storage failure'); } },
    { name: '21-log-360', query: 'screen=log', width: 360, height: 800, async act(p) { await poll(() => p.evaluate("return bodyText().includes('كشري');"), 10000, 'log 360'); } },
    { name: '22-card-360', query: 'screen=card', width: 360, height: 800 },
    { name: '23-add-quantity-360', query: 'screen=add', width: 360, height: 800,
        async act(p) {
            await p.evaluate("const i = ALL('input[type=search]')[0]; setValue(i, 'لبن'); return true;");
            await poll(() => p.evaluate("return ALL('.ld-nt-result').length >= 1 && !bodyText().includes('بيحمّل');"), 10000, 'search');
            await p.evaluate("const b = ALL('.ld-nt-result')[0]; if (!b) throw new Error('no result'); b.click(); return true;");
            await poll(() => p.evaluate("return !!document.querySelector('.ld-nt-preview');"), 10000, 'preview');
            await sleep(250);
        } },
];

/* --------------------------------- run ----------------------------------- */
let failed = 0;
const onlyIdx = process.argv.indexOf('--only');
const only = onlyIdx > -1 ? process.argv[onlyIdx + 1] : null;
const check = process.argv.includes('--check');
const audit = process.argv.includes('--audit');
const chosen = check || audit ? [] : (only ? SHOTS.filter((s) => s.name.startsWith(only)) : SHOTS);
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

/* `--check` drives the stepper for real and prints the amounts it lands on. */
if (check) {
    const chrome = await launch({ width: 390, height: 844 });
    try {
        const p = await makePage(chrome.conn, chrome.sessionId);
        await p.goto(`${base}?screen=sheet-qty`);
        await poll(() => p.evaluate("return !!document.querySelector('.ld-nt-amount-v');"), 10000, 'stepper');
        const read = () => p.evaluate("const b = document.querySelector('.ld-nt-amount-v'); return b ? b.textContent : null;");
        const plus = () => p.evaluate("const bs = ALL('.ld-nt-amount-b'); bs[bs.length - 1].click(); return true;");
        const minus = () => p.evaluate("const bs = ALL('.ld-nt-amount-b'); bs[0].click(); return true;");
        const start = await read();
        const steps = [start];
        for (let i = 0; i < 3; i += 1) { await plus(); await sleep(90); steps.push(await read()); }
        await minus(); await sleep(90); steps.push(await read());
        await p.evaluate("const bs = ALL('.ld-nt-amount-b'); bs[bs.length - 1].dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); return true;");
        await sleep(1000);
        await p.evaluate("const bs = ALL('.ld-nt-amount-b'); bs[bs.length - 1].dispatchEvent(new PointerEvent('pointerup', { bubbles: true })); return true;");
        await sleep(250);
        const held = await read();
        console.log(JSON.stringify({ steps, held }));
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
    let portionStates = 0;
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
                /* The portion unit hides a whole branch of the quantity step, so
                 * open it and audit that too. */
                const opened = await p.evaluate(`const b = ALL('button').find((x) => /^(حصص|Portions)$/.test(T(x).trim()));
                    if (!b) return false; b.click(); return true;`);
                if (opened) {
                    portionStates += 1;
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
    console.log(`audited ${screens} screen states (${portionStates} with the portion unit open), ${keys.length} key-shaped strings`);
    console.log(findings.length ? JSON.stringify(findings, null, 1) : 'no bare keys found');
    if (findings.length) process.exitCode = 1;
}

server.close();
await rm(dist, { recursive: true, force: true }).catch(() => {});
if (failed) {
    console.error(`${failed} shot(s) failed`);
    process.exit(1);
}
