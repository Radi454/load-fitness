/* The production artifact guard: the one string a shipped bundle may never carry.
 *
 * Storage names are built as 'load-db' + DB_SUFFIX and 'load-nutrition' +
 * DB_SUFFIX (source/src/lib/storage.ts, lib/nutrition-bridge.ts). The suffix is
 * therefore the whole difference between a release that reads the data a real
 * user already has and one that opens an empty database next to it: the app
 * would come up looking wiped, with the in-progress session gone.
 *
 * The markers are the suffix as a quoted string, which is how the bundle carries
 * it, plus the suffixed database names. A bare "-preview" would be the wrong
 * test in both directions: the app has CSS classes called ld-nt-preview, which
 * are legitimate and would make the guard cry wolf, and the point is the
 * storage name, not the word.
 *
 * Used twice: build.mjs refuses to write a production artifact that trips it,
 * and scripts/check-bundle.mjs holds the committed assets to it in CI.
 *     node scripts/production-suffix-guard.mjs ../assets/app.<hash>.js
 */
import { readFile } from 'node:fs/promises';

export const PREVIEW_SUFFIX = '-preview';

export const PREVIEW_MARKERS = [
    [`"${PREVIEW_SUFFIX}"`, 'the preview storage suffix, double-quoted (how the bundle carries it)'],
    [`'${PREVIEW_SUFFIX}'`, 'the preview storage suffix, single-quoted'],
    [`load-db${PREVIEW_SUFFIX}`, 'a preview workout database name'],
    [`load-nutrition${PREVIEW_SUFFIX}`, 'a preview nutrition database name'],
];

/** Every marker this text carries, as {marker, what}. Empty means a production artifact. */
export function previewSuffixFindings(text) {
    return PREVIEW_MARKERS
        .filter(([marker]) => text.includes(marker))
        .map(([marker, what]) => ({ marker, what }));
}

if (process.argv[1] && process.argv[1].endsWith('production-suffix-guard.mjs')) {
    const files = process.argv.slice(2);
    if (!files.length) {
        console.error('usage: node scripts/production-suffix-guard.mjs <artifact>...');
        process.exit(2);
    }
    let bad = 0;
    for (const file of files) {
        const text = await readFile(file, 'utf8');
        const findings = previewSuffixFindings(text);
        if (!findings.length) {
            console.log(`preview-suffix-guard: ${file} carries no preview storage suffix`);
            continue;
        }
        for (const finding of findings) {
            console.error(`preview-suffix-guard: ${file} carries ${JSON.stringify(finding.marker)} (${finding.what})`);
        }
        bad += findings.length;
    }
    process.exit(bad ? 1 : 0);
}
