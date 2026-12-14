import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stageSite, verifySite } from '../scripts/serve-preview.mjs';

/* The local preview is the published site, staged. The app reads the nutrition
 * catalog from `data/nutrition/` next to the page it loaded, and the stage used to
 * copy the page, the worker and the assets and leave the catalog behind: the page
 * looked healthy and every food search answered 404. A fixture repo, so the test
 * says what the stage does rather than what today's build happens to contain. */

async function fixture() {
    const root = await mkdtemp(path.join(os.tmpdir(), 'load-stage-'));
    await mkdir(path.join(root, 'assets'), { recursive: true });
    await mkdir(path.join(root, 'icons'), { recursive: true });
    await mkdir(path.join(root, 'data', 'nutrition', '2026.12.8', 'foods'), { recursive: true });
    await writeFile(path.join(root, 'index.html'), '<html><script src="assets/app.abc123def456.js"></script></html>');
    await writeFile(path.join(root, 'sw.js'), '/* worker */\n');
    await writeFile(path.join(root, 'assets', 'app.abc123def456.js'), '/* app */\n');
    await writeFile(path.join(root, 'site.webmanifest'), '{"name":"ONE MORE","icons":[{"src":"./icons/icon-192.png"}]}');
    await writeFile(path.join(root, 'icons', 'icon-192.png'), 'fixture icon');
    await writeFile(path.join(root, 'data', 'nutrition', 'manifest.json'), '{"releaseId":"2026.12.8"}');
    await writeFile(path.join(root, 'data', 'nutrition', '2026.12.8', 'foods', '00.json'), '{"releaseId":"2026.12.8","foods":{}}');
    return { root, site: path.join(root, '.tmp', 'site') };
}

test('the staged preview carries the nutrition catalog the app reads', async () => {
    const { root, site } = await fixture();
    await stageSite(site, { from: root });

    /* The page under the preview path reads data/nutrition/ relative to itself. */
    const manifest = path.join(site, 'load-fitness-preview', 'data', 'nutrition', 'manifest.json');
    assert.ok(existsSync(manifest), 'the catalog manifest is staged next to the preview page');
    assert.equal(JSON.parse(await readFile(manifest, 'utf8')).releaseId, '2026.12.8');
    assert.ok(
        existsSync(path.join(site, 'load-fitness-preview', 'data', 'nutrition', '2026.12.8', 'foods', '00.json')),
        'the release folder is staged, not only the manifest',
    );

    /* And the root copy answers the same file, because both paths serve one site. */
    assert.ok(existsSync(path.join(site, 'data', 'nutrition', 'manifest.json')), 'the root copy carries it too');
    assert.ok(existsSync(path.join(site, 'index.html')));
    assert.ok(existsSync(path.join(site, 'load-fitness-preview', 'sw.js')));
    assert.ok(existsSync(path.join(site, 'load-fitness-preview', 'assets', 'app.abc123def456.js')));
});

test('both preview URLs resolve the install manifest, icon, worker, and bundle', async () => {
    const { root, site } = await fixture();
    await stageSite(site, { from: root });

    for (const served of [site, path.join(site, 'load-fitness-preview')]) {
        const manifest = JSON.parse(await readFile(path.join(served, 'site.webmanifest'), 'utf8'));
        assert.equal(manifest.name, 'ONE MORE');
        assert.equal(await readFile(path.join(served, manifest.icons[0].src), 'utf8'), 'fixture icon');
        assert.ok(existsSync(path.join(served, 'sw.js')));
        assert.ok(existsSync(path.join(served, 'assets', 'app.abc123def456.js')));
    }
});

/* The publish step is where a preview went out incomplete once: the page, the
 * worker, the assets and the catalog were copied by hand and `icons/` and
 * `site.webmanifest` were not, so the hosted page answered 404 for its own
 * manifest, favicon and launcher icons. verifySite is the publish gate. */
test('a staged site that cannot answer its own page is refused, with the files named', async () => {
    const { root, site } = await fixture();
    await writeFile(path.join(root, 'index.html'), '<html><link rel="manifest" href="./site.webmanifest"><link rel="icon" href="./icons/icon-32.png"><script src="assets/app.abc123def456.js"></script></html>');
    await stageSite(site, { from: root });

    const published = path.join(site, 'load-fitness-preview');
    await assert.rejects(() => verifySite(published), /cannot answer 1 file\(s\) it references: icons\/icon-32\.png/);
});

test('a complete staged site passes the gate, and the page and manifest files are what it read', async () => {
    const { root, site } = await fixture();
    await writeFile(path.join(root, 'index.html'), '<html><link rel="manifest" href="./site.webmanifest"><link rel="icon" href="./icons/icon-192.png"><script src="assets/app.abc123def456.js"></script></html>');
    await stageSite(site, { from: root });

    const referenced = await verifySite(path.join(site, 'load-fitness-preview'));
    assert.deepEqual(referenced, ['assets/app.abc123def456.js', 'icons/icon-192.png', 'site.webmanifest']);
});
