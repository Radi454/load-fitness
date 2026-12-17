/* LOAD production build.

   Produces the two hashed files GitHub Pages serves plus the index.html that
   points at them:
     assets/app.<hash>.js    React app, exercise images and font inlined
     assets/app.<hash>.css   stylesheet, Arabic font inlined
     index.html              rewritten from index.template.html

   Run from source/:  npm run build            production, storage names as users have them
                      npm run build:preview    the preview flavour, storage suffixed
   Node version is pinned in package.json (engines) and .nvmrc.
*/
import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile, writeFile, readdir, rm, mkdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { previewSuffixFindings, PREVIEW_SUFFIX } from './production-suffix-guard.mjs';

/* The plate audit runs with every build: it prints how many exercises have a
   whole figure and which ids do not, and fails the build when the generated map
   no longer matches the art. A guard that only runs when someone remembers is a
   guard that rots. */
const audit = spawnSync(process.execPath, [path.join(import.meta.dirname, 'plate-audit.mjs')], { encoding: 'utf8' });
if (audit.status !== 0) {
    process.stderr.write(audit.stdout || '');
    process.stderr.write(audit.stderr || '');
    throw new Error('the plate audit failed: fix the art or run node scripts/plate-audit.mjs --write');
}
process.stdout.write(audit.stdout.split('\n').filter((l) => l.includes('plate-audit:')).join('\n') + '\n');

const sourceDir = path.resolve(import.meta.dirname, '..');
const repoDir = path.resolve(sourceDir, '..');
const assetsDir = path.join(repoDir, 'assets');
const src = path.join(sourceDir, 'src');

/* Two flavours, two steps. `npm run build` is production and is the source as it
   is committed; `npm run build:preview` scopes app databases and auth keys
   separately. Use a separate origin for authenticated staging.

   The suffix is written into lib/features.ts as esbuild reads the module, never
   into the file on disk. That is the fix for the defect this replaced: the
   flavour used to be applied by rewriting the tracked source, which left
   '-preview' in the tree for the next production build to bundle. */
const previewFlavor = process.argv.includes('--preview');

const flavor = {
    name: 'flavor',
    setup(pluginBuild) {
        pluginBuild.onLoad({ filter: /lib[/\\]features\.ts$/ }, async (args) => {
            const text = await readFile(args.path, 'utf8');
            const rewritten = text
                .replace(/export const DB_SUFFIX = '[^']*';/, `export const DB_SUFFIX = '${PREVIEW_SUFFIX}';`)
                /* The focus screen is reachable on the preview and nowhere else until
                   Ibrahim accepts it; the session screen reads this switch. */
                .replace(/export const FOCUS_MODE = false;/, 'export const FOCUS_MODE = true;');
            if (rewritten === text) {
                throw new Error(`the preview flavour found no DB_SUFFIX declaration to set in ${args.path}`);
            }
            return { contents: rewritten, loader: 'ts' };
        });
    },
};

/* Production builds the source as committed, and the committed value has to be
   the empty one real users' databases are named with. A tree that still carries
   the preview suffix fails here, by name, instead of shipping. */
async function assertProductionSource() {
    const file = path.join(src, 'lib/features.ts');
    const text = await readFile(file, 'utf8');
    const declared = text.match(/export const DB_SUFFIX = '([^']*)';/);
    if (!declared) throw new Error(`${file} has no DB_SUFFIX declaration`);
    if (declared[1] !== '') {
        throw new Error(
            `production build refused: src/lib/features.ts declares DB_SUFFIX = '${declared[1]}'. `
            + 'Production must be empty, so the app keeps reading load-db and load-nutrition; '
            + 'the preview suffix belongs to `npm run build:preview`, which sets it as it bundles.',
        );
    }
    /* Focus mode is reviewed on the preview first. A production build that turned it
       on would put a screen nobody accepted in front of the log, so it fails by name. */
    const focus = text.match(/export const FOCUS_MODE = (true|false);/);
    if (!focus) throw new Error(`${file} has no FOCUS_MODE declaration`);
    if (focus[1] !== 'false') {
        throw new Error(
            `production build refused: src/lib/features.ts declares FOCUS_MODE = ${focus[1]}. `
            + 'It is on in the preview flavour only, which `npm run build:preview` sets as it bundles.',
        );
    }
}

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

/** Every file under `dir`, as paths relative to the repository root. Missing
 *  directories answer with nothing: a build without grids is not a failure. */
async function walkFiles(dir) {
    const found = [];
    for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) found.push(...await walkFiles(full));
        else if (entry.isFile()) found.push(path.relative(repoDir, full).split(path.sep).join('/'));
    }
    return found;
}

