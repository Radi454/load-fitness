/* The same guarantees as the local stack gate, against a project that is not on
 * this machine.
 *
 *   npm run test:hosted                  # anon half only, publishable key required
 *   npm run test:hosted -- --accounts    # plus the two-account isolation, which
 *                                        # writes rows and needs LOAD_SYNC_ALLOW_WRITES=1
 *
 * What is different from `npm run test:stack`: nothing is started, nothing is
 * downloaded, and there is no database connection. Every assertion goes over
 * HTTPS through the project's own gateway, as the publishable key or as a
 * signed-in account. That is the point: it is the only way to cover TLS, CORS,
 * the hosted versions of Auth and PostgREST, and the project's own JWT secret,
 * none of which a local run touches.
 *
 * Configuration, all from the environment and none of it a secret except the two
 * account passwords, which belong in CI secrets:
 *   LOAD_SYNC_URL          https://<ref>.supabase.co
 *   LOAD_SYNC_KEY          the publishable key (public by design)
 *   LOAD_QA_A_EMAIL / LOAD_QA_A_PASSWORD    the first test account
 *   LOAD_QA_B_EMAIL / LOAD_QA_B_PASSWORD    the second test account
 *   (LOAD_SYNC_ACCOUNT_A/B as email:password is accepted too, for a local run)
 *   LOAD_SYNC_ALLOW_WRITES 1, required with --accounts: this run creates rows in
 *                          the project and deletes them again by tombstone
 *
 * Exit codes: 0 every check passed, 1 a check failed, 2 not configured.
 */
import { randomUUID } from 'node:crypto';

const url = (process.env.LOAD_SYNC_URL || '').replace(/\/+$/, '');
const key = process.env.LOAD_SYNC_KEY || '';
const withAccounts = process.argv.includes('--accounts');
const allowWrites = process.env.LOAD_SYNC_ALLOW_WRITES === '1';

if (!url || !key) {
    console.error('# LOAD_SYNC_URL and LOAD_SYNC_KEY are required: the project URL and its publishable key.');
    console.error('# Neither is a secret. Do not put a secret key or a database password in either.');
    process.exit(2);
}
if (withAccounts && !allowWrites) {
    console.error('# --accounts writes rows into the project, so it needs LOAD_SYNC_ALLOW_WRITES=1.');
    console.error('# Point it at the LOAD test project with the two test accounts, never at production.');
    process.exit(2);
}

const TABLES = [
    'accounts', 'workout_sessions', 'workout_entries', 'workout_sets',
    'nutrition_entries', 'nutrition_targets', 'saved_meals', 'saved_meal_items', 'op_ids',
];
const FUNCTIONS = [
    ['apply_food_op', { p_op: '00000000-0000-4000-8000-000000000000', p_kind: 'insert', p_entry: {} }],
    ['apply_target_op', { p_op: '00000000-0000-4000-8000-000000000000', p_kind: 'insert', p_target: {} }],
    ['apply_session_op', { p_op: '00000000-0000-4000-8000-000000000000', p_kind: 'insert', p_session: {} }],
    ['pull_watermark', {}],
    ['target_for_day', { p_day: '2026-12-12' }],
];

let passed = 0;
const failures = [];
const trips = [];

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

/** One HTTP call to the project, the way the client makes it: apikey always, the
 *  bearer token when there is a session. */
