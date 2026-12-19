/* CI gate: the artifacts committed to this branch must be a production package.
 *
 * Ibrahim's requirement, in his words: a production package that carries the
 * preview storage namespace is not a production package. The preview build writes
 * DB_SUFFIX = '-preview' into the storage module as it bundles, so the training
 * database is named load-db-preview and every user opens an empty app. Nothing
 * caught that before: `npm run build` in CI overwrites assets/ before
 * check:bundle runs, so both gates look at a fresh build and never at the bytes
 * that are actually committed and served.
 *
 * This reads the committed bytes and nothing else. It does not build.
 *
 *     npm run check:production-namespace
 *
 * Two independent markers, because one of them alone can be fooled:
 *   1. how the training database name is composed. Production inlines
 *      `"load-db" + (suffix ? ... : "")`; the preview build adds a variable that
 *      holds '-preview'.
 *   2. a string literal assigned to a variable, `="-preview"`. The app has no
 *      legitimate use for that literal; the only "-preview" strings a production
 *      bundle carries are CSS class names like ld-nt-preview, which are not
 *      assignments.
 */
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';

const repoDir = path.resolve(import.meta.dirname, '..', '..');
const assetsDir = path.join(repoDir, 'assets');
const failures = [];
const findings = [];

const bundles = (await readdir(assetsDir)).filter((f) => /^app\.[0-9a-f]{12}\.js$/.test(f));
if (bundles.length !== 1) {
    failures.push(`assets/ carries ${bundles.length} app bundles, expected exactly one: ${bundles.join(', ') || 'none'}`);
}
for (const bundle of bundles) {
    const js = await readFile(path.join(assetsDir, bundle), 'utf8');
    const composed = js.match(/"load-db"\+([A-Za-z_$][\w$]*|\()/);
    if (!composed) {
        failures.push(`${bundle}: no "load-db" name composition found; the storage name moved and this gate needs updating`);
    } else if (composed[1] !== '(') {
        failures.push(`${bundle}: the training database is composed as "load-db" + ${composed[1]} - a runtime suffix, which is the preview flavour, not production`);
    } else {
        findings.push(`${bundle}: training database composed as "load-db" + (no suffix variable)`);
    }
    if (/=\s*"-preview"/.test(js)) {
        failures.push(`${bundle}: a variable is assigned "-preview"; that is the preview storage suffix`);
    }
    const nutrition = /"load-nutrition"/.test(js);
    findings.push(`${bundle}: nutrition database name ${nutrition ? '"load-nutrition" is present' : 'MISSING'}`);
    if (!nutrition) failures.push(`${bundle}: no "load-nutrition" name found`);
}

const sw = await readFile(path.join(repoDir, 'sw.js'), 'utf8');
if (/=\s*"-preview"/.test(sw) || /"load-db"\+[A-Za-z_$]/.test(sw)) {
    failures.push('sw.js carries the preview storage namespace');
}
findings.push('sw.js: no preview storage namespace');

for (const line of findings) console.log(`  ${line}`);
if (failures.length) {
    console.error('check-production-namespace: the committed artifacts are not a production package');
    for (const failure of failures) console.error(`  ${failure}`);
    process.exit(1);
}
console.log('check-production-namespace: the committed bundle and worker use the production storage names');
