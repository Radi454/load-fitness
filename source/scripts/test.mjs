/* Unit tests: every tests/*.test.ts is bundled with esbuild and run by node's
   own test runner. No test framework to install, no globals.
     npm test
*/
import { build } from 'esbuild';
import { readdir, rm, mkdir } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const sourceDir = path.resolve(import.meta.dirname, '..');
const testsDir = path.join(sourceDir, 'tests');
const outDir = path.join(sourceDir, '.tmp/tests');

await rm(outDir, { recursive: true, force: true });
await mkdir(outDir, { recursive: true });

const files = (await readdir(testsDir)).filter((f) => f.endsWith('.test.ts')).sort();
if (!files.length) {
    console.error('no tests found');
    process.exit(1);
}

await build({
    entryPoints: files.map((f) => path.join(testsDir, f)),
    outdir: outDir,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: ['node22'],
    outExtension: { '.js': '.mjs' },
    /* The exercise library imports its two-frame drawings as modules. A unit test
       that touches the library needs them resolved; the bytes are never read, so
       they are stubbed instead of inlined. */
    loader: { '.webp': 'empty', '.ttf': 'empty', '.png': 'empty', '.svg': 'empty' },
    logLevel: 'warning',
});

/* Pass the bundled files explicitly: node --test treats a bare directory as a
   module path on this Node version. */
const bundled = files.map((f) => path.join(outDir, f.replace(/\.ts$/, '.mjs')));
const result = spawnSync(process.execPath, ['--test', ...bundled], { stdio: 'inherit' });
process.exit(result.status ?? 1);
