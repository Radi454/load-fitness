/* Checks the built catalog against the contracts, without trusting the build.
 *
 *   node scripts/nutrition/verify.mjs            checks data/nutrition
 *   node scripts/nutrition/verify.mjs --dir=...  checks another output folder
 *
 * The checks themselves live in lib/checks.mjs, so `npm test` runs the same ones
 * through tests/nutrition-catalog.test.ts. This file only loads the app's
 * TypeScript and prints the result. */

import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadBridge } from './lib/bridge.mjs';
import { runChecks } from './lib/checks.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const sourceDir = path.resolve(here, '../..');
const repoDir = path.resolve(sourceDir, '..');
const dirOption = process.argv.find((a) => a.startsWith('--dir='));
const outRoot = path.resolve(dirOption ? dirOption.slice(6) : path.join(repoDir, 'data/nutrition'));

const bridge = await loadBridge();
const failures = await runChecks({ outRoot, bridge });

const manifest = JSON.parse(await (await import('node:fs/promises')).readFile(path.join(outRoot, 'manifest.json'), 'utf8').catch(() => '{}'));
if (manifest.releaseId) {
    console.log(`verified release ${manifest.releaseId}: ${manifest.counts?.foods} foods, ${manifest.files?.length} files`);
    console.log(`sources: ${(manifest.sources ?? []).map((s) => `${s.provider} ${s.datasetVersion} (${s.license}, ${s.sha256.slice(0, 12)}...)`).join(', ')}`);
    console.log(`coverage: top-5 ${((manifest.coverage?.top5HitRate ?? 0) * 100).toFixed(1)}% of ${manifest.coverage?.sampleSize}`);
}
if (failures.length) {
    console.error(`\n${failures.length} failure(s):`);
    for (const failure of failures) console.error(`  - ${failure}`);
    process.exit(1);
}
console.log('all checks passed');
