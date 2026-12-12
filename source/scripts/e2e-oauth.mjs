/* The Google sign-in run: a real Auth server, a stand-in identity provider, and the
 * two redirect allow-list entries the project needs for GitHub Pages.
 *
 *   npm run test:e2e:google
 *
 * Three things are checked here, and they are checked in this order because the
 * first two are about the server and the third needs a browser:
 *
 *   the allow list   the exact URL shape the app will ask a code to come back to
 *                    (https://radi454.github.io/load-fitness-preview/<sha>/) is
 *                    accepted by the Auth server, through one globstar entry, and
 *                    the code that lands there can be spent for a session. An
 *                    address outside the list is not accepted: the Auth server
 *                    sends the code to the Site URL instead.
 *   the browser      the six cases: a sign-in, a cancellation, a stale code, a
 *                    callback with no code, a reload, and two accounts with offline
 *                    work that has to survive the round trip.
 *
 * What is not Google: the provider's pages. Google's authorize page belongs to
 * Google, and the Auth server's Google provider has Google's endpoints compiled in.
 * The Auth server's own half (flow state, PKCE challenge, code, allow list) is the
 * same for every provider, and it is real here.
 *
 * What is not proven here and needs the person's own project: the Google client id
 * and secret in the provider configuration, and the two allow-list entries typed
 * into the hosted project. Neither is something this repository can do.
 */
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { startServer } from './serve.mjs';

const sourceDir = path.resolve(import.meta.dirname, '..');
const repoRoot = path.resolve(sourceDir, '..');
const stackDir = path.join(sourceDir, '.tmp', 'stack');
const accountsFile = path.join(stackDir, 'accounts.json');
const playwright = path.join(sourceDir, 'node_modules', '.bin', 'playwright');
const spec = process.env.LOAD_OAUTH_SPEC || 'tests/sync-google-signin.spec.ts';

/* The preview directory the check asks a code to land in. The default is a made-up
 * build; LOAD_OAUTH_PREVIEW points it at a build that is actually deployed, so the
 * check is about the address the person is standing on and not a shape alone. */
const PREVIEW = process.env.LOAD_OAUTH_PREVIEW || 'https://radi454.github.io/load-fitness-preview/17aa4d4/';
const RELEASE = 'https://radi454.github.io/load-fitness/';
const OUTSIDE = ['https://radi454.github.io/other-repo/', 'https://evil.example/steal'];

if (existsSync(accountsFile)) await rm(accountsFile);

/* ---------------- the stand-in provider ---------------- */

const stub = spawn(process.execPath, [path.join(sourceDir, 'scripts', 'oauth-idp-stub.mjs')], {
    cwd: sourceDir,
    stdio: ['ignore', 'pipe', 'inherit'],
});
const stubReady = new Promise((resolve, reject) => {
    let out = '';
    const timer = setTimeout(() => reject(new Error('the stand-in provider did not start')), 20_000);
    stub.stdout.on('data', (chunk) => {
        out += chunk;
        const line = out.split('\n').find((l) => l.trim().startsWith('{'));
        if (!line) return;
        clearTimeout(timer);
        resolve(JSON.parse(line));
    });
    stub.on('exit', (code) => reject(new Error(`the stand-in provider exited with ${code}`)));
});
const idp = await stubReady;
console.log(`# stand-in provider ${idp.url}`);

/* ---------------- the stack ---------------- */

const stack = spawn(process.execPath, ['scripts/auth-stack-test.mjs', '--stack-only'], {
    cwd: sourceDir,
    stdio: ['ignore', 'inherit', 'inherit'],
    detached: true,
    env: {
        ...process.env,
        LOAD_STACK_OAUTH_URL: idp.url,
        LOAD_STACK_OAUTH_CLIENT_ID: idp.clientId,
        LOAD_STACK_OAUTH_CLIENT_SECRET: idp.clientSecret,
    },
});
let stopped = false;
const stopAll = () => {
    if (!stopped) {
        stopped = true;
        try { process.kill(-stack.pid, 'SIGTERM'); } catch { /* already gone */ }
    }
    try { stub.kill('SIGTERM'); } catch { /* already gone */ }
};
process.on('exit', stopAll);

const deadline = Date.now() + 240_000;
let fixture = null;
while (Date.now() < deadline) {
    if (stack.exitCode !== null) break;
    if (existsSync(accountsFile)) {
        try {
            const parsed = JSON.parse(await readFile(accountsFile, 'utf8'));
            if (parsed?.url && parsed?.anonKey) { fixture = parsed; break; }
        } catch { /* still being written */ }
    }
    await new Promise((r) => setTimeout(r, 500));
}
if (!fixture) {
    console.error('# the stack did not come up: no accounts fixture was written');
    stopAll();
    process.exit(1);
}
console.log(`# stack ${fixture.url}`);

/* ---------------- the allow list, against the real Auth server ---------------- */

let passed = 0;
const failures = [];
const ok = (name, detail = '') => { passed += 1; console.log(`ok ${name}${detail ? `: ${detail}` : ''}`); };
const bad = (name, detail) => { failures.push(`${name}: ${detail}`); console.log(`not ok ${name}: ${detail}`); };

const b64url = (bytes) => Buffer.from(bytes).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const newVerifier = () => b64url(randomBytes(32));
const challengeFor = (verifier) => b64url(createHash('sha256').update(verifier).digest());

