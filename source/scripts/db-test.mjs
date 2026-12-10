/* Applies the Supabase migrations and seed to a throwaway Postgres (PGlite, no
 * Docker) and runs the single-connection specs in tests/db. This is the fast gate
 * that every change to supabase/migrations has to pass; the same SQL files are
 * what `supabase db reset` applies locally and in CI.
 *
 * What this harness cannot do: hold two transactions open at once. The pull
 * cursor under interleaved commits and the op id under a concurrent retry are
 * proved in tests/db-pg, which `npm run db:test:pg` runs against a real
 * Postgres. See docs/sync/contract-draft.md §4.
 */
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { applySchema } from './db-schema.mjs';
import { makeChecks, runSpecs } from './db-harness.mjs';

const here = dirname(fileURLToPath(import.meta.url));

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

// 1. auth shim, then the real migrations in filename order, then the seed.
await applySchema((sql) => pg.exec(sql));

// 2. the specs
const checks = makeChecks();
await runSpecs(join(here, '..', 'tests', 'db'), { pg, q, as, asAnon, ...checks });
checks.finish();
