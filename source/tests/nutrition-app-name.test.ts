import test from 'node:test';
import assert from 'node:assert/strict';
import { tr } from '../src/i18n';
import { nt } from '../src/features/nutrition/ui/i18n';

/* The four nutrition hints that name the app spelled the old name out by hand,
 * once per language, so they drifted from the rest of the app. They now carry
 * `{app}`, which `nt` fills from the app dictionary in the same language. */
const KEYS = ['portionNoAmountHint', 'recipeHint', 'energyOnlyHint', 'storageUnavailableHint'] as const;

test('the nutrition hints take the app name from the dictionary, in both languages', () => {
    for (const lang of ['ar', 'en'] as const) {
        const name = tr(lang, 'appName');
        assert.notEqual(name, 'LOAD', 'the dictionary does not carry the old name');
        for (const key of KEYS) {
            const text = nt(lang, key);
            assert.ok(text.includes(name), `${key} in ${lang} carries the app name`);
            assert.doesNotMatch(text, /\bLOAD\b/, `${key} in ${lang} does not say the old name`);
            assert.ok(!text.includes('{app}'), `${key} in ${lang} leaves no placeholder unfilled`);
        }
    }
});