/** The whole first leg: the Auth server, the provider, and where the code lands. */
async function landCode(redirectTo) {
    const verifier = newVerifier();
    const query = new URLSearchParams({
        provider: 'keycloak',
        redirect_to: redirectTo,
        code_challenge: challengeFor(verifier),
        code_challenge_method: 's256',
    });
    const start = await fetch(`${fixture.url}/auth/v1/authorize?${query}`, { redirect: 'manual' });
    if (start.status !== 302) throw new Error(`authorize answered ${start.status}`);
    const consent = start.headers.get('location') ?? '';
    const consented = await fetch(consent, { redirect: 'manual' });
    if (consented.status !== 302) throw new Error(`the provider answered ${consented.status}`);
    const callback = consented.headers.get('location') ?? '';
    const finished = await fetch(callback, { redirect: 'manual' });
    if (finished.status !== 302) throw new Error(`the Auth server callback answered ${finished.status}`);
    const landed = finished.headers.get('location') ?? '';
    return { landed, verifier };
}

async function spend(landed, verifier) {
    const code = new URL(landed).searchParams.get('code');
    if (!code) throw new Error(`no code in ${landed}`);
    const res = await fetch(`${fixture.url}/auth/v1/token?grant_type=pkce`, {
        method: 'POST',
        headers: { apikey: fixture.anonKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({ auth_code: code, code_verifier: verifier }),
    });
    const body = await res.json();
    return { status: res.status, body };
}

for (const [name, redirectTo] of [['a preview build directory', PREVIEW], ['the release directory', RELEASE]]) {
    try {
        const { landed, verifier } = await landCode(redirectTo);
        const target = new URL(landed);
        if (`${target.origin}${target.pathname}` !== redirectTo) throw new Error(`the code landed at ${landed}`);
        const { status, body } = await spend(landed, verifier);
        if (status !== 200) throw new Error(`the code was refused: ${status} ${JSON.stringify(body).slice(0, 200)}`);
        if (!body?.user?.id) throw new Error('no session in the answer');
        ok(`the Auth server accepts ${name} and the code there buys a session`, `${redirectTo} → user ${String(body.user.id).slice(0, 8)}`);
    } catch (err) {
        bad(`the Auth server accepts ${name}`, err instanceof Error ? err.message : String(err));
    }
}

for (const outside of OUTSIDE) {
    try {
        const { landed } = await landCode(outside);
        if (landed.startsWith(outside)) throw new Error(`the code was sent to ${landed}`);
        ok('an address outside the allow list is not accepted', `${outside} → ${new URL(landed).origin}/ (the Site URL)`);
    } catch (err) {
        bad('an address outside the allow list is not accepted', `${outside}: ${err instanceof Error ? err.message : String(err)}`);
    }
}

/* A spent code is spent: the second offer is refused with the code the client reads
 * as "stale", which is the one the app turns into "expired, press it again". */
try {
    const { landed, verifier } = await landCode(PREVIEW);
    const first = await spend(landed, verifier);
    const second = await spend(landed, verifier);
    if (first.status !== 200) throw new Error(`the first offer was refused: ${first.status}`);
    if (second.status === 200) throw new Error('the second offer was accepted');
    const code = second.body?.error_code ?? second.body?.error ?? '';
    ok('a code is spent once', `second offer ${second.status} ${code}`);
} catch (err) {
    bad('a code is spent once', err instanceof Error ? err.message : String(err));
}

console.log(`\n# the allow list: pass ${passed}, fail ${failures.length}`);

/* The two halves can be run on their own, so a slow machine does not have to hold
 * the whole run in one shell: `--checks-only` is the server half, and a second
 * call with `--no-build` reuses the build. */
if (process.argv.includes('--checks-only')) {
    stopAll();
    process.exit(failures.length ? 1 : 0);
}

/* ---------------- the browser ---------------- */

if (!process.argv.includes('--no-build')) {
    const build = spawnSync(process.execPath, ['scripts/build.mjs'], { cwd: sourceDir, stdio: 'inherit' });
    if (build.status !== 0) {
        stopAll();
        process.exit(build.status ?? 1);
    }
}
const site = await startServer({ root: repoRoot });
console.log(`# site ${site.url}`);

/* Anything else on the command line goes to Playwright, so a single case can be run
 * on its own: `npm run test:e2e:google -- --no-build -g "^3\\."`. */
const passthrough = process.argv.slice(2).filter((a) => !a.startsWith('--checks-only') && !a.startsWith('--no-build'));
const run = spawn(playwright, ['test', spec, ...passthrough], {
    cwd: sourceDir,
    stdio: 'inherit',
    env: {
        ...process.env,
        LOAD_BASE_URL: site.url,
        LOAD_STACK_URL: fixture.url,
        LOAD_STACK_ANON_KEY: fixture.anonKey,
        LOAD_STACK_ACCOUNTS: accountsFile,
        LOAD_SYNC_DATABASE_URL: fixture.databaseUrl,
        LOAD_STACK_OAUTH_URL: idp.url,
        LOAD_SYNC_SPECS: '1',
    },
});

const status = await new Promise((resolve) => {
    run.on('exit', (code, signal) => resolve(code ?? (signal ? 1 : 0)));
    run.on('error', (err) => { console.error(err.message); resolve(1); });
});

await site.close();
stopAll();
if (failures.length) {
    console.error(`# ${failures.length} allow-list check(s) failed`);
    process.exit(1);
}
process.exit(status);
