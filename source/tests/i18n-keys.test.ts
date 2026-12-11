/* Every translation key that a screen can reach must resolve in both languages.

   This exists because a merge once dropped the keys a new screen used, and the
   app rendered "greetMorning" and "daysOfWeek" to the user instead of failing
   anything. A count of keys would not have caught it: the count was right, the
   key the screen asked for was simply absent. So the assertion is per key that
   the source actually uses, in both locales.

   A module can carry its own dictionary: the gym screens resolve their strings
   from features/workout/ui/i18n.ts rather than the root table. Reading only the
   root reported those keys as missing, and skipping the module would leave a
   dictionary nobody checks. So every i18n.ts under src is a root for the files
   below it, and each one is checked the same way.

   The scan reads literal keys only, `t('key')` and `tr(lang, 'key')`. A key
   built at runtime from a variable cannot be checked here. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { T, tr } from '../src/i18n';

/* The suite runs from the compiled copy in .tmp/tests, so the source tree is
   found by walking up to the directory that holds src/i18n.ts rather than by
   assuming a fixed depth. */
function findSourceRoot(start: string): string {
    let dir = start;
    for (let i = 0; i < 6; i += 1) {
        const candidate = path.join(dir, 'src');
        try {
            if (statSync(path.join(candidate, 'i18n.ts')).isFile()) return candidate;
        } catch { /* keep walking */ }
        dir = path.dirname(dir);
    }
    throw new Error(`could not find src/i18n.ts above ${start}`);
}

const srcRoot = findSourceRoot(import.meta.dirname);
const ROOT_DICT = path.join(srcRoot, 'i18n.ts');

function sourceFiles(dir: string, out: string[] = []): string[] {
    for (const entry of readdirSync(dir)) {
        const full = path.join(dir, entry);
        if (statSync(full).isDirectory()) sourceFiles(full, out);
        else if (/\.tsx?$/.test(entry)) out.push(full);
    }
    return out;
}

/** Every i18n.ts under src other than the root table, mapped from the directory
    whose files it serves to the file itself. */
function moduleDicts(): Map<string, string> {
    const out = new Map<string, string>();
    for (const file of sourceFiles(srcRoot)) {
        if (path.basename(file) !== 'i18n.ts' || file === ROOT_DICT) continue;
        out.set(path.dirname(file), file);
    }
    return out;
}

/* One row of a dictionary: `key: ['en', "ar"],`, on one line or spread over
   several. Both quote styles are in use, because a row whose English carries an
   apostrophe is written with double quotes. */
const ROW = /^[ \t]{0,12}([A-Za-z0-9_]+)[ \t]*:[ \t]*\[\s*(["'])([^]*?)\2\s*,[ \t]*(["'])([^]*?)\4\s*\]/gm;

function rowsOf(text: string): Map<string, [string, string]> {
    const rows = new Map<string, [string, string]>();
    for (const m of text.matchAll(ROW)) rows.set(m[1], [m[3], m[5]]);
    return rows;
}

/** Keys the files under one directory ask for, with the file that asks, so a
    failure names it. */
function keysAskedFor(dir: string, files: string[]): Map<string, string> {
    const used = new Map<string, string>();
    for (const file of files) {
        const text = readFileSync(file, 'utf8');
        for (const m of text.matchAll(/\bt\(\s*'([A-Za-z0-9_]+)'\s*\)/g)) used.set(m[1], file);
        for (const m of text.matchAll(/\btr\(\s*[^,()]+,\s*'([A-Za-z0-9_]+)'\s*\)/g)) used.set(m[1], file);
    }
    return used;
}

/** A file belongs to the nearest module dictionary above it, or to the root. */
function ownerOf(file: string, dicts: Map<string, string>): string | null {
    let best: string | null = null;
    for (const dir of dicts.keys()) {
        if (file.startsWith(dir + path.sep) && (best === null || dir.length > best.length)) best = dir;
    }
    return best;
}

test('the dictionary carries both languages for every row', () => {
    const bad: string[] = [];
    for (const [key, row] of Object.entries(T)) {
        if (!Array.isArray(row) || row.length !== 2) { bad.push(`${key}: not a [en, ar] pair`); continue; }
        if (!row[0] || !row[0].trim()) bad.push(`${key}: no English text`);
        if (!row[1] || !row[1].trim()) bad.push(`${key}: no Arabic text`);
        /* A camelCase key that comes back as its own text is the defect this file
           exists for. A plain word that matches its key ("of", "min") is an
           English word that happens to be spelled like it, not a miss. */
        const identifier = /[A-Z_]/.test(key);
        if (identifier && (row[0] === key || row[1] === key)) bad.push(`${key}: its own name is its text`);
    }
    assert.deepEqual(bad, [], `dictionary rows that cannot be shown:\n${bad.join('\n')}`);
});

test('every key a screen asks for resolves in both languages', () => {
    const dicts = moduleDicts();
    const files = sourceFiles(srcRoot).filter((f) => ownerOf(f, dicts) === null);
    const used = keysAskedFor(srcRoot, files);
    assert.ok(used.size > 100, `the scan found only ${used.size} keys, which means it stopped reading the source`);
    const missing: string[] = [];
    for (const [key, file] of used) {
        for (const lang of ['ar', 'en'] as const) {
            const text = tr(lang, key);
            /* "of" and "min" are English words spelled like their own keys; a
               camelCase key that comes back unchanged is a row that is gone. */
            const identifier = /[A-Z_]/.test(key);
            if (!text || (identifier && text === key)) {
                missing.push(`${key} (${lang}) — asked for by ${path.relative(srcRoot, file)}`);
            }
        }
    }
    assert.deepEqual(missing, [], `keys that would render as their own name:\n${missing.join('\n')}`);
});

test('every module dictionary resolves the keys its own screens ask for', () => {
    const dicts = moduleDicts();
    const bad: string[] = [];
    for (const [dir, dictFile] of dicts) {
        const rows = rowsOf(readFileSync(dictFile, 'utf8'));
        const rel = path.relative(srcRoot, dictFile);
        if (rows.size === 0) { bad.push(`${rel}: no rows could be read, so this dictionary is not being checked`); continue; }
        for (const [key, [en, ar]] of rows) {
            if (!en.trim() || !ar.trim()) bad.push(`${rel}: ${key} is missing a language`);
            const identifier = /[A-Z_]/.test(key);
            if (identifier && (en === key || ar === key)) bad.push(`${rel}: ${key} is its own name`);
        }
        const files = sourceFiles(dir);
        for (const [key, file] of keysAskedFor(dir, files)) {
            for (const lang of ['ar', 'en'] as const) {
                if (!rows.has(key)) bad.push(`${key} (${lang}) — asked for by ${path.relative(srcRoot, file)}, not in ${rel}`);
            }
        }
    }
    assert.deepEqual(bad, [], `module dictionaries that cannot answer their own screens:\n${bad.join('\n')}`);
});
