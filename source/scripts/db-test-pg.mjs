/* The two-connection gate: the sync properties that only exist when two
 * transactions can be open at once. `npm run db:test` (PGlite) cannot hold two
 * transactions open, so the pull cursor under interleaved commits and the op id
 * under a concurrent retry are proved here, against any plain Postgres.
 *
 * CI points it at the runner's own Postgres, so the gate needs no Docker and no
 * Supabase CLI. Locally any empty database will do:
 *
 *   createdb load_sync_test
 *   LOAD_SYNC_TEST_DATABASE_URL=postgresql:///load_sync_test npm run db:test:pg
 *
 * The database is wiped before the migrations are applied, so it has to have
 * "test" in its name; the script refuses anything else.
 */
import { Client } from 'pg';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { applySchema } from './db-schema.mjs';
import { makeChecks, runSpecs } from './db-harness.mjs';

const here = dirname(fileURLToPath(import.meta.url));

const url = process.env.LOAD_SYNC_TEST_DATABASE_URL;
if (!url) {
    console.error('LOAD_SYNC_TEST_DATABASE_URL is not set: this gate needs a real Postgres, for example');
    console.error('  createdb load_sync_test');
    console.error('  LOAD_SYNC_TEST_DATABASE_URL=postgresql:///load_sync_test npm run db:test:pg');
    process.exit(1);
}

const dbName = decodeURIComponent(new URL(url).pathname.replace(/^\//, ''));
if (!/test/i.test(dbName)) {
    console.error(`refusing to wipe database "${dbName}": its name must contain "test"`);
    process.exit(1);
}

const admin = new Client({ connectionString: url });
await admin.connect();

const version = (await admin.query('select version() as v')).rows[0].v;
console.log(`# ${version.split(' on ')[0]}, database ${dbName}`);

/** A connection that behaves like a signed-in device for `uid`. */
async function connect(uid) {
    const client = new Client({ connectionString: url });
    await client.connect();
    await client.query('select set_config($1, $2, false)', ['request.jwt.claim.sub', uid]);
    await client.query('set role authenticated');
    return client;
}

// 1. empty schema, then the auth shim, the real migrations in filename order, the seed.
await admin.query('drop schema if exists public cascade; drop schema if exists auth cascade; create schema public;');
await applySchema((sql) => admin.query(sql));

// 2. the specs
const checks = makeChecks();
await runSpecs(join(here, '..', 'tests', 'db-pg'), { admin, connect, ...checks });
await admin.end();
checks.finish();
