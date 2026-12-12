/* The worker has to change when the app changes.
 *
 * A browser installs a new service worker only when sw.js itself differs from
 * the one it holds. Before this test existed, sw.js was the same bytes for every
 * release, so a deploy that shipped new code left the old worker in place: it
 * kept serving the shell it had precached, and the phone stayed on the build
 * before the deploy. These tests hold the build to baking an identity into the
 * worker, over exactly what the worker promises to cache.
 *
 * Red before the commit that added the fingerprint: sw.js carried no `BUILD`
 * constant at all, so the first two tests failed on it. The third and fourth are
 * property guards, not red-before evidence: they hold the identity to its inputs
 * and the precache list to the page, and they pass on the code before this
 * change as well as after it.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseShellAssets } from '../src/lib/sw/policy';

/* The built site, found by walking up from wherever this file runs: the suite
   bundles every test into .tmp/tests before running it, so the file's own
   location says nothing about where the build is. */
function findRepoDir(): string {
    let dir = import.meta.dirname;
    for (let i = 0; i < 6; i += 1) {
        if (existsSync(path.join(dir, 'index.html')) && existsSync(path.join(dir, 'sw.js'))) return dir;
        dir = path.resolve(dir, '..');
    }
    throw new Error('the built site (index.html + sw.js) is not above this test file');
}

const repoDir = findRepoDir();
const read = (name: string) => readFileSync(path.join(repoDir, name), 'utf8');
const hash = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 12);

const html = read('index.html');
const worker = read('sw.js');

const manifestPath = path.join(repoDir, 'data/nutrition/manifest.json');
const catalogIdentity = existsSync(manifestPath) ? hash(readFileSync(manifestPath, 'utf8')) : 'no-catalog';
const expected = hash(`${html}\n${catalogIdentity}`);

describe('the service worker names the build it belongs to', () => {
    it('carries a build identity, not the placeholder the source has', () => {
        assert.equal(worker.includes('__BUILD_FINGERPRINT__'), false, 'the shipped worker still carries the placeholder');
        const found = worker.match(/(?:const|var) BUILD = ["']([0-9a-f]{12})["']/);
        assert.ok(found, 'sw.js has no baked build identity');
    });

    it('takes that identity from the page it precaches and the catalog release it reads', () => {
        assert.match(expected, /^[0-9a-f]{12}$/);
        assert.match(worker, new RegExp(`(?:const|var) BUILD = ["']${expected}["']`));
    });

    it('changes when the shell changes, so a new build is a new worker', () => {
        /* The two hashed names in index.html are the shell: a release that ships
           different code changes them, and the worker's bytes have to change
           with them or the browser never installs it. */
        const otherShell = html.replace(/app\.[0-9a-f]{12}\.js/, 'app.0123456789ab.js');
        assert.notEqual(otherShell, html);
        assert.notEqual(hash(`${otherShell}\n${catalogIdentity}`), expected);
        /* And the catalog is part of the identity too: the worker precaches it. */
        assert.notEqual(hash(`${html}\n${hash('{"release":"other"}')}`), expected);
    });

    it('precaches every file the page it precaches names', () => {
        const assets = parseShellAssets(html);
        assert.ok(assets.js, 'index.html names no js build');
        assert.ok(assets.css, 'index.html names no css build');
        for (const file of [assets.js, assets.css]) {
            assert.ok(existsSync(path.join(repoDir, file as string)), `${file} is missing from the build`);
        }
    });
});
