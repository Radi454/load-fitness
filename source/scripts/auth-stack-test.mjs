/* The real stack: Supabase Auth, PostgREST and Postgres, two synthetic accounts,
 * and the isolation proof asked for on 11 December 2026.
 *
 * What runs here is not a stub:
 *
 *   Postgres 17        a real server (the embedded-postgres binaries), a real
 *                      database, the migrations in supabase/migrations applied
 *                      to it byte for byte.
 *   Supabase Auth      the real server (supabase/auth, the GoTrue release
 *                      binary), which creates its own auth schema and issues the
 *                      tokens. Nothing here mints a user token for the app.
 *   PostgREST          the real server (postgrest release binary) in front of
 *                      the same database, with the project's JWT secret, so a
 *                      request carries a token the way it will in production.
 *   the gateway        thirty lines of proxy that map /auth/v1 and /rest/v1 onto
 *                      those two servers, which is the rewrite Kong does in a
 *                      Supabase project. This is the one piece that is not the
 *                      vendor's own.
 *
 * What is shimmed: auth.uid(), auth.jwt() and auth.role(). A hosted project gets
 * those from the platform's bootstrap; supabase/local/platform-auth-functions.sql
 * carries the platform's own definitions. auth.users is not shimmed: the real
 * Auth server owns it.
 *
 * Not available here: Docker, and therefore `supabase start`. This script is what
 * runs the same three components without it. `supabase/config.toml` is untouched.
 *
 * Usage
 *   node scripts/auth-stack-test.mjs              # use binaries already on disk
 *   node scripts/auth-stack-test.mjs --download    # fetch them into .tmp/stack first
 *   node scripts/auth-stack-test.mjs --keep        # leave the servers up afterwards
 *
 * Binaries, from the environment or the default paths under .tmp/stack:
 *   LOAD_STACK_PG_BIN          directory holding initdb, postgres (embedded-postgres linux-x64)
 *   LOAD_STACK_AUTH_BIN        the supabase/auth binary
 *   LOAD_STACK_AUTH_MIGRATIONS directory holding the Auth server's migrations
 *   LOAD_STACK_POSTGREST_BIN   the postgrest binary
 *
 * Exit codes: 0 every check passed, 1 a check failed, 2 the stack is not available.
 */
import { spawn } from 'node:child_process';
import { createHash, createHmac } from 'node:crypto';
import { createServer } from 'node:http';
import { connect } from 'node:net';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from 'pg';
import { build } from 'esbuild';

const here = dirname(fileURLToPath(import.meta.url));
const sourceDir = resolve(here, '..');
const repoRoot = resolve(sourceDir, '..');
const stackDir = join(sourceDir, '.tmp', 'stack');
const keep = process.argv.includes('--keep');
/* The servers and two real accounts, without the assertions: what the two-device
   browser specs run against. */
const stackOnly = process.argv.includes('--stack-only');
const download = process.argv.includes('--download');

const JWT_SECRET = 'load-local-test-secret-0123456789abcdef';
const PASSWORD_A = 'load-test-a-password-2026';
const PASSWORD_B = 'load-test-b-password-2026';
const EMAIL_A = 'load-test-a@example.test';
const EMAIL_B = 'load-test-b@example.test';

/* ---------------- output ---------------- */

let passed = 0;
const failures = [];

function ok(name, detail = '') {
    passed += 1;
    console.log(`ok ${name}${detail ? `: ${detail}` : ''}`);
}

function bad(name, detail) {
    failures.push(`${name}: ${detail}`);
    console.log(`not ok ${name}: ${detail}`);
}

async function check(name, fn) {
    try {
        const detail = await fn();
        ok(name, typeof detail === 'string' ? detail : '');
    } catch (err) {
        bad(name, err instanceof Error ? err.message : String(err));
    }
}

function eq(actual, expected, what) {
    const a = JSON.stringify(actual);
    const e = JSON.stringify(expected);
    if (a !== e) throw new Error(`${what}: expected ${e}, got ${a}`);
}

/* ---------------- binaries ---------------- */

const bin = {
    pg: process.env.LOAD_STACK_PG_BIN || join(stackDir, 'pg', 'native', 'bin'),
    auth: process.env.LOAD_STACK_AUTH_BIN || join(stackDir, 'auth'),
    migrations: process.env.LOAD_STACK_AUTH_MIGRATIONS || join(stackDir, 'migrations'),
    postgrest: process.env.LOAD_STACK_POSTGREST_BIN || join(stackDir, 'postgrest'),
};

function missingBinaries() {
    const missing = [];
    if (!existsSync(join(bin.pg, 'initdb'))) missing.push(`Postgres binaries (initdb) at ${bin.pg} [LOAD_STACK_PG_BIN]`);
    if (!existsSync(bin.auth)) missing.push(`the Auth server at ${bin.auth} [LOAD_STACK_AUTH_BIN]`);
    if (!existsSync(bin.migrations)) missing.push(`the Auth server's migrations at ${bin.migrations} [LOAD_STACK_AUTH_MIGRATIONS]`);
    if (!existsSync(bin.postgrest)) missing.push(`PostgREST at ${bin.postgrest} [LOAD_STACK_POSTGREST_BIN]`);
    return missing;
}

async function sh(cmd, args, options = {}) {
    return new Promise((resolveRun, reject) => {
        const child = spawn(cmd, args, { ...options, stdio: ['ignore', 'pipe', 'pipe'] });
        let out = '';
        let err = '';
        child.stdout.on('data', (d) => { out += d; });
        child.stderr.on('data', (d) => { err += d; });
        child.on('error', reject);
        child.on('close', (code) => (code === 0 ? resolveRun(out) : reject(new Error(`${cmd} exited ${code}: ${err || out}`))));
    });
}

/** Fetches the three components into .tmp/stack. Only with --download, and only when they are missing. */
async function downloadStack() {
    await mkdir(stackDir, { recursive: true });
    const missing = missingBinaries();
    if (!missing.length) return;
    console.log(`# fetching the stack into ${stackDir}`);
    if (!existsSync(join(bin.pg, 'initdb'))) {
        const version = '17.12.0-beta.19';
        const tgz = join(stackDir, 'pg.tgz');
        await sh('npm', ['pack', `@embedded-postgres/linux-x64@${version}`, '--pack-destination', stackDir]);
        await rm(tgz, { force: true });
        const packed = (await readdir(stackDir)).find((n) => n.startsWith('embedded-postgres-linux-x64-') && n.endsWith('.tgz'));
        if (!packed) throw new Error('npm pack produced no tarball for the Postgres binaries');
        await mkdir(join(stackDir, 'pg'), { recursive: true });
        await sh('tar', ['-xzf', join(stackDir, packed), '-C', join(stackDir, 'pg'), '--strip-components=1']);
        /* The package ships the libraries under versioned names and creates the
           sonames the loader looks for in a postinstall step. Do the same. */
        const links = JSON.parse(await readFile(join(stackDir, 'pg', 'native', 'pg-symlinks.json'), 'utf8'));
        for (const link of links) {
            const at = join(stackDir, 'pg', link.target);
            if (!existsSync(at)) await symlink(link.source.split('/').pop(), at);
        }
    }
    if (!existsSync(bin.auth) || !existsSync(bin.migrations)) {
        const version = 'v2.199.0';
        await sh('curl', ['-sSL', '-o', join(stackDir, 'auth.tgz'), `https://github.com/supabase/auth/releases/download/${version}/auth-${version}-x86.tar.gz`]);
        await sh('tar', ['-xzf', join(stackDir, 'auth.tgz'), '-C', stackDir]);
        await sh('curl', ['-sSL', '-o', join(stackDir, 'auth-src.tgz'), `https://github.com/supabase/auth/archive/refs/tags/${version}.tar.gz`]);
        await sh('tar', ['-xzf', join(stackDir, 'auth-src.tgz'), '-C', stackDir]);
        const src = (await readdir(stackDir)).find((n) => /^auth-\d/.test(n));
        if (!src) throw new Error('the Auth source tarball did not unpack');
        bin.migrations = join(stackDir, src, 'migrations');
    }
    if (!existsSync(bin.postgrest)) {
        await sh('curl', ['-sSL', '-o', join(stackDir, 'postgrest.tar.xz'), 'https://github.com/PostgREST/postgrest/releases/download/v16.8/postgrest-v16.8-linux-static-x86-64.tar.xz']);
        await sh('tar', ['-xJf', join(stackDir, 'postgrest.tar.xz'), '-C', stackDir]);
    }
    const still = missingBinaries();
    if (still.length) throw new Error(`the stack is still incomplete: ${still.join('; ')}`);
}

