/* Serves the built site under /load-fitness-preview/, the path the preview is
   published at, so the acceptance specs see the same location the reviewer's
   do (the preview's storage names are chosen from it as well as from the build).
     node scripts/serve-preview.mjs   ->  http://127.0.0.1:8080/load-fitness-preview/

   Keep the page and its relative dependencies at both URLs so the service worker,
   nutrition catalog, and install identity behave as they do on the published site. */
import { cp, mkdir, readFile, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from './serve.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const sourceDir = path.resolve(here, '..');
const repoDir = path.resolve(sourceDir, '..');

/** What the app asks for, relative to the page: the catalog the manifest names. */
const CATALOG = path.join('data', 'nutrition');

/**
 * Stages the built site into `site`, under the preview path and at the root.
 * Exported so a test can stage a fixture and look at the tree, instead of
 * starting a server to find out what was copied.
 */
export const SITE_ENTRIES = ['index.html', 'sw.js', 'site.webmanifest', 'icons', 'assets', CATALOG];

export async function stageSite(site, { from = repoDir } = {}) {
    await rm(site, { recursive: true, force: true });
    const entries = SITE_ENTRIES;
    for (const destination of [site, path.join(site, 'load-fitness-preview')]) {
        await mkdir(destination, { recursive: true });
        for (const entry of entries) {
            await cp(path.join(from, entry), path.join(destination, entry), { recursive: true });
        }
    }
}

if (process.argv[1] && process.argv[1].endsWith('serve-preview.mjs')) {
    const site = path.join(sourceDir, '.tmp', 'site');
    await stageSite(site);
    const { url } = await startServer({ root: site, port: Number(process.env.PORT || 8080) });
    console.log(`serving ${site} at ${url}load-fitness-preview/`);
}

/* Every file the page asks for, resolved against the page itself.
 *
 * The published preview once went up with the page, the worker, the assets and the
 * catalog and without `icons/` or `site.webmanifest`: the hosted page referenced
 * both, the browser asked for them, and the host answered 404 for the manifest,
 * the favicon and every launcher icon. Nothing in the build or the acceptance run
 * noticed, because neither one fetches the staged tree's own references. This is
 * that check: the page's own href/src, and the icons the manifest names.
 */
export function referencedPaths(pageHtml, manifestJson) {
    const paths = new Set();
    const add = (raw) => {
        if (!raw) return;
        const value = String(raw).trim();
        if (!value || value.startsWith('data:') || value.startsWith('http') || value.startsWith('#') || value.startsWith('mailto:')) return;
        paths.add(path.posix.normalize(value.replace(/^\.\//, '')));
    };
    for (const match of pageHtml.matchAll(/(?:href|src)="([^"]+)"/g)) add(match[1]);
    try {
        const manifest = JSON.parse(manifestJson);
        for (const icon of manifest.icons ?? []) add(icon.src);
        for (const shortcut of manifest.shortcuts ?? []) for (const icon of shortcut.icons ?? []) add(icon.src);
    } catch {
        /* A manifest that does not parse is reported by the caller: it is still a
           file the page has to answer, and the page's own references still count. */
    }
    return [...paths].sort();
}

/** Throws, naming every file, when the tree cannot answer what it promises. */
export async function verifySite(dir) {
    const page = await readFile(path.join(dir, 'index.html'), 'utf8');
    let manifestText;
    try {
        manifestText = await readFile(path.join(dir, 'site.webmanifest'), 'utf8');
    } catch {
        throw new Error(`the staged site has no site.webmanifest: ${path.join(dir, 'site.webmanifest')}`);
    }
    const referenced = referencedPaths(page, manifestText);
    const missing = [];
    for (const relative of referenced) {
        if (!existsSync(path.join(dir, relative))) missing.push(relative);
    }
    for (const required of ['sw.js', path.join('data', 'nutrition', 'manifest.json')]) {
        if (!existsSync(path.join(dir, required))) missing.push(required);
    }
    if (missing.length) {
        throw new Error(`the staged site cannot answer ${missing.length} file(s) it references: ${missing.join(', ')}`);
    }
    return referenced;
}
