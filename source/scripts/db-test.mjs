/* Applies the Supabase migrations and seed to a throwaway Postgres (PGlite, no
 * Docker) and runs the database specs in tests/db. This is the fast gate that
 * every change to supabase/migrations has to pass; the same SQL files are what
 * `supabase db reset` applies locally and in CI.
 *
 * What this harness cannot do: hold two transactions open at once, so anything
 * that needs real concurrency (the cursor under interleaved commits) runs in CI
 * against `supabase start`. See docs/sync/contract-draft.md.
 */
import { readdir, readFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');
const supabase = join(root, 'supabase');

const sqlFiles = async (dir) => {
    const names = (await readdir(dir)).filter((n) => n.endsWith('.sql')).sort();
    return names.map((n) => join(dir, n));
};

const pg = new PGlite();

const q = (sql, params) => pg.query(sql, params);

/** Runs `sql` as an authenticated user: the role and the JWT claim Supabase sets. */
async function as(uid, sql, params) {
    await pg.exec(`reset role; select set_config('request.jwt.claim.sub', '${uid}', false); set role authenticated;`);
    try {
        return await q(sql, params);
    } finally {
        await pg.exec('reset role;');
    }
}

async function asAnon(sql, params) {
    await pg.exec(`reset role; select set_config('request.jwt.claim.sub', '', false); set role anon;`);
    try {
        return await q(sql, params);
    } finally {
        await pg.exec('reset role;');
    }
}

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

// 1. auth shim, then the real migrations in filename order, then the seed.
await pg.exec(await readFile(join(supabase, 'local', 'auth-stub.sql'), 'utf8'));
for (const file of await sqlFiles(join(supabase, 'migrations'))) {
    await pg.exec(await readFile(file, 'utf8'));
    console.log(`applied ${file.slice(root.length + 1)}`);
}
await pg.exec(await readFile(join(supabase, 'seed.sql'), 'utf8'));

// 2. the specs
const helpers = { pg, q, as, asAnon, check, eq, ok, rejects };
const specDir = join(here, '..', 'tests', 'db');
for (const name of (await readdir(specDir)).filter((n) => n.endsWith('.mjs')).sort()) {
    console.log(`\n# ${name}`);
    const mod = await import(join(specDir, name));
    await mod.default(helpers);
}

console.log(`\n# pass ${pass}, fail ${failures.length}`);
if (failures.length) {
    for (const f of failures) console.log(`FAIL ${f}`);
    process.exit(1);
}
