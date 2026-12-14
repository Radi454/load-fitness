/* CI gate: the built assets must not carry development-only code.
 *
 * The P0 finding was a test hook in the shipped bundle that wiped the log from a
 * URL parameter. build.mjs refuses to emit such a bundle; this checks the
 * artifacts that are actually in the repo, which is what Pages serves.
 *     npm run check:bundle
 */
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { previewSuffixFindings } from './production-suffix-guard.mjs';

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
    let findings = 0;
    for (const [marker, what] of MARKERS) {
        if (js.includes(marker)) {
            console.error(`check-bundle: assets/${file} contains ${JSON.stringify(marker)} (${what})`);
            findings += 1;
        }
    }
    /* The storage scope of the artifact Pages serves. A bundle carrying the
       preview suffix opens load-db-preview next to the data real users have, so
       the app comes up looking wiped; that is a data-loss release, not a style
       problem, and it is caught here as well as in the build that emits it. */
    for (const finding of previewSuffixFindings(js)) {
        console.error(`check-bundle: assets/${file} carries ${JSON.stringify(finding.marker)} (${finding.what})`);
        findings += 1;
    }
    bad += findings;
    if (!findings) console.log(`check-bundle: assets/${file} clean (${(js.length / 1024 / 1024).toFixed(1)} MB)`);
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
/* ---------------------------------------------------------------------------
   Every stylesheet in the source tree has to reach the artefact.

   The gym screen shipped unstyled in a release candidate: gym.css was in the
   tree with its rules, nothing imported it, and the build only bundles CSS that
   is reachable from style.css. Every DOM test passed, because they look for
   roles and names, so the one thing that was wrong was the one thing no test
   read. This reads the CSS that is actually in assets/.

   No list of files or of class names is kept here on purpose: the markers are
   derived from each stylesheet, so a stylesheet added tomorrow is covered the
   day it lands, and the failure names the file that stopped reaching the build.
   --------------------------------------------------------------------------- */
const stylesRoot = path.join(repoDir, 'source', 'src');
const styleEntry = path.join(stylesRoot, 'style.css');

async function cssFiles(dir, out = []) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) await cssFiles(full, out);
        else if (entry.name.endsWith('.css')) out.push(path.resolve(full));
    }
    return out;
}

/** Every stylesheet reachable from the entry by following @import. */
async function reachable(from, seen = new Set()) {
    seen.add(path.resolve(from));
    const text = await readFile(from, 'utf8').catch(() => '');
    for (const m of text.matchAll(/@import\s+(?:url\()?['"]([^'"]+)['"]/g)) {
        const next = path.resolve(path.dirname(from), m[1]);
        if (!seen.has(next)) await reachable(next, seen);
    }
    return seen;
}

/* Comments are stripped first: a sentence that says "style.css" is not a class,
   and a gate that cries wolf is a gate that gets ignored.

   Custom properties count as well as classes. theme.css defines no class at all:
   it is the token layer, every rule in the app reads it, and a gate that only
   counted classes skipped it as empty while reporting that every stylesheet had
   reached the build. A token that stops reaching the artefact is the whole app
   losing its palette, and nothing else would say so. */
const names = (text) => new Set([
    ...[...text.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/\.([a-zA-Z][\w-]*)/g)].map((m) => `.${m[1]}`),
    ...[...text.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/(--[a-zA-Z][\w-]*)\s*:/g)].map((m) => m[1]),
]);

const allCss = await cssFiles(stylesRoot);
const reached = await reachable(styleEntry);
const orphaned = allCss.filter((f) => !reached.has(f));
for (const file of orphaned) {
    console.error(`check-bundle: ${path.relative(repoDir, file)} is in the tree but nothing imports it, so the build never emits it`);
    bad += 1;
}

/* A name matches only at its own boundary: `--ld-ink-gone` contains `--ld-ink`,
   and a substring test called that present. */
/* A name matches only at its own boundary: `--ld-ink-gone` contains `--ld-ink`,
   and a substring test called that present. */
const holds = (text, name) => {
    let from = 0;
    for (;;) {
        const at = text.indexOf(name, from);
        if (at < 0) return false;
        const next = text[at + name.length] ?? '';
        if (!/[A-Za-z0-9_-]/.test(next)) return true;
        from = at + name.length;
    }
};

const builtCssName = (await readdir(assetsDir)).find((f) => /^app\..*\.css$/.test(f));
if (!builtCssName) {
    console.error('check-bundle: no built CSS in assets/ - run npm run build first');
    bad += 1;
} else {
    const builtCss = await readFile(path.join(assetsDir, builtCssName), 'utf8');
    let checked = 0;
    for (const file of allCss) {
        if (file === path.resolve(styleEntry) || !reached.has(file)) continue;
        const text = await readFile(file, 'utf8');
        const own = names(text);
        if (!own.size) continue;
        const present = [...own].filter((n) => holds(builtCss, n));
        const rel = path.relative(repoDir, file);
        if (!present.length) {
            console.error(`check-bundle: ${rel} defines ${own.size} names and none of them are in assets/${builtCssName}`);
            bad += 1;
        } else if (present.length < own.size) {
            console.error(`check-bundle: ${rel} defines ${own.size} names and ${own.size - present.length} of them are missing from assets/${builtCssName}`);
            bad += 1;
        } else {
            checked += 1;
        }
    }

    /* Every custom property the stylesheets read has to be defined in the
       artefact. theme.css defines no class at all, so a token that stops being
       defined is invisible to the check above: the sheet still defines other
       tokens and still reaches the build. This is the check that catches it, and
       it catches a rename too, because the rules that read the old name stay. */
    const defined = new Set([...builtCss.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/(--[a-zA-Z][\w-]*)\s*:/g)].map((m) => m[1]));
    const missingTokens = new Map();
    for (const file of allCss) {
        if (!reached.has(file)) continue;
        const text = (await readFile(file, 'utf8')).replace(/\/\*[\s\S]*?\*\//g, '');
        for (const m of text.matchAll(/var\(\s*(--[a-zA-Z][\w-]*)/g)) {
            if (defined.has(m[1])) continue;
            const rel = path.relative(repoDir, file);
            missingTokens.set(rel, [...(missingTokens.get(rel) ?? []), m[1]]);
        }
    }
    for (const [rel, tokens] of missingTokens) {
        const unique = [...new Set(tokens)];
        console.error(`check-bundle: ${rel} reads ${unique.length} custom propert${unique.length === 1 ? 'y' : 'ies'} that assets/${builtCssName} does not define: ${unique.slice(0, 6).join(', ')}${unique.length > 6 ? ', ...' : ''}`);
        bad += 1;
    }

    console.log(`check-bundle: assets/${builtCssName} carries every class and custom property of ${checked} stylesheet${checked === 1 ? '' : 's'}, and defines every one they read (${(builtCss.length / 1024).toFixed(0)} KB)`);
}

process.exit(bad ? 1 : 0);