/* ---- media leaves the bundle ------------------------------------------------
   Every image the app imports used to be base64 inside the one file that has to
   arrive before the first screen can be drawn: 140 exercise photos and the brand
   mark, 5.6 MB of a 6.5 MB bundle, plus both Arabic fonts as 0.63 MB of the
   stylesheet. They are files now, named by their content, and the URL a module
   exports is written relative to the page (`./assets/media/...`), so it resolves
   the same from the production root and from a preview subpath. Nothing about
   the images themselves changes: the same bytes, a different place to read them
   from.

   The worker precaches them (see the list handed to it below), because the bundle
   they used to live in was precached as a whole and offline has to keep working
   the way it did. */
const emittedMedia = new Map();
const mediaPlugin = {
    name: 'external-media',
    setup(pluginBuild) {
        pluginBuild.onLoad({ filter: /\.(webp|png|jpe?g)$/ }, async (args) => {
            const bytes = await readFile(args.path);
            const extension = path.extname(args.path).toLowerCase();
            const base = path.basename(args.path, path.extname(args.path)).replace(/[^a-zA-Z0-9._-]+/g, '-');
            const out = `assets/media/${base}.${hash(bytes).slice(0, 12)}${extension}`;
            emittedMedia.set(out, bytes);
            return { contents: `export default './${out}';`, loader: 'js' };
        });
    },
};

/* The hero photo used to ship here as its own file. It was a photograph whose
   provenance nobody could establish from this repository, so it is no longer
   emitted and nothing references it: a file that ships is a file that ships,
   whether or not a screen happens to point at it. */

const devMode = process.argv.includes('--dev');
const devOutDir = path.join(sourceDir, '.tmp/devdist');

/* The stylesheet stub, plus the flavour module when this is a preview build.
   The dev build keeps the old inlining: it is never deployed, and a dev tree
   that wrote hashed media into the repository would leave files behind that no
   release owns. */
const devPlugins = [cssStub];
const plugins = previewFlavor ? [cssStub, flavor, mediaPlugin] : [cssStub, mediaPlugin];

