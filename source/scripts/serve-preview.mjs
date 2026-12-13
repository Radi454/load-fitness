/* Serves the built site under /load-fitness-preview/, the path the preview is
   published at, so the acceptance specs see the same location the reviewer's
   do (the preview's storage names are chosen from it as well as from the build).
     node scripts/serve-preview.mjs   ->  http://127.0.0.1:8080/load-fitness-preview/

   The staged tree is the published site, file for file: the page, the worker, the
   hashed assets and the nutrition catalog. The catalog is not optional. The app
   reads it from `data/nutrition/` next to the page it loaded, so a stage without it
   serves a preview where every food search answers 404 while the page looks
   perfectly healthy - which is what a reviewer would have been looking at. */
import { cp, mkdir, rm } from 'node:fs/promises';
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
export async function stageSite(site, { from = repoDir } = {}) {
    const page = path.join(from, 'index.html');
    const worker = path.join(from, 'sw.js');
    const assets = path.join(from, 'assets');
    const catalog = path.join(from, CATALOG);

    await rm(site, { recursive: true, force: true });
    await mkdir(path.join(site, 'load-fitness-preview'), { recursive: true });
    await cp(page, path.join(site, 'load-fitness-preview', 'index.html'));
    /* The worker is part of the build and the app registers it at ./sw.js from the
       preview path. Without this copy the registration 404s, navigator.serviceWorker
       .ready never resolves, and every spec that waits for the worker to be active dies
       in its own setup: that is how the two cold-reopen meal tests failed in CI while
       passing against the published preview, where the file is served. */
    await cp(worker, path.join(site, 'load-fitness-preview', 'sw.js'));
    await cp(assets, path.join(site, 'load-fitness-preview', 'assets'), { recursive: true });
    /* The catalog, at the path the page under the preview reads it from, and at the
       root for the same reason the page is copied there: the two serve paths must
       answer the same site. */
    await cp(catalog, path.join(site, 'load-fitness-preview', CATALOG), { recursive: true });
    await cp(catalog, path.join(site, CATALOG), { recursive: true });
    await cp(page, path.join(site, 'index.html'));
}

if (process.argv[1] && process.argv[1].endsWith('serve-preview.mjs')) {
    const site = path.join(sourceDir, '.tmp', 'site');
    await stageSite(site);
    const { url } = await startServer({ root: site, port: Number(process.env.PORT || 8080) });
    console.log(`serving ${site} at ${url}load-fitness-preview/`);
}
