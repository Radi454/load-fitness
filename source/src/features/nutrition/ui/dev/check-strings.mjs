/* Static check that every string the nutrition UI asks for exists.
 *
 *   node src/features/nutrition/ui/dev/check-strings.mjs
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
for (const m of body.matchAll(/^\s{4}([A-Za-z][A-Za-z0-9_]*):\s*\[(.*)\],\s*$/gm)) {
    defined.add(m[1]);
    const parts = [...m[2].matchAll(/'((?:[^'\\]|\\.)*)'/g)].map((x) => x[1]);
    if (parts.length !== 2 || !parts[0].trim() || !parts[1].trim()) {
        console.error(`i18n: row ${m[1]} needs an English and an Arabic string`);
        process.exitCode = 1;
    }
}

const used = new Map();
for (const file of await readdir(dir)) {
    if (!/\.(ts|tsx)$/.test(file) || file === 'i18n.ts') continue;
    const src = await readFile(path.join(dir, file), 'utf8');
    for (const m of src.matchAll(/nt(?:Fill)?\(\s*lang\s*,\s*'([^']+)'/g)) {
        if (!used.has(m[1])) used.set(m[1], new Set());
        used.get(m[1]).add(file);
    }
}

const missing = [...used.keys()].filter((k) => !defined.has(k));
for (const key of missing) {
    console.error(`missing key: ${key} (used in ${[...used.get(key)].join(', ')})`);
    process.exitCode = 1;
}
const unused = [...defined].filter((k) => !used.has(k));
console.log(`${defined.size} keys defined, ${used.size} used, ${missing.length} missing`);
if (unused.length) console.log(`not used yet: ${unused.join(', ')}`);
