/* Static check that every string the gym-mode screen asks for exists.
 *
 *   node src/features/workout/ui/dev/check-strings.mjs
 *
 * A missing key is rendered as the key itself (`nt` falls back to it), so a
 * typo ships as "setTarget" on a button. This fails on any literal key used in
 * the UI that is not defined in i18n.ts, in both directions. DEV ONLY. */
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';

const here = path.dirname(new URL(import.meta.url).pathname);
const dir = path.resolve(here, '..');
const i18n = await readFile(path.join(dir, 'i18n.ts'), 'utf8');

const table = i18n.slice(i18n.indexOf('const T: Record<string, Row> = {'));
const body = table.slice(0, table.indexOf('\n};'));
const defined = new Set();
const latinOnly = [];
const same = [];
for (const m of body.matchAll(/^\s{4}([A-Za-z][A-Za-z0-9_]*):\s*\[(.*)\],\s*$/gm)) {
    defined.add(m[1]);
    const parts = [...m[2].matchAll(/'((?:[^'\\]|\\.)*)'/g)].map((x) => x[1]);
    if (parts.length !== 2 || !parts[0].trim() || !parts[1].trim()) {
        console.error(`i18n: row ${m[1]} needs an English and an Arabic string`);
        process.exitCode = 1;
        continue;
    }
    /* A key can exist and still render the wrong language: a swapped row, or an
     * Arabic slot left in English. Arabic letters are the tell. */
    const arLetters = (t) => (t.match(/[\u0600-\u06FF]/g) || []).length;
    const latLetters = (t) => (t.match(/[A-Za-z]/g) || []).length;
    const ar = arLetters(parts[1]) > latLetters(parts[1]);
    const en = arLetters(parts[0]) > latLetters(parts[0]);
    if (ar && en) {
        console.error(`i18n: row ${m[1]} has Arabic in the English slot`);
        process.exitCode = 1;
    } else if (!ar && en) {
        console.error(`i18n: row ${m[1]} has the two languages swapped`);
        process.exitCode = 1;
    } else if (!ar) {
        latinOnly.push(m[1]);
    }
    if (parts[0] === parts[1]) same.push(m[1]);
}

const used = new Map();
for (const file of await readdir(dir)) {
    if (!/\.(ts|tsx)$/.test(file) || file === 'i18n.ts') continue;
    const src = await readFile(path.join(dir, file), 'utf8');
    /* Two shapes: gt(lang, 'key') at the call site, and the screen's own
       t('key') helper. Both are literal keys and both must exist. */
    for (const m of src.matchAll(/gt(?:Fill)?\(\s*lang\s*,\s*'([^']+)'|\bt\(\s*'([^']+)'/g)) {
        const key = m[1] || m[2];
        if (!used.has(key)) used.set(key, new Set());
        used.get(key).add(file);
    }
}

const missing = [...used.keys()].filter((k) => !defined.has(k));
for (const key of missing) {
    console.error(`missing key: ${key} (used in ${[...used.get(key)].join(', ')})`);
    process.exitCode = 1;
}
const unused = [...defined].filter((k) => !used.has(k));
console.log(`${defined.size} keys defined, ${used.size} used, ${missing.length} missing`);
if (latinOnly.length) console.log(`no Arabic in the Arabic slot (units and symbols): ${latinOnly.join(', ')}`);
if (same.length) console.log(`identical in both languages: ${same.join(', ')}`);
if (unused.length) console.log(`not used yet: ${unused.join(', ')}`);
