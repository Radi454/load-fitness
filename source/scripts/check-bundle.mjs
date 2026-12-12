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
    /* The nutrition screenshot harness must never ship: it has its own day
       totals and portion math, which would be a second source of numbers. */
    ['no such saved meal', 'the nutrition fixture ports'],
    ['screen=card', 'the nutrition screenshot harness'],
];

/* The harness's own module graph: nothing outside ui/dev may import it, so it
   cannot be pulled into the app by a stray import either. */
const srcDir = path.join(repoDir, 'source', 'src');
const devDir = path.join(srcDir, 'features', 'nutrition', 'ui', 'dev');

async function* walk(dir) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) yield* walk(full);
        else if (/\.(ts|tsx)$/.test(entry.name)) yield full;
    }
}

const stray = [];
for await (const file of walk(srcDir)) {
    if (file.startsWith(devDir + path.sep)) continue;
    const text = await readFile(file, 'utf8');
    if (/from\s+['"][^'"]*ui\/dev\/|from\s+['"]\.\/dev\//.test(text)) stray.push(path.relative(repoDir, file));
}
if (stray.length) {
    console.error(`check-bundle: the nutrition screenshot harness is imported outside ui/dev by ${stray.join(', ')}`);
    process.exitCode = 1;
}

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

/* The offline worker ships as well, and it must still name the account paths it
 * refuses: a worker that lost that branch would keep account answers on the
 * device, which is the one thing the cache may never do. */
const sw = await readFile(path.join(repoDir, 'sw.js'), 'utf8').catch(() => null);
if (!sw) {
    console.error('check-bundle: sw.js is missing - run npm run build first');
    bad += 1;
} else {
    for (const marker of ['/auth/v1', '/rest/v1', '/rpc']) {
        if (!sw.includes(marker)) {
            console.error(`check-bundle: sw.js no longer refuses ${JSON.stringify(marker)}`);
            bad += 1;
        }
    }
    if (sw.includes('load-devtools') || sw.includes('__load')) {
        console.error('check-bundle: sw.js contains development-only code');
        bad += 1;
    }
    console.log(`check-bundle: sw.js clean (${(sw.length / 1024).toFixed(0)} KB)`);
}
/* The stylesheet is bundled only from what style.css reaches: build.mjs points
 * esbuild at style.css alone. So a feature stylesheet that nothing imports is
 * absent from the artifact while its markup still ships, which is how the gym
 * session screen went out unstyled with 32 green specs looking at it: every one
 * of them found its control by role and accessible name, and none could see
 * that the rules were not in the file.
 *
 * Two checks, because they fail differently. The first is structural: every
 * stylesheet under src/features must be imported by style.css, so a new feature
 * cannot repeat this. The second is on the artifact that was wrong: the built
 * CSS must carry the gym screen's structural classes. */
const styleCss = await readFile(path.join(srcDir, 'style.css'), 'utf8');
const imported = new Set([...styleCss.matchAll(/@import\s+['"]([^'"]+)['"]/g)]
    .map((m) => path.posix.normalize(m[1].replace(/^\.\//, ''))));

async function* walkCss(dir) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) yield* walkCss(full);
        else if (entry.name.endsWith('.css')) yield full;
    }
}

let featureSheets = 0;
for await (const file of walkCss(path.join(srcDir, 'features'))) {
    const rel = path.relative(srcDir, file).split(path.sep).join('/');
    featureSheets += 1;
    if (!imported.has(rel)) {
        console.error(`check-bundle: ${rel} is not imported by style.css, so none of it reaches the bundle`);
        bad += 1;
    }
}
console.log(`check-bundle: ${featureSheets} feature stylesheet(s) reachable from style.css`);

const cssFiles = (await readdir(assetsDir)).filter((f) => f.endsWith('.css'));
if (!cssFiles.length) {
    console.error('check-bundle: no built stylesheet in assets/ - run npm run build first');
    bad += 1;
}
for (const file of cssFiles) {
    const css = await readFile(path.join(assetsDir, file), 'utf8');
    const missing = ['ld-gm-primary', 'ld-gm-bar', 'ld-gm-picks'].filter((cls) => !css.includes(`.${cls}`));
    if (missing.length) {
        console.error(`check-bundle: assets/${file} has no rule for ${missing.join(', ')} - a feature stylesheet is not reaching the bundle`);
        bad += 1;
    } else {
        console.log(`check-bundle: assets/${file} carries the gym screen's rules`);
    }
}
process.exit(bad ? 1 : 0);
