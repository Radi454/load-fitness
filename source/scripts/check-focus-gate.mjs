/* The focus gate: the focus screen must be in the preview flavour and nowhere else.
 *
 * Two sentinels, both impossible to produce from the old session screen:
 *   - the screen's own class prefix `lf-screen`
 *   - the Arabic copy that only the focus screen carries
 *
 * Negative half: the production assets in assets/ (what Pages serves) must not
 * contain either. Positive half: a preview build of the same tree must contain
 * both, which is what proves this gate can tell the two apart instead of passing
 * everything. A gate that has only ever seen a green run is not evidence.
 *
 *     node scripts/check-focus-gate.mjs          # both halves
 */
import { build } from 'esbuild';
import { mkdir, readFile, readdir, rm } from 'node:fs/promises';
import path from 'node:path';

const sourceDir = path.resolve(import.meta.dirname, '..');
const repoDir = path.resolve(sourceDir, '..');
const assetsDir = path.join(repoDir, 'assets');
const previewDir = path.join(sourceDir, '.tmp/focus-gate');

/* Markers that exist in the focus and interval screens and nowhere else. A copy literal
   would be the other obvious sentinel, but the production bundler escapes non-ASCII
   to \u sequences, so an Arabic label cannot be matched in a production bundle at
   all: a gate that can only ever see one side is not a gate. These two are plain
   ASCII and structural. */
export const FOCUS_SENTINELS = [
    ['lf-screen', 'the focus screen’s own root class'],
    ['lf-clock-face', 'the focus screen’s clock face'],
    /* The interval session's state travels with its screen: the round log is a field
       no other lane writes, and a production build with the switch off carries none
       of it. A property name is the sentinel and not a function name, because a
       minified preview renames the functions and would make this gate blind. */
    ['intervalLog', 'the interval session’s round log'],
];

/** True when the text carries every sentinel, which is what a preview build must. */
export function carriesFocusScreen(text) {
    return FOCUS_SENTINELS.every(([marker]) => text.includes(marker));
}

async function productionText() {
    const files = (await readdir(assetsDir)).filter((f) => f.endsWith('.js'));
    if (!files.length) throw new Error('check-focus-gate: no built JavaScript in assets/ - run npm run build first');
    const parts = [];
    for (const file of files) parts.push(await readFile(path.join(assetsDir, file), 'utf8'));
    return parts.join('\n');
}

/** The preview flavour, built into a scratch directory from the same tree. */
async function previewText() {
    await rm(previewDir, { recursive: true, force: true });
    await mkdir(previewDir, { recursive: true });
    const result = await build({
        entryPoints: [path.join(sourceDir, 'src/main.tsx')],
        bundle: true,
        minify: true,
        target: ['es2020'],
        format: 'iife',
        jsx: 'automatic',
        write: false,
        legalComments: 'none',
        logLevel: 'warning',
        alias: { '@instinct/files': path.join(sourceDir, 'src/vendor/instinct-files.tsx') },
        define: { 'process.env.NODE_ENV': '"production"', __DEV__: 'false', __FOCUS_MODE__: 'true' },
        loader: { '.webp': 'dataurl', '.ttf': 'dataurl', '.png': 'dataurl', '.svg': 'dataurl' },
        /* The app's stylesheet is a separate artefact; this gate reads the JavaScript. */
        plugins: [{
            name: 'css-stub',
            setup(b) {
                b.onResolve({ filter: /\.css$/ }, (args) => ({ path: args.path, namespace: 'css-stub' }));
                b.onLoad({ filter: /.*/, namespace: 'css-stub' }, () => ({ contents: '', loader: 'js' }));
            },
        }],
    });
    return result.outputFiles[0].text;
}

const production = await productionText();
const preview = await previewText();

let failures = 0;

for (const [marker, what] of FOCUS_SENTINELS) {
    if (production.includes(marker)) {
        console.error(`check-focus-gate: the production bundle carries ${JSON.stringify(marker)} (${what}) while the switch is off`);
        failures += 1;
    }
    if (!preview.includes(marker)) {
        console.error(`check-focus-gate: the preview build does not carry ${JSON.stringify(marker)} (${what}), so this gate cannot tell the two builds apart`);
        failures += 1;
    }
}

await rm(previewDir, { recursive: true, force: true });

if (failures) {
    console.error(`check-focus-gate: ${failures} finding(s)`);
    process.exit(1);
}
console.log('check-focus-gate: the focus screen is in the preview build and absent from production');
