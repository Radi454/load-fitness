/* LOAD production build.

   Produces the two hashed files GitHub Pages serves plus the index.html that
   points at them:
     assets/app.<hash>.js    React app, exercise images and font inlined
     assets/app.<hash>.css   stylesheet, Arabic font inlined
     index.html              rewritten from index.template.html

   Run from source/:  npm run build
   Node version is pinned in package.json (engines) and .nvmrc.
*/
import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { readFile, writeFile, readdir, rm, mkdir } from 'node:fs/promises';
import path from 'node:path';

const sourceDir = path.resolve(import.meta.dirname, '..');
const repoDir = path.resolve(sourceDir, '..');
const assetsDir = path.join(repoDir, 'assets');
const src = path.join(sourceDir, 'src');

/* Strings that only exist in dev-only code. If one shows up in the production
   bundle, the build fails: destructive test hooks must never ship. */
const DEV_ONLY_MARKERS = [
    'load-devtools',   // devtools.ts canary string
    '__load',          // window.__load test hooks
    'get("dev")',      // the ?dev=1 parameter read, minified
    "get('dev')",
    'get("fresh")',    // the ?fresh=1 wipe
    'get("seed")',
];

const shared = {
    bundle: true,
    minify: true,
    target: ['es2020'],
    legalComments: 'none',
    logLevel: 'warning',
    alias: {
        '@instinct/files': path.join(src, 'vendor/instinct-files.tsx'),
    },
};

/* The stylesheet is built on its own and linked from index.html, so the JS build
   resolves .css imports to nothing. */
const cssStub = {
    name: 'css-stub',
    setup(pluginBuild) {
        pluginBuild.onResolve({ filter: /\.css$/ }, () => ({ path: 'style-stub', namespace: 'css-stub' }));
        pluginBuild.onLoad({ filter: /.*/, namespace: 'css-stub' }, () => ({ contents: '', loader: 'js' }));
    },
};

const hash = (text) => createHash('sha256').update(text).digest('hex').slice(0, 12);

/* Today's hero photo ships as its own file, never as base64 inside the bundle:
   the measurement that started the redesign found 89% of the JS was inlined
   art. The name carries the content hash, so a new photo is a new URL and the
   service worker's runtime cache cannot answer with the old one. */
const heroSource = path.join(src, 'photos/hero-athlete.webp');
const heroBytes = await readFile(heroSource);
const heroName = `hero.${hash(heroBytes)}.webp`;
const heroUrl = `./assets/${heroName}`;

const devMode = process.argv.includes('--dev');
const devOutDir = path.join(sourceDir, '.tmp/devdist');

async function buildDev() {
    /* Unminified build with __DEV__ on: the URL parameters and test hooks exist.
       Used by the negative control in the e2e suite, never deployed. */
    await rm(devOutDir, { recursive: true, force: true });
    await build({
        ...shared, minify: false, outdir: devOutDir, entryPoints: [path.join(src, 'main.tsx')],
        format: 'iife', jsx: 'automatic', sourcemap: false,
        define: { 'process.env.NODE_ENV': '"development"', __DEV__: 'true', __HERO_URL__: JSON.stringify(heroUrl) },
        loader: { '.webp': 'dataurl', '.ttf': 'dataurl', '.png': 'dataurl', '.svg': 'dataurl' },
        plugins: [cssStub],
        entryNames: 'assets/app', assetNames: 'assets/app',
        logLevel: 'warning',
    });
    /* The JS build stubs out .css imports, so build the stylesheet on its own. */
    await build({
        ...shared, minify: false, outdir: path.join(devOutDir, 'assets'),
        entryPoints: [path.join(src, 'style.css')], entryNames: 'app', assetNames: 'app',
        loader: { '.ttf': 'dataurl', '.webp': 'dataurl', '.png': 'dataurl' },
        logLevel: 'warning',
    });
    await mkdir(path.join(devOutDir, 'assets'), { recursive: true });
    await writeFile(path.join(devOutDir, 'assets', heroName), heroBytes);
    const template = await readFile(path.join(sourceDir, 'index.template.html'), 'utf8');
    await writeFile(path.join(devOutDir, 'index.html'), template
        .replace('app.__CSS_HASH__.css', 'app.css')
        .replace('app.__JS_HASH__.js', 'app.js'));
    console.log(`dev build (__DEV__ on) in ${path.relative(sourceDir, devOutDir)}`);
}

