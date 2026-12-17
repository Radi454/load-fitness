/* The Supabase side of the engine: plain PostgREST over fetch, no client library.
 *
 * Two things are decided here. Which table is written through which function: a
 * table with no function cannot be pushed, and the operation stays in the outbox
 * with an error that says so, instead of being dropped. And how a row is
 * identified locally: `id` for the tables that have one, `user_id` for the account
 * row, and `user_id:effective_date` for a calorie goal, which is keyed by day.
 *
 * The token is the third: it comes from the session (sync/auth.ts), which means it
 * can be a function rather than a string, it can be renewed, and a request that
 * comes back 401 is retried once with a renewed one. That single retry is what
 * makes an hour-long session and a token renewed at minute 59 the same thing to
 * everything above this line.
 */

import type { OutboxOp, Row } from './local';
import type { OpResult, Transport } from './engine';

export type SupabaseConfig = {
    /** The project URL, for example http://127.0.0.1:54321 for the local stack. */
    url: string;
    /** The publishable (anon) key. Never a service key: RLS is the boundary. */
    anonKey: string;
    /** The signed-in user's access token, or a function that returns one that is valid now. */
    accessToken: string | (() => Promise<string>);
    /** Renews the session and returns the new token. Called once, after a 401. */
    refreshAccessToken?: () => Promise<string>;
    fetchImpl?: typeof fetch;
};

/* A refusal from the server, as opposed to a transport failure. The app keeps a
 * failed operation pending only when the device could not reach the server; an
 * answer with a status is the server's verdict and is recorded as such. */
export class HttpError extends Error {
    constructor(readonly status: number, message: string) {
        super(message);
        this.name = 'HttpError';
    }
}

export type TableSpec = {
    /** The write function, or null when the table has no write path yet. */
    rpc: string | null;
    /** Which payload key the function takes, when it has one. */
    payloadKey?: string;
    /** How the local store identifies a row of this table. */
    key: (row: Record<string, unknown>) => string;
    /**
     * The columns that make a page's order total, after `sync_xid`. A pull reads
     * a table in more than one request (below), and offset paging only returns
     * every row once when the order it pages through is unique: two rows sharing a
     * `sync_xid` with no tie-break can be repeated on one page and skipped on the
     * next, which is the same lost row this file now exists to prevent.
     */
    order: string[];
};

export const TABLES: Record<string, TableSpec> = {
    accounts: { rpc: null, key: (r) => String(r.user_id), order: ['user_id'] },
    /* A session goes up with its entries and its sets in one call (decision 1), so
       this is the only write path for all three tables: the entry and set rows are
       carried inside `p_session`, not written one by one. */
    workout_sessions: { rpc: 'apply_session_op', payloadKey: 'p_session', key: (r) => String(r.id), order: ['id'] },
    workout_entries: { rpc: null, key: (r) => String(r.id), order: ['id'] },
    workout_sets: { rpc: null, key: (r) => String(r.id), order: ['id'] },
    /* A round is carried inside `p_session` too: an interval session is one
       operation, the same way a weights session is. */
    workout_rounds: { rpc: null, key: (r) => String(r.id), order: ['id'] },
    nutrition_entries: { rpc: 'apply_food_op', payloadKey: 'p_entry', key: (r) => String(r.id), order: ['id'] },
    nutrition_targets: {
        rpc: 'apply_target_op',
        payloadKey: 'p_target',
        key: (r) => `${r.user_id}:${r.effective_date}`,
        order: ['user_id', 'effective_date'],
    },
    saved_meals: { rpc: null, key: (r) => String(r.id), order: ['id'] },
    saved_meal_items: { rpc: null, key: (r) => String(r.id), order: ['id'] },
};

/** How many rows one request asks for. The server may answer with fewer (a
 *  Supabase project's `max-rows` cap is the usual reason), which is why a page is
 *  never assumed to be the last one. */
const PAGE_ROWS = 200;

/** A stop for a server that keeps answering the same page: a pull that never ends
 *  is worse than a pull that says it could not finish. */
const MAX_PAGES = 10_000;

/** The row count PostgREST reports in `Content-Range`, when it reports a number.
 *  A caller that hands in a plain object instead of a `Response` has no headers;
 *  the pull then probes for the end of the table instead of being told it. */
function totalOf(res: Response): number | null {
    const header = res.headers && typeof res.headers.get === 'function' ? res.headers.get('content-range') : null;
    if (!header) return null;
    const total = header.split('/')[1];
    if (!total || total === '*') return null;
    const count = Number(total);
    return Number.isFinite(count) && count >= 0 ? count : null;
}

const RESULTS: OpResult[] = ['applied', 'duplicate', 'conflict_rev', 'conflict_deleted'];