async function buildDev() {
    /* Unminified build with __DEV__ on: the URL parameters and test hooks exist.
       Used by the negative control in the e2e suite, never deployed. */
    await rm(devOutDir, { recursive: true, force: true });
    await build({
        ...shared, minify: false, outdir: devOutDir, entryPoints: [path.join(src, 'main.tsx')],
        format: 'iife', jsx: 'automatic', sourcemap: false,
        /* Every build defines the switches the source reads. A dev build that left one
           undefined did not fail at build time: it failed at runtime, in the first
           render, with a ReferenceError the acceptance job caught and nobody could
           reproduce locally because the dev control only runs on the runner. */
        define: { 'process.env.NODE_ENV': '"development"', __DEV__: 'true', __FOCUS_MODE__: 'false' },
        loader: { '.webp': 'dataurl', '.ttf': 'dataurl', '.png': 'dataurl', '.svg': 'dataurl' },
        plugins: devPlugins,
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
    const template = await readFile(path.join(sourceDir, 'index.template.html'), 'utf8');
    await writeFile(path.join(devOutDir, 'index.html'), template
        .replace('app.__CSS_HASH__.css', 'app.css')
        .replace('app.__JS_HASH__.js', 'app.js'));
    console.log(`dev build (__DEV__ on) in ${path.relative(sourceDir, devOutDir)}`);
}

async function main() {
    if (devMode) { await buildDev(); return; }
    if (!previewFlavor) await assertProductionSource();
    const jsResult = await build({
        ...shared,
        entryPoints: [path.join(src, 'main.tsx')],
        format: 'iife',
        jsx: 'automatic',
        define: { 'process.env.NODE_ENV': '"production"', __DEV__: 'false', __FOCUS_MODE__: previewFlavor ? 'true' : 'false' },
        /* .webp/.png are handled by mediaPlugin above; .svg stays inlined (they are
           small and there are none left in the app), .ttf only appears in the
           stylesheet build below. */
        loader: { '.ttf': 'dataurl', '.svg': 'dataurl' },
        plugins,
        write: false,
    });
    const js = jsResult.outputFiles[0].text;

    /* The artifact guard, on the text that is about to become the bundle GitHub
       Pages serves: a production build must not carry the preview suffix, or the
       release opens load-db-preview next to the data the user already has. */
    if (!previewFlavor) {
        const findings = previewSuffixFindings(js);
        if (findings.length) {
            throw new Error(
                'production bundle carries the preview storage suffix: '
                + findings.map((f) => `${JSON.stringify(f.marker)} (${f.what})`).join(', '),
            );
        }
    }

    /* The fonts are files too, and the stylesheet names them the way a browser
       resolves a url(): relative to the stylesheet, which sits in assets/. */
    const cssResult = await build({
        ...shared,
        entryPoints: [path.join(src, 'style.css')],
        outdir: assetsDir,
        assetNames: 'media/[name]-[hash]',
        loader: { '.ttf': 'file', '.webp': 'file', '.png': 'file' },
        write: false,
    });
    const cssFile = cssResult.outputFiles.find((file) => file.path.endsWith('.css'));
    if (!cssFile) throw new Error('the stylesheet build produced no .css file');
    const css = cssFile.text;
    const fontFiles = cssResult.outputFiles.filter((file) => !file.path.endsWith('.css'));
    for (const file of fontFiles) {
        await mkdir(path.dirname(file.path), { recursive: true });
        await writeFile(file.path, file.contents);
    }
    const fontPaths = fontFiles.map((file) => path.relative(repoDir, file.path).split(path.sep).join('/'));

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
        if (/^hero\.[0-9a-f]{12}\.webp$/.test(file)) {
            await rm(path.join(assetsDir, file));
        }
    }
    await writeFile(path.join(assetsDir, jsName), js);
    await writeFile(path.join(assetsDir, cssName), css);

    /* The media files this build names, written next to the bundle, and every
       file an earlier build left in assets/media that this one does not name
       removed: the repository carries the current build and nothing else. The
       anatomy art in assets/media/anatomy/ is a directory the app reads by name,
       not a build output, so the sweep only looks at the top level. */
    const mediaDir = path.join(assetsDir, 'media');
    await mkdir(mediaDir, { recursive: true });
    const mediaPaths = [...emittedMedia.keys()];
    const keep = new Set([...mediaPaths, ...fontPaths].map((p) => path.basename(p)));
    for (const entry of await readdir(mediaDir, { withFileTypes: true })) {
        if (entry.isFile() && !keep.has(entry.name)) await rm(path.join(mediaDir, entry.name));
    }
    for (const [relative, bytes] of emittedMedia) await writeFile(path.join(repoDir, relative), bytes);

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
    console.log(previewFlavor
        ? `flavour: preview (DB_SUFFIX = ${PREVIEW_SUFFIX}) - never publish this one to the public path`
        : 'flavour: production (DB_SUFFIX empty: load-db, load-nutrition)');
    console.log(`built assets/${cssName} (${kb(css)})`);
    console.log(`media: ${mediaPaths.length} files, ${(mediaPaths.reduce((sum, p) => sum + (emittedMedia.get(p)?.length || 0), 0) / 1048576).toFixed(2)} MB, and ${fontPaths.length} fonts`);
    console.log('wrote index.html');

    /* The service worker, at the repository root so its scope is the whole app.
       Left unminified on purpose: the rule it enforces (what may be cached, and
       what never may) has to be readable in the file Pages actually serves. */
    /* What the worker keeps for offline, handed to it as a literal: the bundle
       and the stylesheet are read from the page it fetches, and everything that
       used to be inside them is named here. Everything the app reads as a file
       under assets/media is kept too, whether this build emitted it or it is art
       committed in the repository (the anatomy figures, the exercise grids): one
       rule for all of them, so a file the app can ask for is a file offline has. */
    const allMedia = [...new Set([
        ...mediaPaths,
        ...fontPaths,
        ...(await walkFiles(path.join(assetsDir, 'media'))),
    ])].filter((relative) => /\.(webp|png|svg|jpe?g|ttf|json)$/i.test(relative)).sort();

    /* Two tiers, and the line between them is what a first visit costs. The
       pictures the app draws on its own screens are kept at install: the exercise
       figures, the brand mark, the anatomy art and the fonts are about 5 MB and
       every screen wants them. The per-exercise Info art under assets/media/grids
       is on demand by design - only the Info sheet shows it - and it is 15 MB
       across 120 panels, which every user would pay on their first visit to open
       one sheet. Those are fetched when the sheet opens and kept from then on,
       which is what the worker's cache-first rule for assets already does. */
    const ON_DEMAND = /^assets\/media\/grids\//;
    const precacheAssets = allMedia.filter((relative) => !ON_DEMAND.test(relative));
    const onDemand = allMedia.filter((relative) => ON_DEMAND.test(relative));
    let onDemandBytes = 0;
    for (const relative of onDemand) onDemandBytes += (await stat(path.join(repoDir, relative))).size;
    console.log(`kept for offline: ${precacheAssets.length} files; on demand, not precached: ${onDemand.length} files, ${(onDemandBytes / 1048576).toFixed(2)} MB`);
    const swResult = await build({
        bundle: true,
        minify: false,
        target: ['es2020'],
        format: 'iife',
        legalComments: 'none',
        logLevel: 'warning',
        entryPoints: [path.join(src, 'sw/service-worker.ts')],
        define: { __PRECACHE_ASSETS__: JSON.stringify(precacheAssets) },
        write: false,
    });
    const swText = swResult.outputFiles[0].text;
    if (!previewFlavor) {
        const swFindings = previewSuffixFindings(swText);
        if (swFindings.length) {
            throw new Error(
                'the production worker carries the preview storage suffix: '
                + swFindings.map((f) => `${JSON.stringify(f.marker)} (${f.what})`).join(', '),
            );
        }
    }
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