/* ---------------- servers ---------------- */

const servers = [];

/* Ports for every server this run starts, asked for together.
 *
 * Asking one at a time hands out the same number twice: the kernel reuses the
 * ephemeral port the previous socket has just released. On a CI runner that put
 * the Auth server and PostgREST on one port, PostgREST exited because it could
 * not bind, and the gateway answered every /rest/v1 call with the Auth server's
 * own 404 - which read as a broken RPC rather than two servers fighting over a
 * number. The sockets stay open until all of the ports are known, so no number
 * can be handed out twice.
 */
function freePorts(count) {
    return new Promise((resolvePorts, reject) => {
        const open = [];
        const ports = [];
        const fail = (err) => {
            for (const srv of open) srv.close();
            reject(err);
        };
        const next = () => {
            const srv = createServer();
            open.push(srv);
            srv.on('error', fail);
            srv.listen(0, '127.0.0.1', () => {
                ports.push(srv.address().port);
                if (ports.length < count) return next();
                let closing = open.length;
                for (const held of open) held.close(() => { closing -= 1; if (closing === 0) resolvePorts(ports); });
            });
        };
        next();
    });
}

function waitForPort(port, timeoutMs = 30_000) {
    const deadline = Date.now() + timeoutMs;
    return new Promise((resolveWait, reject) => {
        const attempt = () => {
            const socket = connect(port, '127.0.0.1');
            socket.once('connect', () => { socket.destroy(); resolveWait(); });
            socket.once('error', () => {
                socket.destroy();
                if (Date.now() > deadline) reject(new Error(`nothing listening on 127.0.0.1:${port} after ${timeoutMs}ms`));
                else setTimeout(attempt, 200);
            });
        };
        attempt();
    });
}

/* Postgres opens its port before it will answer a query: while it is starting it
 * accepts the connection and answers "the database system is starting up", then
 * closes it. Waiting for the port alone let the suite connect into that window,
 * which is how a CI run failed in test:stack before the Google test ran. This waits
 * for a real query, with a bound, and fails with the last thing Postgres said. */
async function waitForPostgres(connectionString, logPath, timeoutMs = 60_000) {
    const deadline = Date.now() + timeoutMs;
    let last = '';
    for (;;) {
        const probe = new Client({ connectionString });
        try {
            await probe.connect();
            await probe.query('select 1');
            await probe.end();
            return;
        } catch (err) {
            last = err instanceof Error ? err.message : String(err);
            try { await probe.end(); } catch { /* the connection never opened */ }
            if (Date.now() > deadline) {
                throw new Error(
                    `Postgres did not answer a query within ${timeoutMs}ms: ${last} (its log is ${logPath})`,
                );
            }
            await new Promise((r) => setTimeout(r, 250));
        }
    }
}

async function start(name, command, args, env, port, logName) {
    const logPath = join(stackDir, `${logName}.log`);
    const out = await import('node:fs').then((fs) => fs.openSync(logPath, 'w'));
    const child = spawn(command, args, { env: { ...process.env, ...env }, stdio: ['ignore', out, out] });
    servers.push({ name, child, logPath });
    /* A server that dies before it answers is a failed run, named as such. Waiting
       only for the port cannot tell the two apart when something else already
       listens there, and the run then fails much later with a 404 that says
       nothing about the process that never started. */
    const listening = waitForPort(port).then(() => 'up');
    listening.catch(() => undefined);
    const died = new Promise((resolveDied) => {
        child.on('exit', (code) => {
            if (code !== 0 && code !== null) console.log(`# ${name} exited with ${code}; see ${logPath}`);
            resolveDied('dead');
        });
    });
    if (await Promise.race([listening, died]) === 'dead') {
        let tail = '';
        try {
            tail = (await readFile(logPath, 'utf8')).trim().split('\n').slice(-6).join('\n');
        } catch { /* the log is best effort: the exit is the failure */ }
        throw new Error(`${name} exited before it answered on 127.0.0.1:${port}${tail ? `\n${tail}` : ''}`);
    }
    return child;
}

/* ---------------- tokens ---------------- */

const b64 = (value) => Buffer.from(value).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** A token signed with the project's secret. Used only to present an *expired*
 *  token, which is what PostgREST sees an hour after a real sign-in. */