export function postgrestTransport(config: SupabaseConfig): Transport {
    const doFetch = config.fetchImpl || fetch;
    const root = config.url.replace(/\/+$/, '');
    const token = typeof config.accessToken === 'string' ? async () => config.accessToken as string : config.accessToken;

    async function send(path: string, init: { method: string; body?: string; query?: string; prefer?: string }): Promise<Response> {
        const headers = (bearer: string): Record<string, string> => ({
            apikey: config.anonKey,
            Authorization: `Bearer ${bearer}`,
            'Content-Type': 'application/json',
            ...(init.prefer ? { Prefer: init.prefer } : {}),
        });
        const url = `${root}/rest/v1/${path}${init.query ? `?${init.query}` : ''}`;
        const res = await doFetch(url, { method: init.method, headers: headers(await token()), body: init.body });
        if (res.status !== 401 || !config.refreshAccessToken) return res;
        /* The token was refused. One renewal, one retry: a second 401 is the
           server's verdict and is reported as one. */
        const renewed = await config.refreshAccessToken();
        return doFetch(url, { method: init.method, headers: headers(renewed), body: init.body });
    }

    async function call(functionName: string, body: unknown): Promise<unknown> {
        const res = await send(`rpc/${functionName}`, { method: 'POST', body: JSON.stringify(body) });
        const text = await res.text();
        if (!res.ok) throw new HttpError(res.status, `${functionName}: ${res.status} ${text.slice(0, 200)}`);
        try {
            return JSON.parse(text);
        } catch {
            throw new Error(`${functionName}: the answer was not JSON (${text.slice(0, 80)})`);
        }
    }

    return {
        async push(op: OutboxOp): Promise<OpResult> {
            const spec = TABLES[op.table];
            if (!spec) throw new Error(`unknown table ${op.table}: operation ${op.op_id} stays queued`);
            if (!spec.rpc) throw new Error(`no write function for ${op.table} yet: operation ${op.op_id} stays queued`);

            const body: Record<string, unknown> = { p_op: op.op_id, p_kind: op.kind };
            if (spec.payloadKey) body[spec.payloadKey] = op.payload;

            const answer = await call(spec.rpc, body);
            if (typeof answer !== 'string' || !RESULTS.includes(answer as OpResult)) {
                throw new Error(`${spec.rpc}: unexpected answer ${JSON.stringify(answer)}`);
            }
            return answer as OpResult;
        },

        async pull(cursor: string, tables: string[]): Promise<{ rows: Row[]; cursor: string }> {
            /* The watermark is taken first: every row numbered below it has
               committed, so no page can contain a row that may still roll back,
               and the next pull starts there (§4). */
            const watermark = await call('pull_watermark', {});
            const next = String(watermark);
            if (!/^\d+$/.test(next)) throw new Error(`pull_watermark: unexpected answer ${JSON.stringify(watermark)}`);
            if (BigInt(next) < BigInt(cursor)) throw new Error(`pull_watermark went backwards: ${cursor} then ${next}`);

            const rows: Row[] = [];
            for (const table of tables) {
                const spec = TABLES[table];
                if (!spec) throw new Error(`unknown table ${table}`);
                /* Every page below the watermark, in a total order, before the
                   cursor is allowed to move (§4). One request per table was the
                   defect: the server answers at most its own `max-rows`, the
                   rest of the range was never asked for, and the watermark moved
                   past rows that had not been read. A page the server reports a
                   total for ends the loop exactly; a page that adds nothing new
                   ends it too, because a server that is not honouring `offset`
                   would otherwise be asked forever. */
                const order = ['sync_xid', ...spec.order].map((column) => `${column}.asc`).join(',');
                const seen = new Set<string>();
                let offset = 0;
                let finished = false;
                for (let page = 0; page < MAX_PAGES && !finished; page += 1) {
                    const query = new URLSearchParams();
                    query.set('select', '*');
                    query.append('sync_xid', `gte.${cursor}`);
                    query.append('sync_xid', `lt.${next}`);
                    query.set('order', order);
                    query.set('limit', String(PAGE_ROWS));
                    query.set('offset', String(offset));
                    const res = await send(table, { method: 'GET', query: query.toString(), prefer: 'count=exact' });
                    if (!res.ok) {
                        const text = await res.text();
                        throw new HttpError(res.status, `pull ${table}: ${res.status} ${text.slice(0, 200)}`);
                    }
                    const body = (await res.json()) as Record<string, unknown>[];
                    if (!Array.isArray(body)) throw new Error(`pull ${table}: the answer was not a list of rows`);
                    let fresh = 0;
                    for (const data of body) {
                        const id = spec.key(data);
                        if (seen.has(id)) continue;
                        seen.add(id);
                        rows.push({ table, id, data });
                        fresh += 1;
                    }
                    offset += body.length;
                    const total = totalOf(res);
                    if (total !== null) finished = offset >= total;
                    else finished = body.length === 0 || fresh === 0;
                }
                if (!finished) throw new Error(`pull ${table}: more than ${MAX_PAGES} pages, and the server never reported an end`);
            }
            return { rows, cursor: next };
        },

        /* The revision the server saved for one operation. The server is the only
           side that knows it for a delete, which does not carry a revision of its
           own: the device reads it back here instead of guessing base + 1. */
        async revision(opId: string): Promise<number | null> {
            const answer = await call('op_revision', { p_op: opId });
            if (typeof answer === 'number') return Number.isFinite(answer) ? answer : null;
            if (typeof answer === 'string' && /^\d+$/.test(answer)) return Number(answer);
            return null;
        },
    };
}
