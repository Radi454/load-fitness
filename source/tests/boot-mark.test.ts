import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { APP_NAME, tr } from '../src/i18n';

/* The boot screen is the first thing a person sees, and it was the last place
 * still printing the old name: `<div className="ld-boot-mark">LOAD</div>`. It is
 * drawn before the settings are read, so it cannot know the language yet; the
 * name it shows is therefore the value `appName` carries in every language.
 *
 * Both halves are checked: the value the mark shows is the i18n value for each
 * language (so a localised name would fail here rather than silently leave the
 * boot screen behind), and the source no longer carries the old literal. */
// The runner compiles this file into .tmp/tests, so paths resolve from the project root.
const appSource = await readFile(path.join(process.cwd(), 'src', 'App.tsx'), 'utf8');

test('the boot mark is the app name from i18n, in every language', () => {
    for (const lang of ['ar', 'en'] as const) {
        assert.equal(tr(lang, 'appName'), APP_NAME, `appName in ${lang} is what the boot mark shows`);
    }
    assert.notEqual(APP_NAME, 'LOAD', 'the boot mark is not the old name');
});

test('the boot screen renders the name, not a literal', () => {
    const boot = appSource.split('\n').find((line) => line.includes('ld-boot-mark'));
    assert.ok(boot, 'the boot screen is still in App.tsx');
    assert.match(boot!, /\{APP_NAME\}/, 'the mark draws APP_NAME');
    assert.doesNotMatch(boot!, />\s*LOAD\s*</, 'and no longer draws the old name');
});
