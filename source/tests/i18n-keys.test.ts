/* Every translation key that a screen can reach must resolve in both languages.

   This exists because a merge once dropped the keys a new screen used, and the
   app rendered "greetMorning" and "daysOfWeek" to the user instead of failing
   anything. A count of keys would not have caught it: the count was right, the
   key the screen asked for was simply absent. So the assertion is per key that
   the source actually uses, in both locales.

   The scan reads literal keys only, `t('key')` and `tr(lang, 'key')`. A key
   built at runtime from a variable cannot be checked here and has to be added
   to the explicit list below when one is introduced. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { T, tr } from '../src/i18n';

/* The suite runs from the compiled copy in .tmp/tests, so the source tree is
   found by walking up to the directory that holds src/i18n.ts rather than by
   assuming a fixed depth. */
/* Gym-mode components resolve their strings from features/workout/ui/i18n.ts, not
   from the app dictionary, so a key they use is not expected here. Scanning them
   against src/i18n.ts reports 20 keys that are in fact present, in the module the
   screen actually imports. */
function isOwnDictionary(file: string): boolean {
    return file.includes(path.join('features', 'workout', 'ui'));
}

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

function sourceFiles(dir: string, out: string[] = []): string[] {
    for (const entry of readdirSync(dir)) {
        const full = path.join(dir, entry);
        if (statSync(full).isDirectory()) sourceFiles(full, out);
        else if (/\.tsx?$/.test(entry)) out.push(full);
    }
    return out;
}

/** Keys the source asks for, with the file that asks, so a failure names it. */
function usedKeys(): Map<string, string> {
    const used = new Map<string, string>();
    for (const file of sourceFiles(srcRoot)) {
        if (isOwnDictionary(file)) continue;
        const text = readFileSync(file, 'utf8');
        for (const m of text.matchAll(/\bt\(\s*'([A-Za-z0-9_]+)'\s*\)/g)) used.set(m[1], file);
        for (const m of text.matchAll(/\btr\(\s*[^,()]+,\s*'([A-Za-z0-9_]+)'\s*\)/g)) used.set(m[1], file);
    }
    return used;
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
    const used = usedKeys();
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
