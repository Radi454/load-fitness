/* One place that applies the database schema: the test-only auth shim, then the
 * real migrations in filename order, then the seed. Both gates use it, so the
 * fast gate on PGlite (scripts/db-test.mjs) and the two-connection gate on a
 * real Postgres (scripts/db-test-pg.mjs) run byte-identical SQL.
 */
import { readdir, readFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
export const repoRoot = join(here, '..', '..');
export const supabaseDir = join(repoRoot, 'supabase');

export async function sqlFiles(dir) {
    const names = (await readdir(dir)).filter((n) => n.endsWith('.sql')).sort();
    return names.map((n) => join(dir, n));
}

/** Runs every schema file through `exec(sql)` and logs each migration it applied. */
export async function applySchema(exec) {
    await exec(await readFile(join(supabaseDir, 'local', 'auth-stub.sql'), 'utf8'));
    for (const file of await sqlFiles(join(supabaseDir, 'migrations'))) {
        await exec(await readFile(file, 'utf8'));
        console.log(`applied ${file.slice(repoRoot.length + 1)}`);
    }
    await exec(await readFile(join(supabaseDir, 'seed.sql'), 'utf8'));
}
