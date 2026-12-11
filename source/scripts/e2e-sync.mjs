/* The two-device acceptance run.
 *
 * Starts a throwaway schema on a plain Postgres, a stand-in for the Supabase API in
 * front of it, and the built site, then runs tests/sync-two-device.spec.ts in Chrome.
 * No Docker, no Supabase CLI.
 *
 *   createdb load_sync_test
 *   LOAD_SYNC_TEST_DATABASE_URL=postgresql:///load_sync_test npm run test:e2e:sync
 *
 * The database is wiped before the migrations are applied, so it has to have
 * "test" in its name; the script refuses anything else.
 */
import { spawn, spawnSync } from 'node:child_process';
import path from 'node:path';
import { startServer } from './serve.mjs';
import { startSyncServer } from './sync-server.mjs';

const sourceDir = path.resolve(import.meta.dirname, '..');
const repoRoot = path.resolve(sourceDir, '..');
const databaseUrl = process.env.LOAD_SYNC_TEST_DATABASE_URL;

if (!databaseUrl) {
    console.error('LOAD_SYNC_TEST_DATABASE_URL is not set: this run needs a real Postgres, for example');
    console.error('  createdb load_sync_test');
    console.error('  LOAD_SYNC_TEST_DATABASE_URL=postgresql:///load_sync_test npm run test:e2e:sync');
    process.exit(1);
}

const dbName = decodeURIComponent(new URL(databaseUrl).pathname.replace(/^\//, ''));
if (!/test/i.test(dbName)) {
    console.error(`refusing to wipe database "${dbName}": its name must contain "test"`);
    process.exit(1);
}

const build = spawnSync(process.execPath, ['scripts/build.mjs'], { cwd: sourceDir, stdio: 'inherit' });
if (build.status !== 0) process.exit(build.status ?? 1);

const sync = await startSyncServer({ databaseUrl });
const site = await startServer({ root: repoRoot });
console.log(`# sync server ${sync.url}, site ${site.url}`);

const playwright = path.join(sourceDir, 'node_modules', '.bin', 'playwright');
/* Spawned, not run to completion in this process: the two servers live here, and a
   blocking call would leave them unable to answer while the browser is loading. */
const run = spawn(playwright, ['test', 'tests/sync-two-device.spec.ts', 'tests/sync-outbox-reopen.spec.ts', 'tests/sync-two-device-food.spec.ts'], {
    cwd: sourceDir,
    stdio: 'inherit',
    env: {
        ...process.env,
        LOAD_BASE_URL: site.url,
        LOAD_SYNC_URL: sync.url,
        LOAD_SYNC_DATABASE_URL: databaseUrl,
        /* The two-device specs are kept out of the default run (they need the
           database and the sync API this script starts), so the script that does
           start them has to say so. Without this, `npm run test:e2e:sync` on its
           own reports "No tests found". */
        LOAD_SYNC_SPECS: '1',
    },
});

const status = await new Promise((resolve) => {
    run.on('exit', (code, signal) => resolve(code ?? (signal ? 1 : 0)));
    run.on('error', (err) => {
        console.error(err.message);
        resolve(1);
    });
});

await site.close();
await sync.close();
process.exit(status);