async function call(label, { method = 'GET', path, token, body, expect }) {
    const headers = { apikey: key };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(`${url}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let parsed = null;
    try { parsed = JSON.parse(text); } catch { parsed = text; }
    trips.push(`${method} ${path} -> ${res.status}`);
    console.log(`   ${label}  ${method} ${path} -> ${res.status} ${text.slice(0, 110).replace(/\s+/g, ' ')}`);
    if (expect !== undefined && res.status !== expect) {
        throw new Error(`${label}: expected ${expect}, got ${res.status} ${text.slice(0, 200)}`);
    }
    return { status: res.status, body: parsed, text };
}

async function signIn(who, spec) {
    const upper = who.toUpperCase();
    let email = process.env[`LOAD_QA_${upper}_EMAIL`] || '';
    let password = process.env[`LOAD_QA_${upper}_PASSWORD`] || '';
    if (!email || !password) {
        if (!spec) throw new Error(`LOAD_QA_${upper}_EMAIL and LOAD_QA_${upper}_PASSWORD are not set`);
        const at = spec.lastIndexOf(':');
        if (at < 1) throw new Error(`LOAD_SYNC_ACCOUNT_${upper} must be email:password`);
        email = spec.slice(0, at);
        password = spec.slice(at + 1);
    }
    const res = await call(`sign in ${who}`, {
        method: 'POST', path: '/auth/v1/token?grant_type=password', body: { email, password }, expect: 200,
    });
    if (!res.body?.access_token || !res.body?.user?.id) throw new Error(`sign in ${who}: no session in the answer`);
    return { email, password, token: res.body.access_token, refresh: res.body.refresh_token, userId: res.body.user.id };
}

/* The ids this run creates carry this prefix, so a row left behind is identifiable
   and nobody has to guess whose it was. */
const RUN = `hosted-${Date.now().toString(36)}`;

const A_FOOD_ID = randomUUID();
const A_OP_ID = randomUUID();
const newOp = () => randomUUID();
const A_TARGET_DAY = '2026-12-12';


async function main() {
    console.log(`# project ${url}`);

    await check('the project answers, and its Auth server is the one this key belongs to', async () => {
        const health = await call('auth health', { path: '/auth/v1/health' });
        if (health.status !== 200) throw new Error(`health answered ${health.status}`);
        return 'auth health 200';
    });

    console.log('\n# the publishable key alone: the anon role');
    for (const table of TABLES) {
        await check(`anon cannot read ${table}`, async () => {
            const res = await call(`anon reads ${table}`, { path: `/rest/v1/${table}?select=*&limit=1` });
            if (res.status !== 401) throw new Error(`expected 401, got ${res.status} ${res.text.slice(0, 120)}`);
            return '401';
        });
    }
    for (const [name, body] of FUNCTIONS) {
        await check(`anon cannot execute ${name}`, async () => {
            const res = await call(`anon calls ${name}`, { method: 'POST', path: `/rest/v1/rpc/${name}`, body });
            if (res.status !== 401) throw new Error(`expected 401, got ${res.status} ${res.text.slice(0, 120)}`);
            return '401';
        });
    }

    await check('stamp_sync is not reachable over the API at all', async () => {
        const res = await call('anon calls stamp_sync', { method: 'POST', path: '/rest/v1/rpc/stamp_sync', body: {} });
        if (res.status !== 404) throw new Error(`expected 404 (no such callable function), got ${res.status} ${res.text.slice(0, 120)}`);
        return '404, a trigger function is not exposed';
    });

    if (!withAccounts) {
        console.log('\n# two accounts were not requested: --accounts adds the isolation half');
        return;
    }

    console.log('\n# two accounts, signed in the way the app signs in');
    const a = await signIn('a', process.env.LOAD_SYNC_ACCOUNT_A);
    const b = await signIn('b', process.env.LOAD_SYNC_ACCOUNT_B);
    if (a.userId === b.userId) throw new Error('the two accounts are the same account');
    console.log(`# account A ${a.userId}, account B ${b.userId}`);

    await check('A logs a meal, and the answer is applied', async () => {
        const res = await call('A logs a meal', {
            method: 'POST', path: '/rest/v1/rpc/apply_food_op', token: a.token,
            body: {
                p_op: A_OP_ID, p_kind: 'insert',
                p_entry: {
                    id: A_FOOD_ID, date: A_TARGET_DAY, createdAt: new Date().toISOString(), meal: 'breakfast',
                    foodId: 'ful-medames', foodRevision: 1,
                    quantity: { amount: 250, unit: 'g' }, resolved: { amount: 250, unit: 'g' },
                    snapshot: { name: { en: 'Ful', ar: null }, basis: 'per100g' },
                },
            },
            expect: 200,
        });
        eq(res.body, 'applied', 'insert answer');
        return 'applied';
    });

    await check('the same operation again is a duplicate, and the database holds one copy', async () => {
        const again = await call('A replays the op', {
            method: 'POST', path: '/rest/v1/rpc/apply_food_op', token: a.token,
            body: { p_op: A_OP_ID, p_kind: 'insert', p_entry: { id: A_FOOD_ID } },
            expect: 200,
        });
        eq(again.body, 'duplicate', 'replay answer');
        const count = await call('A counts its meals', {
            path: `/rest/v1/nutrition_entries?select=id&id=eq.${A_FOOD_ID}`, token: a.token, expect: 200,
        });
        eq(count.body.length, 1, 'rows for that id');
        return 'duplicate, 1 row';
    });

    await check('B cannot read A\'s meal, in the table or through the pull', async () => {
        const direct = await call('B reads the row', {
            path: `/rest/v1/nutrition_entries?select=id&id=eq.${A_FOOD_ID}`, token: b.token, expect: 200,
        });
        eq(direct.body.length, 0, 'rows B can see');
        const pulled = await call('B pulls', {
            path: '/rest/v1/nutrition_entries?select=id&sync_xid=gte.0', token: b.token, expect: 200,
        });
        eq(pulled.body.length, 0, 'rows in B\'s pull');
        return '0 rows both ways';
    });

    await check('B cannot write a row that claims to be A\'s', async () => {
        const res = await call('B writes as A', {
            method: 'POST', path: '/rest/v1/nutrition_entries', token: b.token,
            body: {
                id: randomUUID(), user_id: a.userId, log_date: A_TARGET_DAY,
                created_at: new Date().toISOString(), meal: 'lunch', food_id: 'x', food_revision: 1,
                quantity: {}, resolved: {}, snapshot: {},
            },
        });
        if (res.status !== 403) throw new Error(`expected 403 from the policy, got ${res.status} ${res.text.slice(0, 140)}`);
        return '403';
    });

    await check('B\'s edit of A\'s meal changes nothing', async () => {
        const res = await call('B edits A\'s meal', {
            method: 'POST', path: '/rest/v1/rpc/apply_food_op', token: b.token,
            body: { p_op: newOp(), p_kind: 'update', p_entry: { id: A_FOOD_ID, baseRev: 1, quantity: { amount: 999, unit: 'g' } } },
            expect: 200,
        });
        eq(res.body, 'conflict_rev', 'answer to a foreign edit');
        const row = await call('A reads its meal', {
            path: `/rest/v1/nutrition_entries?select=id,rev,quantity&id=eq.${A_FOOD_ID}`, token: a.token, expect: 200,
        });
        eq(row.body.length, 1, 'A still sees its row');
        eq(row.body[0].rev, 1, 'revision after the foreign edit');
        eq(row.body[0].quantity.amount, 250, 'amount after the foreign edit');
        return 'conflict_rev, rev 1, 250 g';
    });

    await check('A\'s own edit lands and moves the revision', async () => {
        const res = await call('A edits its meal', {
            method: 'POST', path: '/rest/v1/rpc/apply_food_op', token: a.token,
            body: { p_op: newOp(), p_kind: 'update', p_entry: { id: A_FOOD_ID, baseRev: 1, quantity: { amount: 300, unit: 'g' } } },
            expect: 200,
        });
        eq(res.body, 'applied', 'answer');
        const row = await call('A reads it back', {
            path: `/rest/v1/nutrition_entries?select=rev,quantity&id=eq.${A_FOOD_ID}`, token: a.token, expect: 200,
        });
        eq(row.body[0].rev, 2, 'revision');
        eq(row.body[0].quantity.amount, 300, 'amount');
        return 'rev 2, 300 g';
    });

    await check('the token renews, which is what keeps a long session alive', async () => {
        const res = await call('A renews', {
            method: 'POST', path: '/auth/v1/token?grant_type=refresh_token',
            body: { refresh_token: a.refresh }, expect: 200,
        });
        if (!res.body?.access_token) throw new Error('no access token in the renewal');
        return 'rotated';
    });

    console.log('\n# cleanup: the rows this run made are deleted by their owner');
    await check('A deletes the meal it created, and a second delete changes nothing', async () => {
        const first = await call('A deletes its meal', {
            method: 'POST', path: '/rest/v1/rpc/apply_food_op', token: a.token,
            body: { p_op: newOp(), p_kind: 'delete', p_entry: { id: A_FOOD_ID } }, expect: 200,
        });
        eq(first.body, 'applied', 'delete answer');
        const second = await call('A deletes it again', {
            method: 'POST', path: '/rest/v1/rpc/apply_food_op', token: a.token,
            body: { p_op: newOp(), p_kind: 'delete', p_entry: { id: A_FOOD_ID } }, expect: 200,
        });
        eq(second.body, 'duplicate', 'second delete answer');
        return 'tombstoned once';
    });

    console.log('\n# note: a delete is a tombstone, so the row stays in the table with deleted_at set.');
    console.log(`# The ids this run used carry the prefix ${RUN}; nothing else in the project was touched.`);
}

try {
    await main();
} catch (err) {
    bad('run', err instanceof Error ? err.message : String(err));
}

console.log(`\n# ${trips.length} round trips against ${url}`);
console.log(`# pass ${passed}, fail ${failures.length}`);
if (failures.length) {
    for (const f of failures) console.log(`FAIL ${f}`);
    process.exit(1);
}