function signToken(payload) {
    const head = b64(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
    const body = b64(JSON.stringify(payload));
    const mac = createHmac('sha256', JWT_SECRET).update(`${head}.${body}`).digest('base64')
        .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    return `${head}.${body}.${mac}`;
}

const anonKey = signToken({ role: 'anon', iss: 'supabase', iat: 1_700_000_000, exp: 2_000_000_000 });

/* ---------------- the HTTP calls the report quotes ---------------- */

const trips = [];

async function call(label, { method = 'GET', path, token, body, expect }) {
    const headers = { apikey: anonKey };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(`http://127.0.0.1:${gatewayPort}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let parsed = null;
    try { parsed = JSON.parse(text); } catch { parsed = text; }
    const line = `${label}  ${method} ${path} -> ${res.status} ${text.slice(0, 120).replace(/\s+/g, ' ')}`;
    trips.push(line);
    console.log(`   ${line}`);
    if (expect !== undefined && res.status !== expect) {
        throw new Error(`${label}: expected ${expect}, got ${res.status} ${text.slice(0, 200)}`);
    }
    return { status: res.status, body: parsed, text };
}

/* ---------------- the run ---------------- */

let gatewayPort;
let pg;
let url;

async function main() {
    const missing = missingBinaries();
    if (missing.length) {
        if (download) {
            await downloadStack();
        } else {
            console.error('# the stack is not available in this environment:');
            for (const m of missing) console.error(`#   missing ${m}`);
            console.error('#');
            console.error('# What a stub can prove and cannot prove:');
            console.error('#   can      the policies and grants as SQL: who may read, write and create a row,');
            console.error('#            checked with the role and the JWT claim a request carries.');
            console.error('#   cannot   that the Auth server issues and refreshes the token the policies read,');
            console.error('#            that PostgREST presents that token to the database, or that a real');
            console.error('#            HTTP round trip is refused rather than answered by a stand-in.');
            console.error('# Run with --download to fetch Postgres, the Auth server and PostgREST into .tmp/stack.');
            process.exit(2);
        }
    }

    await mkdir(stackDir, { recursive: true });
    const dataDir = join(stackDir, 'data');
    await rm(dataDir, { recursive: true, force: true });

    const [pgPort, authPort, restPort, gatewayFree] = await freePorts(4);
    gatewayPort = gatewayFree;
    url = `http://127.0.0.1:${gatewayPort}`;
    console.log(`# Postgres ${pgPort}, Auth ${authPort}, PostgREST ${restPort}, gateway ${url}`);

    /* 1. a real Postgres, a real database, the roles a Supabase project has. */
    const pgEnv = { LD_LIBRARY_PATH: join(bin.pg, '..', 'lib') };
    await sh(join(bin.pg, 'initdb'), ['-D', dataDir, '-U', 'postgres', '--auth=trust', '-E', 'UTF8'], { env: { ...process.env, ...pgEnv } });
    await start('postgres', join(bin.pg, 'postgres'), ['-D', dataDir, '-p', String(pgPort), '-c', 'listen_addresses=127.0.0.1', '-k', '/tmp'], pgEnv, pgPort, 'postgres');

    /* The port is open before the server will answer: wait for a query, not a socket. */
    await waitForPostgres(`postgres://postgres@127.0.0.1:${pgPort}/postgres`, join(stackDir, 'postgres.log'));

    pg = new Client({ connectionString: `postgres://postgres@127.0.0.1:${pgPort}/postgres` });
    await pg.connect();
    await pg.query('create role anon nologin noinherit');
    await pg.query('create role authenticated nologin noinherit');
    await pg.query('create role service_role nologin noinherit bypassrls');
    await pg.query("create role authenticator login password 'postgres' noinherit");
    await pg.query('grant anon, authenticated, service_role to authenticator');
    /* On its own: CREATE DATABASE cannot run inside the transaction a multi-statement
       query is wrapped in. */
    await pg.query('create database load owner postgres');
    await pg.end();
    pg = new Client({ connectionString: `postgres://postgres@127.0.0.1:${pgPort}/load` });
    await pg.connect();
    await pg.query('create schema if not exists auth authorization postgres');

    /* 2. the real Auth server: it runs its own migrations and owns auth.users. */
    await start('auth', bin.auth, [], {
        GOTRUE_DB_DRIVER: 'postgres',
        DATABASE_URL: `postgres://postgres@127.0.0.1:${pgPort}/load?sslmode=disable&search_path=auth`,
        GOTRUE_DB_MIGRATIONS_PATH: bin.migrations,
        GOTRUE_API_HOST: '127.0.0.1',
        PORT: String(authPort),
        GOTRUE_SITE_URL: 'http://127.0.0.1:8080',
        API_EXTERNAL_URL: `http://127.0.0.1:${gatewayPort}`,
        GOTRUE_JWT_SECRET: JWT_SECRET,
        GOTRUE_JWT_EXP: '3600',
        GOTRUE_JWT_AUD: 'authenticated',
        /* The role a new account gets, which is the role the policies grant to. The
           vendor's own example.env sets it the same way. */
        GOTRUE_JWT_DEFAULT_GROUP_NAME: 'authenticated',
        GOTRUE_JWT_ADMIN_ROLES: 'service_role',
        GOTRUE_MAILER_AUTOCONFIRM: 'true',
        /* A refresh token is spent when it is used, as it is on a hosted project. */
        GOTRUE_SECURITY_REFRESH_TOKEN_ROTATION_ENABLED: 'true',
        GOTRUE_SECURITY_REFRESH_TOKEN_REUSE_INTERVAL: '0',
        GOTRUE_SMTP_ADMIN_EMAIL: 'admin@example.test',
        GOTRUE_DISABLE_SIGNUP: 'false',
        GOTRUE_EXTERNAL_EMAIL_ENABLED: 'true',
        GOTRUE_URI_ALLOW_LIST: 'http://127.0.0.1:8080',
        /* Opt-in, and off by default so the isolation run is unchanged: a stand-in
           identity provider, for the Google sign-in suite. The provider is Keycloak's
           because it is the one the Auth server lets a project point at its own URL;
           Google's endpoints are compiled in. What is being proven is the Auth
           server's own side (the flow state, the PKCE challenge, the code, the
           allow list), and that is the same machinery for every provider. */
        ...(process.env.LOAD_STACK_OAUTH_URL ? {
            GOTRUE_EXTERNAL_KEYCLOAK_ENABLED: 'true',
            GOTRUE_EXTERNAL_KEYCLOAK_CLIENT_ID: process.env.LOAD_STACK_OAUTH_CLIENT_ID || 'load-test-client',
            GOTRUE_EXTERNAL_KEYCLOAK_SECRET: process.env.LOAD_STACK_OAUTH_CLIENT_SECRET || 'load-test-client-secret',
            GOTRUE_EXTERNAL_KEYCLOAK_URL: process.env.LOAD_STACK_OAUTH_URL,
            GOTRUE_EXTERNAL_KEYCLOAK_REDIRECT_URI: `${url}/auth/v1/callback`,
            /* The two entries the project needs for GitHub Pages: the release
               directory exactly, and every preview build's directory through one
               globstar. Proving these is the point of the suite. */
            GOTRUE_URI_ALLOW_LIST: [
                'http://127.0.0.1:8080',
                'https://radi454.github.io/load-fitness/',
                'https://radi454.github.io/load-fitness-preview/**',
            ].join(','),
        } : {}),
        GOTRUE_LOG_LEVEL: 'error',
    }, authPort, 'auth');
    const authTables = await pg.query("select count(*)::int c from information_schema.tables where table_schema = 'auth' and table_name in ('users', 'sessions', 'refresh_tokens')");
    console.log(`# Auth server up; auth schema tables present: ${authTables.rows[0].c}/3`);

    /* 3. the platform functions, then the migrations this repository owns. */
    await pg.query(await readFile(join(repoRoot, 'supabase', 'local', 'platform-auth-functions.sql'), 'utf8'));
    const migrations = (await readdir(join(repoRoot, 'supabase', 'migrations'))).filter((n) => n.endsWith('.sql')).sort();
    for (const name of migrations) {
        await pg.query(await readFile(join(repoRoot, 'supabase', 'migrations', name), 'utf8'));
        console.log(`# applied supabase/migrations/${name}`);
    }

    /* 4. the real PostgREST, and the gateway in front of both servers. */
    await start('postgrest', bin.postgrest, [], {
        PGRST_DB_URI: `postgres://authenticator:postgres@127.0.0.1:${pgPort}/load`,
        PGRST_DB_SCHEMAS: 'public',
        PGRST_DB_ANON_ROLE: 'anon',
        PGRST_JWT_SECRET: JWT_SECRET,
        PGRST_SERVER_HOST: '127.0.0.1',
        PGRST_SERVER_PORT: String(restPort),
        PGRST_LOG_LEVEL: 'error',
    }, restPort, 'postgrest');
    /* The gateway is its own process, so a run left up (--keep) keeps answering. */
    await start('gateway', process.execPath, [join(here, 'stack-gateway.mjs'), '--port', String(gatewayPort), '--auth', String(authPort), '--rest', String(restPort), '--anon', anonKey], {}, gatewayPort, 'gateway');
    /* The ports of a run that is left up, so a browser or a second shell can be
       pointed at the same servers. */
    /* `anonKey` and `email` are this run's fixtures, written out so a browser
       driven by hand (or by a screenshot script) can set a device up the way a
       person would. Neither is a secret: the key is generated for this run from the
       test secret, and the account is created by this run. */
    await writeFile(join(stackDir, 'servers.json'), JSON.stringify({
        gateway: gatewayPort, auth: authPort, rest: restPort, postgres: pgPort, url, anonKey, email: EMAIL_A,
    }, null, 2));

    /* 5. two synthetic accounts, created by the real Auth server. */
    console.log('\n# two synthetic accounts, created through the Auth server');
    const signupA = await call('sign up A', { method: 'POST', path: '/auth/v1/signup', body: { email: EMAIL_A, password: PASSWORD_A }, expect: 200 });
    const signupB = await call('sign up B', { method: 'POST', path: '/auth/v1/signup', body: { email: EMAIL_B, password: PASSWORD_B }, expect: 200 });
    const idA = signupA.body.user.id;
    const idB = signupB.body.user.id;
    /* What a browser needs to sign in the way a person does: the gateway, the
       publishable key, two accounts the Auth server really created, and the
       database the assertions read. Nothing here is a session; the specs get
       theirs by signing in through the app. */
    await writeFile(join(stackDir, 'accounts.json'), JSON.stringify({
        url,
        anonKey,
        databaseUrl: `postgres://postgres@127.0.0.1:${pgPort}/load`,
        accounts: {
            a: { email: EMAIL_A, password: PASSWORD_A, userId: idA },
            b: { email: EMAIL_B, password: PASSWORD_B, userId: idB },
        },
    }, null, 2));
    if (stackOnly) {
        console.log(`# stack only: ${url}, accounts in ${join(stackDir, 'accounts.json')}`);
        await new Promise(() => { /* until the process that started us stops us */ });
    }
    console.log(`# account A ${idA}, account B ${idB}`);
    if (!idA || !idB || idA === idB) throw new Error('the Auth server did not create two distinct accounts');

    console.log('\n# signing in with a password, the way the app does');
    const loginA = await call('sign in A', { method: 'POST', path: '/auth/v1/token?grant_type=password', body: { email: EMAIL_A, password: PASSWORD_A }, expect: 200 });
    const loginB = await call('sign in B', { method: 'POST', path: '/auth/v1/token?grant_type=password', body: { email: EMAIL_B, password: PASSWORD_B }, expect: 200 });
    let tokenA = loginA.body.access_token;
    let tokenB = loginB.body.access_token;
    await call('wrong password', { method: 'POST', path: '/auth/v1/token?grant_type=password', body: { email: EMAIL_A, password: 'not-it' }, expect: 400 });

    const claims = JSON.parse(Buffer.from(tokenA.split('.')[1], 'base64').toString('utf8'));
    await check('the access token carries the account, the role the policies test, and an expiry', async () => {
        eq(claims.sub, idA, 'sub');
        eq(claims.role, 'authenticated', 'role');
        if (!(claims.exp > claims.iat)) throw new Error('the token has no life');
        return `sub=${claims.sub.slice(0, 8)} role=${claims.role} exp-iat=${claims.exp - claims.iat}s`;
    });

    /* 6. the round trips. */
    console.log('\n# the write paths, each through the function the client calls');
    const entryA = 'aaaaaaaa-0000-4000-8000-0000000000a1';
    const sessionA = 'aaaaaaaa-0000-4000-8000-0000000000b1';
    const foodOp = 'ffffffff-0000-4000-8000-0000000000a1';
    const applied = await call('A logs a food entry', {
        method: 'POST', path: '/rest/v1/rpc/apply_food_op', token: tokenA, expect: 200,
        body: { p_op: foodOp, p_kind: 'insert', p_entry: { id: entryA, date: '2026-12-11', createdAt: '2026-12-11T08:00:00Z', meal: 'lunch', foodId: 'koshari', foodRevision: 1, quantity: { n: 1 }, resolved: { kcal: 620 }, snapshot: { name: 'Koshari' } } },
    });
    eq(applied.body, 'applied', 'the food entry was applied');

    const sessionBody = {
        id: sessionA, name: 'Push', startedAt: 1765400000000, endedAt: 1765403600000, planId: 'p3', planDay: 1,
        entries: [{ id: 'aaaaaaaa-0000-4000-8000-0000000000c1', exerciseId: 'bench-press', position: 0, targetLow: 8, targetHigh: 12, rest: 120, active: 40,
            sets: [{ id: 'aaaaaaaa-0000-4000-8000-0000000000d1', position: 0, reps: 8, weight: 60, rir: 2, kind: 'work', done: true, loggedAt: 1765400001000 }] }],
    };
    const sessionApplied = await call('A uploads a finished session', {
        method: 'POST', path: '/rest/v1/rpc/apply_session_op', token: tokenA, expect: 200,
        body: { p_op: 'ffffffff-0000-4000-8000-0000000000b1', p_kind: 'insert', p_session: sessionBody },
    });
    eq(sessionApplied.body, 'applied', 'the session was applied');

    const targetA = await call('A sets a calorie goal', {
        method: 'POST', path: '/rest/v1/rpc/apply_target_op', token: tokenA, expect: 200,
        body: { p_op: 'ffffffff-0000-4000-8000-0000000000c1', p_kind: 'insert', p_target: { date: '2026-12-11', kcal: 2400, protein: 180, carb: 240, fat: 70 } },
    });
    eq(targetA.body, 'applied', 'the goal was applied');

    /* 7. isolation: B neither reads nor writes A's rows, table by table. */
    console.log('\n# isolation, table by table: B against A\'s rows');
    const tables = {
        accounts: {
            key: `user_id=eq.${idA}`,
            select: `select=user_id&user_id=eq.${idA}`,
            asA: { user_id: idA },
        },
        workout_sessions: {
            key: `id=eq.${sessionA}`,
            select: `select=id&id=eq.${sessionA}`,
            asA: { id: 'bbbbbbbb-0000-4000-8000-000000000011', user_id: idA, name: 'B as A', started_at: 1765400000000 },
        },
        workout_entries: {
            key: 'id=eq.aaaaaaaa-0000-4000-8000-0000000000c1',
            select: 'select=id&id=eq.aaaaaaaa-0000-4000-8000-0000000000c1',
            asA: { id: 'bbbbbbbb-0000-4000-8000-000000000012', user_id: idA, session_id: sessionA, exercise_id: 'row', position: 9 },
        },
        workout_sets: {
            key: 'id=eq.aaaaaaaa-0000-4000-8000-0000000000d1',
            select: 'select=id&id=eq.aaaaaaaa-0000-4000-8000-0000000000d1',
            asA: { id: 'bbbbbbbb-0000-4000-8000-000000000013', user_id: idA, entry_id: 'aaaaaaaa-0000-4000-8000-0000000000c1', position: 9, reps: 1, logged_at: 1765400000000 },
        },
        nutrition_entries: {
            key: `id=eq.${entryA}`,
            select: `select=id&id=eq.${entryA}`,
            asA: { id: 'bbbbbbbb-0000-4000-8000-000000000014', user_id: idA, log_date: '2026-12-11', created_at: '2026-12-11T12:00:00Z', meal: 'snack', food_id: 'b', food_revision: 1, quantity: {}, resolved: {}, snapshot: {} },
        },
        nutrition_targets: {
            key: `user_id=eq.${idA}&effective_date=eq.2026-12-11`,
            select: `select=user_id&user_id=eq.${idA}`,
            asA: { user_id: idA, effective_date: '2026-12-12', kcal: 1 },
        },
        saved_meals: {
            key: `user_id=eq.${idA}`,
            select: `select=id&user_id=eq.${idA}`,
            asA: { id: 'bbbbbbbb-0000-4000-8000-000000000015', user_id: idA, name: 'B as A', created_at: '2026-12-11T12:00:00Z' },
        },
        saved_meal_items: {
            key: `user_id=eq.${idA}`,
            select: `select=id&user_id=eq.${idA}`,
            asA: { id: 'bbbbbbbb-0000-4000-8000-000000000016', user_id: idA, meal_id: 'aaaaaaaa-0000-4000-8000-0000000000e1', position: 9, food_id: 'b', food_revision: 1, quantity: {}, resolved: {}, snapshot: {} },
        },
        op_ids: {
            key: `user_id=eq.${idA}`,
            select: `select=op_id&user_id=eq.${idA}`,
            asA: { user_id: idA, op_id: 'bbbbbbbb-0000-4000-8000-000000000017', kind: 'insert' },
        },
    };

    /* A needs a row in the tables the app does not write yet, so that "B reads
       nothing" is a statement about a row that exists rather than about an empty
       table. These go in as A, through the same gateway. */
    const extra = [
        ['saved_meals', { id: 'aaaaaaaa-0000-4000-8000-0000000000e1', name: 'Breakfast', created_at: '2026-12-11T07:00:00Z' }],
        ['saved_meal_items', { id: 'aaaaaaaa-0000-4000-8000-0000000000e2', meal_id: 'aaaaaaaa-0000-4000-8000-0000000000e1', position: 0, food_id: 'ful-medames', food_revision: 1, quantity: {}, resolved: {}, snapshot: {} }],
        ['accounts', { user_id: idA, settings: {} }],
    ];
    for (const [table, row] of extra) {
        await call(`A writes ${table}`, {
            method: 'POST', path: `/rest/v1/${table}`, token: tokenA, expect: 201,
            body: { ...row, user_id: idA }, 
        });
    }

    for (const [table, spec] of Object.entries(tables)) {
        await check(`${table}: B reads none of A's rows`, async () => {
            const res = await call(`B reads ${table}`, { path: `/rest/v1/${table}?${spec.select}`, token: tokenB, expect: 200 });
            eq(res.body.length, 0, 'rows returned to B');
            return '0 rows';
        });
        await check(`${table}: B cannot change A's rows`, async () => {
            const before = await call(`A counts ${table}`, { path: `/rest/v1/${table}?${spec.select}`, token: tokenA, expect: 200 });
            /* Since 13 December 2026 a synced table has no DELETE privilege and no
               delete policy, so this is refused outright (403) instead of matching
               nothing (204). Either answer means B changed nothing, which is what
               this check is about. op_ids keeps its privilege, so it answers 204. */
            const res = await call(`B deletes ${table}`, { method: 'DELETE', path: `/rest/v1/${table}?${spec.key}`, token: tokenB });
            if (res.status !== 204 && res.status !== 403) {
                throw new Error(`B deletes ${table}: expected 204 or a refusal, got ${res.status} ${res.text.slice(0, 120)}`);
            }
            const after = await call(`A still reads ${table}`, { path: `/rest/v1/${table}?${spec.select}`, token: tokenA, expect: 200 });
            eq(after.body.length, before.body.length, `A's rows survived B's delete (B got ${res.status})`);
            return `${before.body.length} row(s) intact after B's delete`;
        });
        await check(`${table}: B cannot create a row for A`, async () => {
            const res = await call(`B writes ${table} as A`, {
                method: 'POST', path: `/rest/v1/${table}`, token: tokenB,
                body: spec.asA,
            });
            if (res.status !== 403) throw new Error(`expected the policy to refuse with 403, got ${res.status} ${res.text.slice(0, 120)}`);
            const after = await call(`A reads ${table} again`, { path: `/rest/v1/${table}?${spec.select}`, token: tokenA, expect: 200 });
            return `refused 403 by the policy, ${after.body.length} row(s) for A`;
        });
        await check(`${table}: anon reads nothing and writes nothing`, async () => {
            const read = await call(`anon reads ${table}`, { path: `/rest/v1/${table}?${spec.select}`, token: anonKey });
            const write = await call(`anon writes ${table}`, { method: 'POST', path: `/rest/v1/${table}`, token: anonKey, body: { user_id: idA } });
            if (read.status < 400 && (read.body || []).length) throw new Error('anon read a row');
            if (write.status < 400) throw new Error('anon wrote a row');
            return `read ${read.status}, write ${write.status}`;
        });
    }

    await check('an unauthenticated caller cannot reach the write functions or the watermark', async () => {
        const rpc = await call('anon calls apply_food_op', {
            method: 'POST', path: '/rest/v1/rpc/apply_food_op', token: anonKey,
            body: { p_op: 'cccccccc-0000-4000-8000-000000000001', p_kind: 'delete', p_entry: { id: entryA } },
        });
        if (rpc.status < 400) throw new Error(`anon reached the write function (${rpc.status})`);
        const watermark = await call('anon asks for the watermark', { method: 'POST', path: '/rest/v1/rpc/pull_watermark', token: anonKey });
        if (watermark.status < 400) throw new Error(`anon read the watermark (${watermark.status})`);
        const after = await call("A's entry after anon's attempts", { path: `/rest/v1/nutrition_entries?select=id&id=eq.${entryA}`, token: tokenA, expect: 200 });
        eq(after.body.length, 1, "A's row");
        return `rpc ${rpc.status}, watermark ${watermark.status}, A untouched`;
    });

    /* 8. the pull: the query the client runs, as each account. */
    console.log('\n# the pull the client runs, as each account');
    await check("B's pull returns none of A's rows", async () => {
        const watermark = await call('B takes the watermark', { method: 'POST', path: '/rest/v1/rpc/pull_watermark', token: tokenB, expect: 200 });
        const cursor = String(watermark.body);
        if (!/^\d+$/.test(cursor)) throw new Error(`the watermark was not a number: ${JSON.stringify(watermark.body)}`);
        const counts = {};
        for (const table of ['workout_sessions', 'workout_entries', 'workout_sets', 'nutrition_entries', 'nutrition_targets']) {
            const res = await call(`B pulls ${table}`, { path: `/rest/v1/${table}?select=*&sync_xid=gte.0&sync_xid=lt.${cursor}&order=sync_xid.asc`, token: tokenB, expect: 200 });
            counts[table] = res.body.length;
            if (res.body.length) throw new Error(`${table} leaked ${res.body.length} row(s) to B`);
        }
        return `0 rows from every table (cursor ${cursor})`;
    });
    await check("A's pull returns A's own rows", async () => {
        const watermark = await call('A takes the watermark', { method: 'POST', path: '/rest/v1/rpc/pull_watermark', token: tokenA, expect: 200 });
        const res = await call('A pulls nutrition_entries', { path: `/rest/v1/nutrition_entries?select=*&sync_xid=gte.0&sync_xid=lt.${watermark.body}`, token: tokenA, expect: 200 });
        if (!res.body.length) throw new Error("A's own row did not come back");
        return `${res.body.length} row(s)`;
    });

    /* 9. B against A's rows through the write functions, which are the paths the
       client actually uses. */
    console.log('\n# B through the write functions, against A\'s rows');
    await check("B's update of A's food entry changes nothing and is answered conflict_rev", async () => {
        const res = await call("B updates A's entry", {
            method: 'POST', path: '/rest/v1/rpc/apply_food_op', token: tokenB, expect: 200,
            body: { p_op: 'ffffffff-0000-4000-8000-0000000000d1', p_kind: 'update', p_entry: { id: entryA, baseRev: 1, resolved: { kcal: 1 } } },
        });
        eq(res.body, 'conflict_rev', 'the answer to B');
        const mine = await call("A's entry is unchanged", { path: `/rest/v1/nutrition_entries?select=resolved,rev&id=eq.${entryA}`, token: tokenA, expect: 200 });
        eq(mine.body[0].resolved, { kcal: 620 }, "A's row");
        eq(mine.body[0].rev, 1, "A's revision");
        return 'refused, A untouched';
    });
    await check("B's delete of A's session changes nothing", async () => {
        const res = await call("B deletes A's session", {
            method: 'POST', path: '/rest/v1/rpc/apply_session_op', token: tokenB, expect: 200,
            body: { p_op: 'ffffffff-0000-4000-8000-0000000000e1', p_kind: 'delete', p_session: { id: sessionA } },
        });
        eq(res.body, 'duplicate', 'the answer to B');
        const mine = await call("A's session is still there", { path: `/rest/v1/workout_sessions?select=id,deleted_at&id=eq.${sessionA}`, token: tokenA, expect: 200 });
        eq(mine.body.length, 1, "A's session");
        eq(mine.body[0].deleted_at, null, 'deleted_at');
        return 'refused, A untouched';
    });
    await check("B's insert reusing A's row id writes nothing and says nothing about the id", async () => {
        const res = await call("B inserts A's entry id", {
            method: 'POST', path: '/rest/v1/rpc/apply_food_op', token: tokenB, expect: 200,
            body: { p_op: 'ffffffff-0000-4000-8000-0000000000f1', p_kind: 'insert', p_entry: { id: entryA, date: '2026-12-11', createdAt: '2026-12-11T09:00:00Z', meal: 'snack', foodId: 'x', foodRevision: 1, quantity: {}, resolved: {}, snapshot: {} } },
        });
        /* `duplicate` would confirm the id exists; the answer is the one an edit to
           somebody else's row gets. */
        eq(res.body, 'conflict_rev', 'the answer to B');
        const rows = await call('B reads back what it made', { path: `/rest/v1/nutrition_entries?select=id,user_id&id=eq.${entryA}`, token: tokenB, expect: 200 });
        eq(rows.body.length, 0, "B's own row");
        return 'nothing written, and the answer says nothing about the id';
    });
    await check("A retrying its own insert still gets duplicate, so the outbox still settles it", async () => {
        const res = await call('A retries its own insert', {
            method: 'POST', path: '/rest/v1/rpc/apply_food_op', token: tokenA, expect: 200,
            body: { p_op: 'ffffffff-0000-4000-8000-0000000000f2', p_kind: 'insert', p_entry: { id: entryA, date: '2026-12-11', createdAt: '2026-12-11T08:00:00Z', meal: 'lunch', foodId: 'koshari', foodRevision: 1, quantity: {}, resolved: { kcal: 620 }, snapshot: {} } },
        });
        eq(res.body, 'duplicate', 'the retry');
        return 'duplicate, unchanged row';
    });
    await check("B replaying A's op id lands as B's own operation and leaves A's alone", async () => {
        const res = await call("B replays A's op id", {
            method: 'POST', path: '/rest/v1/rpc/apply_food_op', token: tokenB, expect: 200,
            body: { p_op: foodOp, p_kind: 'insert', p_entry: { id: 'bbbbbbbb-0000-4000-8000-0000000000a2', date: '2026-12-11', createdAt: '2026-12-11T10:00:00Z', meal: 'snack', foodId: 'y', foodRevision: 1, quantity: {}, resolved: {}, snapshot: {} } },
        });
        eq(res.body, 'applied', 'the answer to B');
        const mine = await call("A's entry is unchanged", { path: `/rest/v1/nutrition_entries?select=id&id=eq.${entryA}`, token: tokenA, expect: 200 });
        eq(mine.body.length, 1, "A's row");
        return 'op ids are per account';
    });

    /* 10. the same account edits and deletes its own rows. */
    console.log('\n# the same account, on its own rows: an edit and a delete');
    await check('A edits its own food entry, then deletes it', async () => {
        const edit = await call('A edits its entry', {
            method: 'POST', path: '/rest/v1/rpc/apply_food_op', token: tokenA, expect: 200,
            body: { p_op: 'ffffffff-0000-4000-8000-0000000000a2', p_kind: 'update', p_entry: { id: entryA, baseRev: 1, resolved: { kcal: 700 }, meal: 'dinner' } },
        });
        eq(edit.body, 'applied', 'the edit');
        const after = await call('A reads its entry', { path: `/rest/v1/nutrition_entries?select=rev,resolved,meal&id=eq.${entryA}`, token: tokenA, expect: 200 });
        eq(after.body[0].rev, 2, 'the revision');
        eq(after.body[0].meal, 'dinner', 'the meal');

        const del = await call('A deletes its entry', {
            method: 'POST', path: '/rest/v1/rpc/apply_food_op', token: tokenA, expect: 200,
            body: { p_op: 'ffffffff-0000-4000-8000-0000000000a3', p_kind: 'delete', p_entry: { id: entryA } },
        });
        eq(del.body, 'applied', 'the delete');
        const gone = await call('A reads the tombstone', { path: `/rest/v1/nutrition_entries?select=rev,deleted_at&id=eq.${entryA}`, token: tokenA, expect: 200 });
        if (!gone.body[0].deleted_at) throw new Error('the delete did not leave a tombstone');
        eq(gone.body[0].rev, 3, 'the revision after the delete');
        return 'rev 1 -> 2 (edit) -> 3 (tombstone)';
    });
    await check('a delete of a food entry that is already gone answers duplicate, not applied', async () => {
        /* The check above deleted this entry, so this is the second delete. */
        const before = await call('A reads its tombstone', { path: `/rest/v1/nutrition_entries?select=rev,deleted_at&id=eq.${entryA}`, token: tokenA, expect: 200 });
        const res = await call('A deletes its entry again', {
            method: 'POST', path: '/rest/v1/rpc/apply_food_op', token: tokenA, expect: 200,
            body: { p_op: 'ffffffff-0000-4000-8000-0000000000f3', p_kind: 'delete', p_entry: { id: entryA } },
        });
        eq(res.body, 'duplicate', 'the second delete');
        const after = await call('A reads its tombstone again', { path: `/rest/v1/nutrition_entries?select=rev,deleted_at&id=eq.${entryA}`, token: tokenA, expect: 200 });
        eq(after.body[0].rev, before.body[0].rev, 'the revision after the second delete');
        return 'duplicate, and the tombstone did not move';
    });
    await check('A deletes its own session, and B still sees nothing', async () => {
        const del = await call('A deletes its session', {
            method: 'POST', path: '/rest/v1/rpc/apply_session_op', token: tokenA, expect: 200,
            body: { p_op: 'ffffffff-0000-4000-8000-0000000000b2', p_kind: 'delete', p_session: { id: sessionA } },
        });
        eq(del.body, 'applied', 'the delete');
        const tomb = await call('A reads the tombstone', { path: `/rest/v1/workout_sessions?select=deleted_at&id=eq.${sessionA}`, token: tokenA, expect: 200 });
        if (!tomb.body[0].deleted_at) throw new Error('no tombstone');
        const b = await call('B reads it', { path: `/rest/v1/workout_sessions?select=id&id=eq.${sessionA}`, token: tokenB, expect: 200 });
        eq(b.body.length, 0, "B's view");
        return 'tombstone for A, nothing for B';
    });
    await check('A edits and deletes its own goal', async () => {
        const edit = await call('A edits its goal', {
            method: 'POST', path: '/rest/v1/rpc/apply_target_op', token: tokenA, expect: 200,
            body: { p_op: 'ffffffff-0000-4000-8000-0000000000c2', p_kind: 'update', p_target: { date: '2026-12-11', baseRev: 1, kcal: 2300 } },
        });
        eq(edit.body, 'applied', 'the edit');
        const read = await call('A reads the goal for the day', { method: 'POST', path: '/rest/v1/rpc/target_for_day', token: tokenA, expect: 200, body: { p_day: '2026-12-11' } });
        eq(read.body[0].kcal, 2300, 'the goal in effect');
        eq(read.body[0].rev, 2, 'its revision');
        return 'rev 2, 2300 kcal in effect';
    });
    await check("B's goal for the same day is its own row, not A's", async () => {
        const write = await call('B sets its own goal', {
            method: 'POST', path: '/rest/v1/rpc/apply_target_op', token: tokenB, expect: 200,
            body: { p_op: 'ffffffff-0000-4000-8000-0000000000c3', p_kind: 'insert', p_target: { date: '2026-12-11', kcal: 1800 } },
        });
        eq(write.body, 'applied', 'the write');
        const mine = await call('B reads its goal', { method: 'POST', path: '/rest/v1/rpc/target_for_day', token: tokenB, expect: 200, body: { p_day: '2026-12-11' } });
        eq(mine.body[0].kcal, 1800, "B's goal");
        const a = await call("A's goal is still A's", { method: 'POST', path: '/rest/v1/rpc/target_for_day', token: tokenA, expect: 200, body: { p_day: '2026-12-11' } });
        eq(a.body[0].kcal, 2300, "A's goal");
        return 'two rows, one per account, on the same day';
    });

    /* 11. tokens: renewal, an expired token, and a spent refresh token. */
    console.log('\n# tokens: renewal, expiry, and a refresh token that was already spent');
    await check('a refresh rotates the token, an immediate replay is idempotent, and an older one is refused', async () => {
        const first = await call('A renews its session', { method: 'POST', path: '/auth/v1/token?grant_type=refresh_token', body: { refresh_token: loginA.body.refresh_token }, expect: 200 });
        /* The access token can come back byte-identical: a JWT is the same string for
           the same claims, and a renewal inside the same second has the same iat. The
           refresh token is what rotates. */
        if (!first.body.access_token) throw new Error('no access token in the answer');
        tokenA = first.body.access_token;
        const rotated = first.body.refresh_token;
        if (rotated === loginA.body.refresh_token) throw new Error('the refresh token was not rotated');

        /* The server tolerates the previous token being sent again, because a client
           can lose the answer to a renewal it did receive. It hands back the session
           that is already active rather than opening a second one, which is why the
           client renews single-flight (sync/auth.ts) and why a replay is harmless. */
        const replay = await call('the same refresh token is sent again', { method: 'POST', path: '/auth/v1/token?grant_type=refresh_token', body: { refresh_token: loginA.body.refresh_token }, expect: 200 });
        eq(replay.body.refresh_token, rotated, 'the active refresh token');

        const second = await call('A renews again', { method: 'POST', path: '/auth/v1/token?grant_type=refresh_token', body: { refresh_token: rotated }, expect: 200 });
        const old = await call('a refresh token two generations back is used', { method: 'POST', path: '/auth/v1/token?grant_type=refresh_token', body: { refresh_token: loginA.body.refresh_token } });
        if (old.status < 400) throw new Error('a superseded refresh token was accepted');
        return `rotated, replay answered with the active token, superseded one refused ${old.status}`;
    });
    await check('an expired access token is refused by PostgREST', async () => {
        const expired = signToken({ sub: idA, role: 'authenticated', aud: 'authenticated', exp: Math.floor(Date.now() / 1000) - 60, iat: Math.floor(Date.now() / 1000) - 3660 });
        const res = await call('A reads with an expired token', { path: `/rest/v1/nutrition_entries?select=id&id=eq.${entryA}`, token: expired });
        if (res.status !== 401) throw new Error(`expected 401, got ${res.status}`);
        return '401, and the client renews and retries once';
    });
    await check("B's token cannot be used to act as A", async () => {
        const res = await call("B writes a row claiming A's id", {
            method: 'POST', path: '/rest/v1/nutrition_entries', token: tokenB,
            body: { id: 'bbbbbbbb-0000-4000-8000-0000000000a3', user_id: idA, log_date: '2026-12-11', created_at: '2026-12-11T11:00:00Z', meal: 'snack', food_id: 'z', food_revision: 1, quantity: {}, resolved: {}, snapshot: {} },
        });
        if (res.status < 400) throw new Error(`the write was allowed (${res.status})`);
        return `refused ${res.status} by the policy, not by the function`;
    });

    /* 12. the shipped client, against the same servers. */
    console.log('\n# the shipped client, against the same servers');
    const clientBundle = join(stackDir, 'client.mjs');
    await build({
        stdin: {
            contents: `
                export * from './src/lib/sync/auth.ts';
                export { SyncClient, sessionUnit, mergePulled } from './src/lib/sync/app.ts';
                export { commitUnit, openLocalDb, readOutbox } from './src/lib/sync/local.ts';
            `,
            resolveDir: sourceDir,
            loader: 'ts',
        },
        outfile: clientBundle,
        bundle: true,
        platform: 'node',
        format: 'esm',
        target: ['node22'],
        logLevel: 'error',
        external: ['fake-indexeddb'],
    });
    const client = await import(`${clientBundle}?t=${Date.now()}`);
    const { IDBFactory } = await import('fake-indexeddb');

    const storageA = memoryStorage();
    const storageB = memoryStorage();
    const endpoint = { url, anonKey, env: 'local' };

    const signedA = await client.signIn(endpoint, { email: EMAIL_A, password: PASSWORD_A });
    const signedB = await client.signIn(endpoint, { email: EMAIL_B, password: PASSWORD_B });
    client.writeSession(storageA, signedA);
    client.writeSession(storageB, signedB);

    await check('the shipped client signs in through the real Auth server', async () => {
        eq(signedA.userId, idA, 'account A');
        eq(signedB.userId, idB, 'account B');
        if (signedA.expiresAt <= Date.now()) throw new Error('the session has no life');
        return `A ${signedA.userId.slice(0, 8)} until ${new Date(signedA.expiresAt).toISOString()}`;
    });

    await check('a reload reads the session back and syncs under it without a password', async () => {
        const reloaded = client.readSession(storageA);
        eq(reloaded?.userId, idA, 'the account after the reload');
        const tokens = client.createTokenSource({ endpoint, storage: storageA, userId: reloaded.userId });
        const cfg = { url, anonKey, token: reloaded.accessToken, userId: reloaded.userId, env: 'local' };
        const device = new client.SyncClient(cfg, new IDBFactory(), undefined, tokens);
        await device.open();
        const queued = await device.enqueueSession(finishedSession('dddddddd-0000-4000-8000-000000000001'));
        if (!queued) throw new Error('the finished session was not queued');
        const out = await device.syncNow();
        eq(out.auth, 'ok', 'the session state');
        eq(out.pushed, 1, 'operations the server took');
        eq(out.pending, 0, 'operations still waiting');
        return 'one session uploaded on a fresh client built from storage only';
    });

    await check("account B's client pulls nothing of account A's", async () => {
        const tokens = client.createTokenSource({ endpoint, storage: storageB, userId: signedB.userId });
        const cfg = { url, anonKey, token: signedB.accessToken, userId: signedB.userId, env: 'local' };
        const device = new client.SyncClient(cfg, new IDBFactory(), undefined, tokens);
        await device.open();
        const out = await device.syncNow();
        eq(out.auth, 'ok', 'the session state');
        eq(out.rows.length, 0, "rows B pulled (A's session is on the server)");
        const merged = client.mergePulled({ ...emptySnapshotShape(), sessions: [] }, out.rows);
        eq(merged.added, 0, "sessions B's screen gained");
        return '0 rows';
    });

    await check('a wrong publishable key does not lose the change: the pass reports the session and the queue keeps it', async () => {
        /* The first-setup typo. Every request carries the wrong key, so the 401 the
           write gets is answered by a renewal that the Auth server also refuses, and
           the pass reports the session as ended rather than a broken device. What
           matters for the person is that the change is still there: nothing is
           dropped, and signing in again with the right key sends it. */
        const storage = memoryStorage();
        const signed = await client.signIn(endpoint, { email: EMAIL_A, password: PASSWORD_A });
        client.writeSession(storage, signed);
        const factory = new IDBFactory();
        const wrongKey = 'wrong-publishable-key';
        const broken = new client.SyncClient(
            { url, anonKey: wrongKey, token: signed.accessToken, userId: signed.userId, env: 'local' },
            factory,
            undefined,
            client.createTokenSource({ endpoint: { url, anonKey: wrongKey, env: 'local' }, storage, userId: signed.userId }),
        );
        await broken.open();
        await broken.enqueueSession(finishedSession('dddddddd-0000-4000-8000-000000000003'));
        const out = await broken.syncNow();
        eq(out.pending, 1, 'the change is still queued');
        eq(out.failed, 0, 'nothing was thrown away');
        eq(out.auth, 'expired', 'the pass says the session could not be used');

        /* The key corrected, the person signs in again, and the change goes up. */
        const again = await client.signIn(endpoint, { email: EMAIL_A, password: PASSWORD_A });
        client.writeSession(storage, again);
        const fixed = new client.SyncClient(
            { url, anonKey, token: again.accessToken, userId: again.userId, env: 'local' },
            factory,
            undefined,
            client.createTokenSource({ endpoint, storage, userId: again.userId }),
        );
        await fixed.open();
        const after = await fixed.syncNow();
        eq(after.pushed, 1, 'the queued change the server took once the key was right');
        eq(after.pending, 0, 'what is left in the queue');
        return 'kept under the wrong key, sent after signing in again';
    });

    await check('an operation the function refuses is kept as failed, counted, and put back by one retry', async () => {
        /* The other refusal: the server is reachable and the session is fine, and the
           write function itself says no (here a 400 from a payload it cannot parse).
           The drain marks the operation failed and stops, and nothing sends it again,
           which is why the card has to count it and offer the retry. */
        const signed = await client.signIn(endpoint, { email: EMAIL_A, password: PASSWORD_A });
        const storage = memoryStorage();
        client.writeSession(storage, signed);
        const factory = new IDBFactory();
        const device = new client.SyncClient(
            { url, anonKey, token: signed.accessToken, userId: signed.userId, env: 'local' },
            factory,
            undefined,
            client.createTokenSource({ endpoint, storage, userId: signed.userId }),
        );
        await device.open();
        const db = await client.openLocalDb(factory, 'local', signed.userId);
        await client.commitUnit(db, {
            rows: [],
            ops: [{
                op_id: 'ffffffff-0000-4000-8000-0000000000e1',
                kind: 'insert',
                table: 'nutrition_entries',
                row_id: 'not-a-uuid',
                payload: { id: 'not-a-uuid', date: '2026-12-11', meal: 'lunch', foodId: 'x', foodRevision: 1, quantity: {}, resolved: {}, snapshot: {} },
                base_rev: null,
                created_at: Date.now(),
                attempts: 0,
                state: 'pending',
                last_error: null,
            }],
        });
        const out = await device.syncNow();
        eq(out.failed, 1, 'operations the server refused');
        eq(out.pending, 0, 'operations still queued');
        if (!out.error || !/400/.test(out.error)) throw new Error(`the refusal was not reported: ${out.error}`);
        eq((await client.readOutbox(db, 'failed')).length, 1, 'the refused operation is kept');

        eq(await device.retryFailed(), 1, 'operations requeued');
        const back = await client.readOutbox(db, 'pending');
        eq(back.length, 1, 'operations back in the queue');
        eq(back[0].op_id, 'ffffffff-0000-4000-8000-0000000000e1', 'the same op id, so a retry cannot apply twice');
        return 'refused with 400, kept, and requeued by one retry';
    });

    await check('a session the server ended is reported as expired, and the queue is kept', async () => {
        /* Signing out on the server spends the refresh token, which is exactly what
           a session that was revoked or signed out elsewhere looks like. */
        const doomed = await client.signIn(endpoint, { email: EMAIL_B, password: PASSWORD_B });
        await client.signOut(endpoint, doomed);
        const storage = memoryStorage();
        client.writeSession(storage, { ...doomed, expiresAt: Date.now() - 1000 });
        const tokens = client.createTokenSource({ endpoint, storage, userId: doomed.userId });
        const cfg = { url, anonKey, token: doomed.accessToken, userId: doomed.userId, env: 'local' };
        const device = new client.SyncClient(cfg, new IDBFactory(), undefined, tokens);
        await device.open();
        await device.enqueueSession(finishedSession('dddddddd-0000-4000-8000-000000000002'));
        const out = await device.syncNow();
        eq(out.auth, 'expired', 'the session state');
        eq(out.pending, 1, 'operations still waiting');
        eq(out.error, null, 'reported as a broken sync');
        eq(client.readSession(storage), null, 'the dead session is still on the device');
        return 'auth=expired, pending=1, session cleared';
    });

    /* 13. what the database itself says about the policies. */
    console.log('\n# what the database says: a policy and a forced row level security flag per table');
    await check('every synced table has row level security on and at least one policy', async () => {
        const res = await pg.query(`
            select c.relname as table, c.relrowsecurity as rls, c.relforcerowsecurity as forced,
                   (select count(*)::int from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname) as policies
              from pg_class c join pg_namespace n on n.oid = c.relnamespace
             where n.nspname = 'public' and c.relkind = 'r'
             order by 1`);
        const rows = res.rows;
        console.log(`   ${rows.map((r) => `${r.table}(rls=${r.rls},policies=${r.policies})`).join(' ')}`);
        const off = rows.filter((r) => !r.rls || r.policies === 0);
        if (off.length) throw new Error(`no row level security on ${off.map((r) => r.table).join(', ')}`);
        return `${rows.length} tables, all with a policy`;
    });

    /* Done. */
    console.log(`\n# ${trips.length} round trips against the real servers`);
    console.log(`# pass ${passed}, fail ${failures.length}`);
    if (failures.length) {
        for (const f of failures) console.log(`FAIL ${f}`);
    }
    await teardown();
    process.exit(failures.length ? 1 : 0);
}

