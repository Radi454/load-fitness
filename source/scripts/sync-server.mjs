/* A stand-in for the Supabase API, for the two-device acceptance test.
 *
 * The app talks to Supabase the way PostgREST and GoTrue answer it: `/rest/v1/rpc/<fn>`
 * for a write function, `/rest/v1/<table>?sync_xid=gte.…&sync_xid=lt.…` for a pull
 * page, and a bearer token for the signed-in user. This file answers exactly that
 * much, against a plain Postgres, so the acceptance test needs no Docker and no
 * Supabase CLI. It is a test harness: it never ships, and it is not a security
 * boundary.
 *
 * Two things it does keep real, because the app's behaviour depends on them:
 * every request runs as `authenticated` with the user's id in
 * `request.jwt.claim.sub`, so row level security applies exactly as it will in
 * production; and every request is its own transaction, the way PostgREST runs one.
 *
 * What it deliberately does not do: sign-in (the bearer token is the user id),
 * CORS beyond what a test browser needs, and any table other than the eight in
 * the schema.
 */
import http from 'node:http';
import { Pool, types } from 'pg';
import { applySchema } from './db-schema.mjs';

/* PostgREST sends numeric and bigint as JSON numbers; pg hands them over as strings
   unless it is told otherwise, and the app reads `weight` and `sync_xid` as numbers. */
types.setTypeParser(1700, (v) => (v === null ? null : Number(v)));
types.setTypeParser(20, (v) => (v === null ? null : Number(v)));
/* PostgREST sends a `date` as the plain calendar day it stores ('2026-12-11'). pg
   turns it into a Date at local midnight, which JSON then writes as a UTC
   timestamp: the app would read that as the day before in any timezone east of
   Greenwich. A meal logged at 11pm must stay on the day it was logged, so the
   stand-in keeps the same shape the real API returns. */
types.setTypeParser(1082, (v) => v);

const RPC = {
    pull_watermark: { args: [], sql: 'select public.pull_watermark() as r' },
    apply_session_op: {
        args: ['p_op', 'p_kind', 'p_session'],
        sql: 'select public.apply_session_op(p_op => $1::uuid, p_kind => $2::text, p_session => $3::jsonb) as r',
    },
    apply_food_op: {
        args: ['p_op', 'p_kind', 'p_entry'],
        sql: 'select public.apply_food_op(p_op => $1::uuid, p_kind => $2::text, p_entry => $3::jsonb) as r',
    },
    apply_target_op: {
        args: ['p_op', 'p_kind', 'p_target'],
        sql: 'select public.apply_target_op(p_op => $1::uuid, p_kind => $2::text, p_target => $3::jsonb) as r',
    },
};

const TABLES = new Set([
    'accounts', 'workout_sessions', 'workout_entries', 'workout_sets',
    'nutrition_entries', 'nutrition_targets', 'saved_meals', 'saved_meal_items',
]);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FILTER = /^(gte|gt|lte|lt|eq)\.(.+)$/;

function readBody(req) {
    return new Promise((resolve, reject) => {
        const chunks = [];
        req.on('data', (chunk) => chunks.push(chunk));
        req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
        req.on('error', reject);
    });
}

/** Runs one statement as the signed-in user, in its own transaction, like PostgREST. */
async function asUser(pool, uid, run) {
    const client = await pool.connect();
    try {
        await client.query('begin');
        await client.query("select set_config('request.jwt.claim.sub', $1, true)", [uid]);
        await client.query('set local role authenticated');
        const result = await run(client);
        await client.query('commit');
        return result;
    } catch (err) {
        await client.query('rollback').catch(() => {});
        throw err;
    } finally {
        client.release();
    }
}

/**
 * Starts the stand-in. With `reset` it wipes the database and applies the real
 * migrations and seed first, so the acceptance test always starts from an empty
 * account.
 */
export async function startSyncServer({ databaseUrl, anonKey = 'test-anon-key', reset = true, port = 0 }) {
    const pool = new Pool({ connectionString: databaseUrl, max: 8 });

    if (reset) {
        await pool.query('drop schema if exists public cascade; drop schema if exists auth cascade; create schema public;');
        await applySchema((sql) => pool.query(sql));
    }

    const cors = {
        'access-control-allow-origin': '*',
        'access-control-allow-headers': 'apikey, authorization, content-type, prefer',
        'access-control-allow-methods': 'GET, POST, OPTIONS',
        'access-control-expose-headers': 'content-range',
    };

    const server = http.createServer(async (req, res) => {
        const send = (status, body) => {
            res.writeHead(status, { ...cors, 'content-type': 'application/json' });
            res.end(JSON.stringify(body));
        };
        if (req.method === 'OPTIONS') {
            res.writeHead(204, cors).end();
            return;
        }

        try {
            if (req.headers.apikey !== anonKey) {
                send(401, { message: 'invalid api key' });
                return;
            }
            const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
            if (!UUID.test(token)) {
                send(401, { message: 'invalid token' });
                return;
            }
            const uid = token;
            const url = new URL(req.url, 'http://127.0.0.1');
            const parts = url.pathname.split('/').filter(Boolean);

            if (req.method === 'POST' && parts[0] === 'rest' && parts[1] === 'v1' && parts[2] === 'rpc') {
                const fn = RPC[parts[3]];
                if (!fn) {
                    send(404, { message: `no such function: ${parts[3]}` });
                    return;
                }
                const body = JSON.parse((await readBody(req)) || '{}');
                const values = fn.args.map((key) => {
                    const value = body[key];
                    return typeof value === 'object' && value !== null ? JSON.stringify(value) : value;
                });
                const row = await asUser(pool, uid, async (client) => (await client.query(fn.sql, values)).rows[0]);
                send(200, row ? row.r : null);
                return;
            }

            if (req.method === 'GET' && parts[0] === 'rest' && parts[1] === 'v1' && TABLES.has(parts[2])) {
                const table = parts[2];
                const where = [];
                const params = [];
                for (const filter of url.searchParams.getAll('sync_xid')) {
                    const match = FILTER.exec(filter);
                    if (!match) {
                        send(400, { message: `unsupported filter: ${filter}` });
                        return;
                    }
                    const op = { gte: '>=', gt: '>', lte: '<=', lt: '<', eq: '=' }[match[1]];
                    params.push(Number(match[2]));
                    where.push(`sync_xid ${op} $${params.length}`);
                }
                const order = url.searchParams.get('order') || 'sync_xid.asc';
                const orderMatch = /^([a-z_]+)\.(asc|desc)$/.exec(order);
                if (!orderMatch || !/^[a-z_]+$/.test(orderMatch[1])) {
                    send(400, { message: `unsupported order: ${order}` });
                    return;
                }
                const sql = [
                    `select * from public.${table}`,
                    where.length ? `where ${where.join(' and ')}` : '',
                    `order by ${orderMatch[1]} ${orderMatch[2]}`,
                ].filter(Boolean).join(' ');
                const rows = await asUser(pool, uid, async (client) => (await client.query(sql, params)).rows);
                send(200, rows);
                return;
            }

            send(404, { message: `no route for ${req.method} ${url.pathname}` });
        } catch (err) {
            send(400, { message: err instanceof Error ? err.message : String(err), code: err && err.code });
        }
    });

    const listening = new Promise((resolve) => {
        server.listen(port, '127.0.0.1', () => resolve(server.address().port));
    });
    const actual = await listening;

    return {
        url: `http://127.0.0.1:${actual}`,
        async close() {
            await new Promise((done) => server.close(done));
            await pool.end();
        },
    };
}
