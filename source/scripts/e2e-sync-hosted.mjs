/* The two-device acceptance run against a project that is not on this machine.
 *
 *   LOAD_SYNC_URL=https://<ref>.supabase.co \
 *   LOAD_SYNC_KEY=<publishable key> \
 *   LOAD_QA_A_EMAIL=... LOAD_QA_A_PASSWORD=... [LOAD_QA_A_USER_ID=...] \
 *   LOAD_QA_B_EMAIL=... LOAD_QA_B_PASSWORD=... [LOAD_QA_B_USER_ID=...] \
 *   npm run test:e2e:sync:hosted
 *
 * LOAD_SYNC_ACCOUNT_A/B as email:password is also accepted, which is what a local run
 * against the stand-in stack uses. The user id is optional: when it is not supplied
 * this script signs the account in to learn it, which also proves the password works.
 *
 * What is different from `npm run test:e2e:sync`: nothing is started but the static
 * site, no database connection is opened, and the specs run in LOAD_SYNC_API_ONLY
 * mode, where every read of the server goes through the project's API as the
 * signed-in account instead of through psql. That is what makes a hosted run
 * possible without the project's database password, which nobody should hand out.
 *
 * Two accounts have to exist on the project already, and they are test accounts:
 * this run writes rows into the project as them and deletes them again.
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { rmSync } from 'node:fs';
import path from 'node:path';
import { startServer } from './serve.mjs';

const sourceDir = path.resolve(import.meta.dirname, '..');
const repoRoot = path.resolve(sourceDir, '..');

const url = (process.env.LOAD_SYNC_URL || '').replace(/\/+$/, '');
const key = process.env.LOAD_SYNC_KEY || '';
/** One account's credentials, from the hosted QA environment's own variable names,
 *  or from the composite form a local run uses. */
function credentials(who) {
    const upper = who.toUpperCase();
    const email = process.env[`LOAD_QA_${upper}_EMAIL`] || '';
    const password = process.env[`LOAD_QA_${upper}_PASSWORD`] || '';
    const userId = process.env[`LOAD_QA_${upper}_USER_ID`] || '';
    if (email && password) return { email, password, userId: userId || null };
    const composite = process.env[`LOAD_SYNC_ACCOUNT_${upper}`] || '';
    const at = composite.lastIndexOf(':');
    if (at > 0) return { email: composite.slice(0, at), password: composite.slice(at + 1), userId: null };
    return null;
}

const accountA = credentials('a');
const accountB = credentials('b');

const missing = [
    !url && 'LOAD_SYNC_URL (vars.LOAD_STACK_URL)',
    !key && 'LOAD_SYNC_KEY (vars.LOAD_STACK_ANON_KEY)',
    !accountA && 'LOAD_QA_A_EMAIL and LOAD_QA_A_PASSWORD',
    !accountB && 'LOAD_QA_B_EMAIL and LOAD_QA_B_PASSWORD',
].filter(Boolean);
if (missing.length) {
    console.error(`# the hosted run needs ${missing.join(', ')}`);
    console.error('# The URL and the publishable key are public. The two account passwords belong in CI secrets.');
    process.exit(2);
}

/** Sign in the way the app signs in. The id it answers with is checked against the
 *  configured one when there is one, so a variable that points at the wrong account
 *  fails here rather than making the isolation checks prove nothing. */
async function signIn(who, account) {
    const res = await fetch(`${url}/auth/v1/token?grant_type=password`, {
        method: 'POST',
        headers: { apikey: key, 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: account.email, password: account.password }),
    });
    const body = await res.json().catch(() => null);
    if (!body?.access_token || !body?.user?.id) {
        console.error(`# could not sign in account ${who}: ${res.status} ${JSON.stringify(body).slice(0, 200)}`);
        process.exit(2);
    }
    if (account.userId && account.userId !== body.user.id) {
        console.error(`# account ${who} signed in as ${body.user.id}, but its configured user id is ${account.userId}`);
        process.exit(2);
    }
    return { email: account.email, password: account.password, userId: body.user.id };
}

