/* The app's storage scope is chosen by the build, and the build is the only
 * thing that chooses it.
 *
 * The defect these hold shut: the preview flavour used to be applied by
 * rewriting src/lib/features.ts in the working tree (scripts/flavor-preview.mjs).
 * The suffix then lived in the tracked source, and the production build bundled
 * whatever was there, so a release could open load-db-preview next to the data
 * every existing user already has: the app would look wiped, and an in-progress
 * session would be gone.
 *
 * Three properties, each one a way back to that defect:
 *   1. the committed source declares the empty suffix (production's names);
 *   2. the preview suffix comes from a build step, not from a script that edits
 *      the tree, and that script is gone;
 *   3. the artifact guard reads a bundle for the suffix, and passes a clean one.
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { previewSuffixFindings, PREVIEW_SUFFIX } from '../scripts/production-suffix-guard.mjs';

/* The suite bundles every test into .tmp/tests before running it, so the file's
   own location says nothing about where the source tree is. */
function findSourceDir(): string {
    let dir = import.meta.dirname;
    for (let i = 0; i < 6; i += 1) {
        if (existsSync(path.join(dir, 'src/lib/features.ts')) && existsSync(path.join(dir, 'package.json'))) return dir;
        dir = path.resolve(dir, '..');
    }
    throw new Error('the source tree (src/lib/features.ts) is not above this test file');
}

const sourceDir = findSourceDir();
const read = (...parts: string[]) => readFileSync(path.join(sourceDir, ...parts), 'utf8');

describe('the committed tree carries production storage names', () => {
    it('declares DB_SUFFIX as the empty string', () => {
        const declared = read('src/lib/features.ts').match(/export const DB_SUFFIX = '([^']*)';/);
        assert.ok(declared, 'features.ts has no DB_SUFFIX declaration');
        assert.equal(declared[1], '', `features.ts declares DB_SUFFIX = '${declared[1]}'; production must be empty`);
    });
});

describe('the preview suffix is a build step, not an edit to the tree', () => {
    it('is produced by `npm run build:preview`, which passes the flag to the build', () => {
        const scripts = JSON.parse(read('package.json')).scripts;
        assert.equal(scripts['build'], 'node scripts/build.mjs', 'the production build is the plain one');
        assert.match(scripts['build:preview'] ?? '', /scripts\/build\.mjs --preview/, 'there is no preview build step');
    });

    it('has no script that writes the suffix into the source', () => {
        assert.equal(existsSync(path.join(sourceDir, 'scripts/flavor-preview.mjs')), false,
            'scripts/flavor-preview.mjs rewrote src/lib/features.ts; the flavour belongs to build.mjs');
        const build = read('scripts/build.mjs');
        assert.match(build, /--preview/, 'build.mjs does not know the preview flavour');
        assert.equal(
            /writeFile\([^)]*features\.ts/.test(build), false,
            'build.mjs writes features.ts; the suffix must be applied as the module is bundled, never on disk',
        );
    });
});

describe('the artifact guard', () => {
    it('passes a production bundle, which names load-db and carries no suffix', () => {
        const production = 'var ho="";var s1="load",Ps=2,bf=null;function gh(){return"load-db"+ho}';
        assert.deepEqual(previewSuffixFindings(production), []);
    });

    it('fails a bundle that carries the quoted suffix', () => {
        const findings = previewSuffixFindings(`var ho="${PREVIEW_SUFFIX}";function gh(){return"load-db"+ho}`);
        assert.equal(findings.length, 1);
        assert.equal(findings[0].marker, `"${PREVIEW_SUFFIX}"`);
    });

    it('fails a bundle that spells a suffixed database name out', () => {
        assert.equal(previewSuffixFindings('"load-db' + PREVIEW_SUFFIX + '"').length, 1);
        assert.equal(previewSuffixFindings('"load-nutrition' + PREVIEW_SUFFIX + '-abc"').length, 1);
    });

    it('does not cry wolf on the app\'s own preview classes and labels', () => {
        /* The app has .ld-nt-preview classes and a "Week preview" label. A guard
           that failed on the word would be turned off within a week. */
        assert.deepEqual(previewSuffixFindings('"ld-nt-preview" + "planWeek:Week preview"'), []);
    });
});
