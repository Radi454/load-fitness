/* The two-device acceptance run.
 *
 * Starts the stack the auth-isolation job already stands up, and the built site,
 * then runs the two-device specs in Chrome. The stack is the real thing: the
 * supabase/auth server, PostgREST and PostgreSQL behind one gateway that answers
 * /auth/v1 and /rest/v1 on one origin, so a token the Auth server issues is the
 * token PostgREST verifies and the policies read. No Docker, no Supabase CLI.
 *
 *   npm run test:e2e:sync              the production build, the shared sync suite
 *   npm run test:e2e:sync:interval     the preview build, plus the interval suite
 *
 * The interval (Tabata) screen ships in the preview flavour only, so its two-device
 * spec cannot run against a production build: LOAD_SYNC_INTERVAL=1 builds the preview
 * flavour and adds that one spec to the list. Everything else about the run is the
 * same, because the thing being proved is the same: two browser contexts that share
 * nothing but the server.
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
import { SYNC_SPECS } from './sync-specs.mjs';

const sourceDir = path.resolve(import.meta.dirname, '..');
const repoRoot = path.resolve(sourceDir, '..');
const stackDir = path.join(sourceDir, '.tmp', 'stack');
const accountsFile = path.join(stackDir, 'accounts.json');

/* A previous run's fixture must not be mistaken for this one's. */
if (existsSync(accountsFile)) {
    const { rm } = await import('node:fs/promises');
    await rm(accountsFile);
}

const playwright = path.join(sourceDir, 'node_modules', '.bin', 'playwright');

/* The files this suite is. The set-undo and session-edit specs are the set-loss PR's
 * and are not in this tree yet: naming them here while they were absent is how the
 * suite came to read as coverage it did not have. The commit that lands them names
 * them again, and the check below is what makes a name here mean something. */
/* The suite this job runs, from the one place it is written down:
   scripts/sync-specs.mjs. The collection step in CI reads the same list, so what
   is counted and what is run cannot drift apart. */
/* The interval suite needs the preview flavour, which is the only build that carries
 * the interval screen (`npm run check:focus` keeps it out of production). */
const intervalRun = process.env.LOAD_SYNC_INTERVAL === '1';
const intervalSpec = 'tests/sync-two-device-interval.spec.ts';

/* One list or the other, never both: two of the shared specs are known to fail on a
 * preview build (the flavour carries the focus and interval screens), and a run that
 * packed them together reported those failures as if this suite had caused them. The
 * shared suite keeps running on the production build; this run is the interval spec. */
const specs = intervalRun ? [intervalSpec] : SYNC_SPECS;

const build = spawnSync(process.execPath, ['scripts/build.mjs', ...(intervalRun ? ['--preview'] : [])], { cwd: sourceDir, stdio: 'inherit' });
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

/* One environment for both spawns. Listing loads every spec file, and a spec file
 * refuses to load unless the run is configured, so a listing with a narrower env
 * threw at import and the job failed before it listed a single test. Handing the
 * same object to both spawns is what keeps them from drifting apart again. */
const syncEnv = (extra = {}) => ({
    ...process.env,
    LOAD_STACK_URL: fixture.url,
    LOAD_STACK_ANON_KEY: fixture.anonKey,
    LOAD_SYNC_DATABASE_URL: fixture.databaseUrl,
    /* The two-device specs are kept out of the default run (they need the stack
       this script starts), so the script that does start them has to say so.
       Without this, `npm run test:e2e:sync` on its own reports "No tests found". */
    LOAD_SYNC_SPECS: '1',
    /* The interval spec refuses to run unless the build it is pointed at carries the
       interval screen, so the run that builds the preview flavour says so here. */
    ...(intervalRun ? { LOAD_SYNC_INTERVAL: '1' } : {}),
    ...extra,
});

/* Playwright drops a path that matches no test without a word as long as some other
 * path matches, so a file that was renamed, never landed, or lost its last test would
 * leave this suite quietly smaller while its name still read as coverage. Ask
 * Playwright what each named file yields, and refuse to start if a named file yields
 * nothing. */
const listing = spawnSync(playwright, ['test', '--list', ...specs], {
    cwd: sourceDir,
    encoding: 'utf8',
    env: syncEnv(),
});
const listed = `${listing.stdout ?? ''}${listing.stderr ?? ''}`;
if (listing.status !== 0) {
    console.error(`# could not list the named specs (exit ${listing.status}):`);
    console.error(listed.trim());
    process.exit(listing.status ?? 1);
}
/* Playwright prints each listed test as `<path from testDir>:<line>:<column> › name`,
 * so the file is matched by its own name, not by the path this script typed. */
const silent = specs.filter((file) => !listed.includes(`${path.basename(file)}:`));
if (silent.length) {
    console.error(`# named spec files that yield no tests: ${silent.join(', ')}`);
    console.error('# Playwright drops a named path that matches nothing without a word, so this run refuses to start.');
    process.exit(1);
}
console.log(`# named specs: ${specs.length} files, every one yields at least one test`);

const site = await startServer({ root: repoRoot });
console.log(`# site ${site.url}`);

/* Spawned, not run to completion in this process: the stack and the site live here,
   and a blocking call would leave them unable to answer while the browser loads. */
const run = spawn(playwright, ['test', ...specs], {
    cwd: sourceDir,
    stdio: 'inherit',
    env: syncEnv({ LOAD_BASE_URL: site.url, LOAD_STACK_ACCOUNTS: accountsFile }),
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
