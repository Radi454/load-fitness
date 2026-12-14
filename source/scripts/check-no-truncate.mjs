/* No spec may clear a table in the hosted run.
 *
 * The hosted mode writes rows as two real accounts on a project that is not ours,
 * so a spec that truncates is a spec that wipes a database we do not own. The
 * check reads each spec with its comments removed and looks for a truncate *call*
 * or *statement*, not for the word: prose that describes truncation is not a
 * truncate, and a matcher that fails on the word teaches people to stop writing
 * the explanation.
 *
 *   node scripts/check-no-truncate.mjs                 # tests/*.spec.ts
 *   node scripts/check-no-truncate.mjs a.spec.ts ...   # named files
 */
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

const sourceDir = path.resolve(import.meta.dirname, '..');
const testsDir = path.join(sourceDir, 'tests');

/* Comments are removed first, so a sentence in a comment cannot trip the check and
 * a call cannot hide behind one. `//` inside a URL is left alone: the lookbehind
 * keeps `https://` from being read as the start of a comment. */
const withoutComments = (text) =>
    text
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/(^|[^:])\/\/[^\n]*/gm, '$1');

/* The word has to stand alone: `truncate`, `TRUNCATE`, `truncateTable`. The earlier
 * guard matched the substring, so the sentence "the baseline is truncated" counted
 * as a truncate and the check failed on its own explanation. A real call or SQL
 * statement always contains the word itself, so requiring it to stand alone loses
 * nothing and stops the false positive at its source. */
const truncate = /\btruncate\b|\btruncateTable\s*\(/i;

const args = process.argv.slice(2);
const files = args.length
    ? args
    : readdirSync(testsDir)
          .filter((name) => name.endsWith('.spec.ts'))
          .sort()
          .map((name) => path.join(testsDir, name));

let found = 0;
for (const file of files) {
    const text = withoutComments(readFileSync(file, 'utf8'));
    text.split('\n').forEach((line, index) => {
        if (truncate.test(line)) {
            found += 1;
            const where = path.relative(sourceDir, file);
            console.error(`::error file=${where},line=${index + 1}::a spec truncates: ${line.trim()}`);
        }
    });
}

if (found) {
    console.error(
        `# ${found} truncate${found === 1 ? '' : 's'} in specs: the hosted mode runs against a project that is not ours`,
    );
    process.exit(1);
}
console.log(`# no spec truncates a table (${files.length} files read, comments ignored)`);
