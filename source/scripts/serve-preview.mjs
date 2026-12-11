/* Serves the built site under /load-fitness-preview/, the path the preview is
   published at, so the acceptance specs see the same location the reviewer's
   do (the preview's storage names are chosen from it as well as from the build).
     node scripts/serve-preview.mjs   ->  http://127.0.0.1:8080/load-fitness-preview/
*/
import { cp, mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { startServer } from './serve.mjs';

const sourceDir = path.resolve(import.meta.dirname, '..');
const repoDir = path.resolve(sourceDir, '..');
const site = path.join(sourceDir, '.tmp', 'site');
await rm(site, { recursive: true, force: true });
await mkdir(path.join(site, 'load-fitness-preview'), { recursive: true });
await cp(path.join(repoDir, 'index.html'), path.join(site, 'load-fitness-preview', 'index.html'));
await cp(path.join(repoDir, 'assets'), path.join(site, 'load-fitness-preview', 'assets'), { recursive: true });
await cp(path.join(repoDir, 'index.html'), path.join(site, 'index.html'));
const { url } = await startServer({ root: site, port: Number(process.env.PORT || 8080) });
console.log(`serving ${site} at ${url}load-fitness-preview/`);
