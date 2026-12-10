/* The Supabase side of the engine: plain PostgREST over fetch, no client library.
 *
 * Two things are decided here. Which table is written through which function: a
 * table with no function cannot be pushed, and the operation stays in the outbox
 * with an error that says so, instead of being dropped. And how a row is
 * identified locally: `id` for the tables that have one, `user_id` for the account
 * row, and `user_id:effective_date` for a calorie goal, which is keyed by day.
 */

import type { OutboxOp, Row } from './local';
import type { OpResult, Transport } from './engine';

export type SupabaseConfig = {
    /** The project URL, for example http://127.0.0.1:54321 for the local stack. */
    url: string;
    /** The publishable (anon) key. Never a service key: RLS is the boundary. */
    anonKey: string;
    /** The signed-in user's access token. */
    accessToken: string;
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
};

export const TABLES: Record<string, TableSpec> = {
    accounts: { rpc: null, key: (r) => String(r.user_id) },
    /* A session goes up with its entries and its sets in one call (decision 1), so
       this is the only write path for all three tables: the entry and set rows are
       carried inside `p_session`, not written one by one. */
    workout_sessions: { rpc: 'apply_session_op', payloadKey: 'p_session', key: (r) => String(r.id) },
    workout_entries: { rpc: null, key: (r) => String(r.id) },
    workout_sets: { rpc: null, key: (r) => String(r.id) },
    nutrition_entries: { rpc: 'apply_food_op', payloadKey: 'p_entry', key: (r) => String(r.id) },
    nutrition_targets: { rpc: 'apply_target_op', payloadKey: 'p_target', key: (r) => `${r.user_id}:${r.effective_date}` },
    saved_meals: { rpc: null, key: (r) => String(r.id) },
    saved_meal_items: { rpc: null, key: (r) => String(r.id) },
};

const RESULTS: OpResult[] = ['applied', 'duplicate', 'conflict_rev', 'conflict_deleted'];

export function postgrestTransport(config: SupabaseConfig): Transport {
    const doFetch = config.fetchImpl || fetch;
    const headers: Record<string, string> = {
        apikey: config.anonKey,
        Authorization: `Bearer ${config.accessToken}`,
        'Content-Type': 'application/json',
    };
    const root = config.url.replace(/\/+$/, '');

    async function call(functionName: string, body: unknown): Promise<unknown> {
        const res = await doFetch(`${root}/rest/v1/rpc/${functionName}`, {
            method: 'POST',
            headers,
            body: JSON.stringify(body),
        });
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
               committed, so the page cannot contain a row that may still roll
               back, and the next pull starts there (§4). */
            const watermark = await call('pull_watermark', {});
            const next = String(watermark);
            if (!/^\d+$/.test(next)) throw new Error(`pull_watermark: unexpected answer ${JSON.stringify(watermark)}`);
            if (BigInt(next) < BigInt(cursor)) throw new Error(`pull_watermark went backwards: ${cursor} then ${next}`);

            const rows: Row[] = [];
            for (const table of tables) {
                const spec = TABLES[table];
                if (!spec) throw new Error(`unknown table ${table}`);
                const query = new URLSearchParams();
                query.set('select', '*');
                query.append('sync_xid', `gte.${cursor}`);
                query.append('sync_xid', `lt.${next}`);
                query.set('order', 'sync_xid.asc');
                const res = await doFetch(`${root}/rest/v1/${table}?${query.toString()}`, { headers });
                if (!res.ok) {
                    const text = await res.text();
                    throw new HttpError(res.status, `pull ${table}: ${res.status} ${text.slice(0, 200)}`);
                }
                const page = (await res.json()) as Record<string, unknown>[];
                for (const data of page) rows.push({ table, id: spec.key(data), data });
            }
            return { rows, cursor: next };
        },
    };
}