function memoryStorage() {
    const map = new Map();
    return {
        getItem: (k) => map.get(k) ?? null,
        setItem: (k, v) => { map.set(k, v); },
        removeItem: (k) => { map.delete(k); },
    };
}

function finishedSession(id) {
    return {
        id,
        at: 1765400000000,
        end: 1765403600000,
        name: 'Push',
        entries: [{
            exId: 'bench-press',
            target: [8, 12],
            rest: 120,
            active: 40,
            sets: [{ reps: 8, weight: 60, rir: 2, at: 1765400001000, done: true, kind: 'work' }],
        }],
    };
}

function emptySnapshotShape() {
    return {
        settings: {}, templates: [], sessions: [], body: [], checkins: [], cardio: [], active: null,
        updatedAt: 0,
    };
}

async function teardown() {
    if (keep || stackOnly) {
        console.log(`# left running: ${servers.map((s) => s.name).join(', ')} (see ${stackDir}/*.log)`);
        return;
    }
    for (const { child, name } of [...servers].reverse()) {
        try {
            child.kill('SIGTERM');
        } catch {
            /* already gone */
        }
        if (name !== 'gateway') await new Promise((r) => setTimeout(r, 150));
    }
    if (pg) {
        try { await pg.end(); } catch { /* already closed */ }
    }
}

main().catch(async (err) => {
    console.error(`# the run stopped: ${err instanceof Error ? err.stack : String(err)}`);
    await teardown();
    process.exit(1);
});
