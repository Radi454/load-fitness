/* Serves the built site under /load-fitness-preview/, the path the preview is
   published at, so the acceptance specs see the same location the reviewer's
   do (the preview's storage names are chosen from it as well as from the build).
     node scripts/serve-preview.mjs   ->  http://127.0.0.1:8080/load-fitness-preview/

   Keep the page and its relative dependencies at both URLs so the service worker,
   nutrition catalog, and install identity behave as they do on the published site. */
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
    await rm(site, { recursive: true, force: true });
    const entries = ['index.html', 'sw.js', 'site.webmanifest', 'icons', 'assets', CATALOG];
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
