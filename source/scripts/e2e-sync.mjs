/* The two-device acceptance run.
 *
 * Starts the stack the auth-isolation job already stands up, and the built site,
 * then runs the two-device specs in Chrome. The stack is the real thing: the
 * supabase/auth server, PostgREST and PostgreSQL behind one gateway that answers
 * /auth/v1 and /rest/v1 on one origin, so a token the Auth server issues is the
 * token PostgREST verifies and the policies read. No Docker, no Supabase CLI.
 *
 *   npm run test:e2e:sync
 *
 * The specs sign in through the app, with the accounts this run creates, so no
 * session is seeded into the app's storage and there is one reader of the session:
 * the app's own.
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { startServer } from './serve.mjs';

const sourceDir = path.resolve(import.meta.dirname, '..');
const repoRoot = path.resolve(sourceDir, '..');
const stackDir = path.join(sourceDir, '.tmp', 'stack');
const accountsFile = path.join(stackDir, 'accounts.json');

/* A previous run's fixture must not be mistaken for this one's. */
if (existsSync(accountsFile)) {
    const { rm } = await import('node:fs/promises');
    await rm(accountsFile);
}

const build = spawnSync(process.execPath, ['scripts/build.mjs'], { cwd: sourceDir, stdio: 'inherit' });
if (build.status !== 0) process.exit(build.status ?? 1);

/* The stack runs in its own process group so the whole group can be stopped at the
 * end: Postgres, the Auth server, PostgREST and the gateway are its children. */
const stack = spawn(process.execPath, ['scripts/auth-stack-test.mjs', '--stack-only'], {
    cwd: sourceDir,
    stdio: ['ignore', 'inherit', 'inherit'],
    detached: true,
});
let stopped = false;
const stopStack = () => {
    if (stopped) return;
    stopped = true;
    try { process.kill(-stack.pid, 'SIGTERM'); } catch { /* already gone */ }
};
process.on('exit', stopStack);

const deadline = Date.now() + 240_000;
let fixture = null;
while (Date.now() < deadline) {
    if (stack.exitCode !== null) break;
    if (existsSync(accountsFile)) {
        try {
            const parsed = JSON.parse(await readFile(accountsFile, 'utf8'));
            if (parsed?.accounts?.a?.userId && parsed?.accounts?.b?.userId) { fixture = parsed; break; }
        } catch { /* still being written */ }
    }
    await new Promise((r) => setTimeout(r, 500));
}
if (!fixture) {
    console.error('# the stack did not come up: no accounts fixture was written');
    stopStack();
    process.exit(1);
}
console.log(`# stack ${fixture.url}, accounts a and b created by the Auth server`);

const site = await startServer({ root: repoRoot });
console.log(`# site ${site.url}`);

const playwright = path.join(sourceDir, 'node_modules', '.bin', 'playwright');
/* Spawned, not run to completion in this process: the stack and the site live here,
   and a blocking call would leave them unable to answer while the browser loads. */
const run = spawn(playwright, [
    'test',
    'tests/sync-two-device.spec.ts',
    'tests/sync-outbox-reopen.spec.ts',
    'tests/sync-two-device-food.spec.ts',
    'tests/lane-l-set-undo-two-device.spec.ts',
    'tests/lane-l-edit-two-device.spec.ts',
], {
    cwd: sourceDir,
    stdio: 'inherit',
    env: {
        ...process.env,
        LOAD_BASE_URL: site.url,
        LOAD_STACK_URL: fixture.url,
        LOAD_STACK_ANON_KEY: fixture.anonKey,
        LOAD_STACK_ACCOUNTS: accountsFile,
        LOAD_SYNC_DATABASE_URL: fixture.databaseUrl,
        /* The two-device specs are kept out of the default run (they need the stack
           this script starts), so the script that does start them has to say so.
           Without this, `npm run test:e2e:sync` on its own reports "No tests found". */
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
stopStack();
process.exit(status);