async function main() {
    if (devMode) { await buildDev(); return; }
    const jsResult = await build({
        ...shared,
        entryPoints: [path.join(src, 'main.tsx')],
        format: 'iife',
        jsx: 'automatic',
        define: { 'process.env.NODE_ENV': '"production"', __DEV__: 'false', __HERO_URL__: JSON.stringify(heroUrl) },
        loader: { '.webp': 'dataurl', '.ttf': 'dataurl', '.png': 'dataurl', '.svg': 'dataurl' },
        plugins: [cssStub],
        write: false,
    });
    const js = jsResult.outputFiles[0].text;

    const cssResult = await build({
        ...shared,
        entryPoints: [path.join(src, 'style.css')],
        loader: { '.ttf': 'dataurl', '.webp': 'dataurl', '.png': 'dataurl' },
        write: false,
    });
    const css = cssResult.outputFiles[0].text;

    for (const marker of DEV_ONLY_MARKERS) {
        if (js.includes(marker)) {
            throw new Error(`production bundle still contains dev-only code (marker: ${marker})`);
        }
    }

    const jsName = `app.${hash(js)}.js`;
    const cssName = `app.${hash(css)}.css`;

    await mkdir(assetsDir, { recursive: true });
    // Drop previous builds so the repo only ever carries the current artifact.
    for (const file of await readdir(assetsDir)) {
        if (/^app\.[0-9a-f]{12}\.(js|css)$/.test(file) && file !== jsName && file !== cssName) {
            await rm(path.join(assetsDir, file));
        }
        if (/^hero\.[0-9a-f]{12}\.webp$/.test(file) && file !== heroName) {
            await rm(path.join(assetsDir, file));
        }
    }
    await writeFile(path.join(assetsDir, jsName), js);
    await writeFile(path.join(assetsDir, cssName), css);
    await writeFile(path.join(assetsDir, heroName), heroBytes);

    const template = await readFile(path.join(sourceDir, 'index.template.html'), 'utf8');
    const html = template
        .replace('__JS_HASH__', hash(js))
        .replace('__CSS_HASH__', hash(css));
    await writeFile(path.join(repoDir, 'index.html'), html);

    /* The build's identity, baked into the worker below. The browser installs a
       new worker only when sw.js changes, so a release that ships new code has
       to change this file too; otherwise the old worker keeps serving the shell
       it precached and the phone stays on the build before it. The fingerprint
       covers exactly what the worker promises to cache: the page it precaches,
       which names the js and css by their content hashes, and the catalog
       release that page reads. */
    let catalogIdentity = 'no-catalog';
    try {
        catalogIdentity = hash(await readFile(path.join(repoDir, 'data/nutrition/manifest.json'), 'utf8'));
    } catch { /* no catalog in this build: the shell alone identifies it */ }
    const fingerprint = hash(`${html}\n${catalogIdentity}`);

    const kb = (s) => `${(Buffer.byteLength(s) / 1024).toFixed(0)} KB`;
    console.log(`built assets/${jsName} (${kb(js)})`);
    console.log(`built assets/${cssName} (${kb(css)})`);
    console.log(`built assets/${heroName} (${kb(heroBytes)}) — separate asset, not in the bundle`);
    console.log('wrote index.html');

    /* The service worker, at the repository root so its scope is the whole app.
       Left unminified on purpose: the rule it enforces (what may be cached, and
       what never may) has to be readable in the file Pages actually serves. */
    const swResult = await build({
        bundle: true,
        minify: false,
        target: ['es2020'],
        format: 'iife',
        legalComments: 'none',
        logLevel: 'warning',
        entryPoints: [path.join(src, 'sw/service-worker.ts')],
        write: false,
    });
    const swText = swResult.outputFiles[0].text;
    if (!swText.includes('__BUILD_FINGERPRINT__')) {
        throw new Error('the worker no longer carries its build fingerprint placeholder');
    }
    const sw = '/* Generated by source/scripts/build.mjs from source/src/sw/service-worker.ts.\n'
        + '   Edit that file, not this one. */\n'
        + swText.replace(/__BUILD_FINGERPRINT__/g, fingerprint);
    await writeFile(path.join(repoDir, 'sw.js'), sw);
    console.log(`built sw.js (${kb(sw)}) build ${fingerprint}`);
}

main().catch((err) => {
    console.error(err.message || err);
    process.exit(1);
});
