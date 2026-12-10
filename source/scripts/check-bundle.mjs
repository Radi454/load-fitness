/* CI gate: the built assets must not carry development-only code.
 *
 * The P0 finding was a test hook in the shipped bundle that wiped the log from a
 * URL parameter. build.mjs refuses to emit such a bundle; this checks the
 * artifacts that are actually in the repo, which is what Pages serves.
 *     npm run check:bundle
 */
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

const repoDir = path.resolve(import.meta.dirname, '..', '..');
const assetsDir = path.join(repoDir, 'assets');

const MARKERS = [
    ['load-devtools', 'the dev-only module'],
    ['__load', 'the window.__load test hooks'],
    ['get("dev")', 'a ?dev= read'],
    ["get('dev')", 'a ?dev= read'],
    ['get("fresh")', 'a ?fresh= wipe'],
    ['get("seed")', 'a ?seed= injection'],
    ['get("onboarded")', 'an ?onboarded= read'],
    ['get("lang")', 'a ?lang= read'],
    ['get("theme")', 'a ?theme= read'],
    ['fake-sync-port', 'the fake sync port'],
];

const files = (await readdir(assetsDir)).filter((f) => f.endsWith('.js'));
if (!files.length) {
    console.error('check-bundle: no built JavaScript in assets/ - run npm run build first');
    process.exit(1);
}

let bad = 0;
for (const file of files) {
    const js = await readFile(path.join(assetsDir, file), 'utf8');
    for (const [marker, what] of MARKERS) {
        if (js.includes(marker)) {
            console.error(`check-bundle: assets/${file} contains ${JSON.stringify(marker)} (${what})`);
            bad += 1;
        }
    }
    console.log(`check-bundle: assets/${file} clean (${(js.length / 1024 / 1024).toFixed(1)} MB)`);
}
process.exit(bad ? 1 : 0);
