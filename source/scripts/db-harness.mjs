/* The assertion helpers and the spec runner both database gates share, so the
 * PGlite gate and the two-connection gate report failures the same way.
 */
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';

export function makeChecks() {
    let pass = 0;
    const failures = [];

    async function check(name, fn) {
        try {
            await fn();
            pass += 1;
            console.log(`ok ${name}`);
        } catch (err) {
            failures.push(`${name}: ${err.message}`);
            console.log(`not ok ${name}: ${err.message}`);
        }
    }

    function eq(actual, expected, what) {
        if (JSON.stringify(actual) !== JSON.stringify(expected)) {
            throw new Error(`${what}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
        }
    }

    function ok(value, what) {
        if (!value) throw new Error(what);
    }

    async function rejects(fn, what) {
        try {
            await fn();
        } catch {
            return;
        }
        throw new Error(`${what}: expected an error, got none`);
    }

    /** Prints the totals and exits non-zero when anything failed. */
    function finish() {
        console.log(`\n# pass ${pass}, fail ${failures.length}`);
        if (failures.length) {
            for (const f of failures) console.log(`FAIL ${f}`);
            process.exit(1);
        }
    }

    return { check, eq, ok, rejects, finish };
}

/** Runs every *.mjs spec in `dir`, in filename order, with `helpers`. */
export async function runSpecs(dir, helpers) {
    const names = (await readdir(dir)).filter((n) => n.endsWith('.mjs')).sort();
    for (const name of names) {
        console.log(`\n# ${name}`);
        const mod = await import(join(dir, name));
        await mod.default(helpers);
    }
}
