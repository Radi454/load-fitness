import test from 'node:test';
import assert from 'node:assert/strict';
import { APP_NAME, T, tr } from '../src/i18n';
import { NUTRITION_KEYS, nt } from '../src/features/nutrition/ui/i18n';
import { GYM_KEYS, gt } from '../src/features/workout/ui/i18n';
import { focusCopy } from '../src/features/workout/focus/copy';
import { intervalCopy } from '../src/features/workout/interval/copy';
import { parseNutritionBackup } from '../src/features/nutrition/storage/backup';

/* The app is ONE MORE. A screen that spells the old name out by hand is the one
 * defect a dictionary cannot catch, so this reads every string a screen can show,
 * in both languages, and refuses the old name anywhere in it. */
const OLD = /\bLOAD\b/;
const LANGS = ['ar', 'en'] as const;

test('no string a screen can show carries the old name, in either language', () => {
    for (const lang of LANGS) {
        for (const key of Object.keys(T)) {
            assert.doesNotMatch(tr(lang, key), OLD, `app string ${key} in ${lang}`);
        }
        for (const key of NUTRITION_KEYS) {
            assert.doesNotMatch(nt(lang, key), OLD, `nutrition string ${key} in ${lang}`);
        }
        for (const key of GYM_KEYS) {
            assert.doesNotMatch(gt(lang, key), OLD, `gym string ${key} in ${lang}`);
        }
        for (const [key, text] of Object.entries(focusCopy(lang))) {
            assert.doesNotMatch(text, OLD, `focus string ${key} in ${lang}`);
        }
        for (const [key, text] of Object.entries(intervalCopy(lang))) {
            assert.doesNotMatch(text, OLD, `interval string ${key} in ${lang}`);
        }
    }
});

test('the name the dictionary carries is the brand, in both languages', () => {
    assert.equal(APP_NAME, 'ONE MORE');
    assert.equal(tr('ar', 'appName'), APP_NAME);
    assert.equal(tr('en', 'appName'), APP_NAME);
});

test('a refused import names the app the person is holding, and the old file marker still imports', () => {
    const refused = parseNutritionBackup(JSON.stringify({ app: 'someone-else', version: 2 }));
    assert.equal(refused.ok, false);
    if (refused.ok) return;
    assert.equal(refused.code, 'app');
    assert.doesNotMatch(refused.detail, OLD);
    assert.ok(refused.detail.includes(APP_NAME), `the detail names the app: ${refused.detail}`);

    /* `app: "load"` is the file's own marker, not a name on a screen. A backup
       written before the rename must still import, so the marker stays. */
    const past = parseNutritionBackup(JSON.stringify({ app: 'load', version: 2, data: {} }));
    assert.notEqual(past.ok === false ? past.code : 'ok', 'app');
});