const signedA = await signIn('a', accountA);
const signedB = await signIn('b', accountB);
if (signedA.userId === signedB.userId) {
    console.error('# the two accounts are the same account: this run would prove nothing about isolation');
    process.exit(2);
}
console.log(`# project ${url}`);
console.log(`# account A ${signedA.userId}, account B ${signedB.userId}`);

/* The same fixture shape the local runner writes, so the specs read it unchanged. */
const fixtureDir = path.join(sourceDir, '.tmp', 'hosted');
await mkdir(fixtureDir, { recursive: true });
const accountsFile = path.join(fixtureDir, 'accounts.json');
/* 0600 and never printed: it carries the two test passwords, and the file exists only
   for the length of this run. */
await writeFile(accountsFile, JSON.stringify({ url, anonKey: key, accounts: { a: signedA, b: signedB } }), { mode: 0o600 });
const removeFixture = async () => {
    try { await rm(accountsFile, { force: true }); } catch { /* already gone */ }
};
process.on('exit', () => { try { rmSync(accountsFile, { force: true }); } catch { /* already gone */ } });

const build = spawnSync(process.execPath, ['scripts/build.mjs'], { cwd: sourceDir, stdio: 'inherit' });
if (build.status !== 0) process.exit(build.status ?? 1);

const site = await startServer({ root: repoRoot });
console.log(`# site ${site.url}`);

const playwright = path.join(sourceDir, 'node_modules', '.bin', 'playwright');
const specs = [
    'tests/sync-two-device.spec.ts',
    'tests/sync-outbox-reopen.spec.ts',
    'tests/sync-two-device-food.spec.ts',
    'tests/sync-open-workout-screen.spec.ts',
    'tests/sync-account-switch-isolation.spec.ts',
    'tests/sync-account-switch-signed-out-meal.spec.ts',
    'tests/sync-account-switch-sessions-pull.spec.ts',
    'tests/sync-account-switch-signout-flush.spec.ts',
    'tests/sync-two-tabs-one-profile.spec.ts',
    'tests/sync-hydration-account-switch.spec.ts',
    'tests/sync-restore-account-switch.spec.ts',
];

/* A named file that yields no test is a hole in this suite, not a detail: Playwright
   drops an unmatched path without a word as long as another path matches. */
/* One environment for both spawns, as in the local two-device script: listing loads
 * every spec file, and a spec file refuses to load unless the run is configured, so
 * a listing with a narrower env threw at import before it listed anything. */
const hostedEnv = (extra = {}) => ({
    ...process.env,
    LOAD_STACK_URL: url,
    LOAD_STACK_ANON_KEY: key,
    LOAD_STACK_ACCOUNTS: accountsFile,
    LOAD_SYNC_HOSTED: '1',
    LOAD_SYNC_API_ONLY: '1',
    LOAD_SYNC_SPECS: '1',
    ...extra,
});

const listing = spawnSync(playwright, ['test', '--list', ...specs], {
    cwd: sourceDir, encoding: 'utf8', env: hostedEnv(),
});
const listed = `${listing.stdout ?? ''}${listing.stderr ?? ''}`;
if (listing.status !== 0) {
    console.error(`# could not list the named specs (exit ${listing.status}):\n${listed.trim()}`);
    await site.close();
    process.exit(listing.status ?? 1);
}
const silent = specs.filter((file) => !listed.includes(`${path.basename(file)}:`));
if (silent.length) {
    console.error(`# named spec files that yield no tests: ${silent.join(', ')}`);
    await site.close();
    process.exit(1);
}

const run = spawn(playwright, ['test', ...specs], {
    cwd: sourceDir,
    stdio: 'inherit',
    env: hostedEnv({ LOAD_BASE_URL: site.url }),
});

const status = await new Promise((resolve) => {
    run.on('exit', (code, signal) => resolve(code ?? (signal ? 1 : 0)));
    run.on('error', (err) => {
        console.error(err.message);
        resolve(1);
    });
});

await site.close();
await removeFixture();
process.exit(status);
