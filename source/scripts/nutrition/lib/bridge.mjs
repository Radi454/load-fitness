/* Bundles lib/bridge.ts (the app's own TypeScript) and hands it to Node. */

import { build } from 'esbuild';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const here = path.dirname(new URL(import.meta.url).pathname);
const sourceDir = path.resolve(here, '../../..');

let cached = null;

export async function loadBridge() {
    if (cached) return cached;
    const outfile = path.join(sourceDir, '.tmp/nutrition/bridge.mjs');
    await build({
        entryPoints: [path.join(here, 'bridge.ts')],
        outfile,
        bundle: true,
        platform: 'node',
        format: 'esm',
        target: ['node22'],
        logLevel: 'error',
    });
    cached = await import(pathToFileURL(outfile).href);
    return cached;
}
