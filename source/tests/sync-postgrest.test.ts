import test from 'node:test';
import assert from 'node:assert/strict';
import { postgrestTransport } from '../src/lib/sync/postgrest';
import type { OutboxOp } from '../src/lib/sync/local';

const config = (fetchImpl: typeof fetch) => ({
    url: 'http://127.0.0.1:54321/',
    anonKey: 'publishable-key',
    accessToken: 'access-token',
    fetchImpl,
});

const op = (over: Partial<OutboxOp> = {}): OutboxOp => ({
    op_id: 'op-1',
    kind: 'insert',
    table: 'nutrition_entries',
    row_id: 'entry-1',
    payload: { id: 'entry-1', meal: 'lunch' },
    base_rev: null,
    created_at: 1000,
    attempts: 0,
    state: 'pending',
    last_error: null,
    ...over,
});

/** Records every request and answers from a queue. */
function fakeFetch(answers: (Response | Error)[]) {
    const calls: { url: string; init: RequestInit }[] = [];
    const impl = (async (url: string | URL | Request, init?: RequestInit) => {
        calls.push({ url: String(url), init: init || {} });
        const answer = answers.shift();
        if (!answer) throw new Error('no answer left in the script');
        if (answer instanceof Error) throw answer;
        return answer;
    }) as unknown as typeof fetch;
    return { impl, calls };
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

test('an operation is sent to the function that carries its table, with the op id and the key', async () => {
    const { impl, calls } = fakeFetch([json('applied')]);
    const transport = postgrestTransport(config(impl));

    assert.equal(await transport.push(op()), 'applied');

    assert.equal(calls[0].url, 'http://127.0.0.1:54321/rest/v1/rpc/apply_food_op');
    assert.equal(calls[0].init.method, 'POST');
    const headers = calls[0].init.headers as Record<string, string>;
    assert.equal(headers.apikey, 'publishable-key');
    assert.equal(headers.Authorization, 'Bearer access-token');
    assert.deepEqual(JSON.parse(String(calls[0].init.body)), { p_op: 'op-1', p_kind: 'insert', p_entry: { id: 'entry-1', meal: 'lunch' } });
});

test('a calorie goal goes to its own function, under its own payload key', async () => {
    const { impl, calls } = fakeFetch([json('conflict_rev')]);
    const transport = postgrestTransport(config(impl));

    assert.equal(await transport.push(op({ table: 'nutrition_targets', payload: { date: '2026-12-01', kcal: 2400 } })), 'conflict_rev');
    assert.equal(calls[0].url, 'http://127.0.0.1:54321/rest/v1/rpc/apply_target_op');
    assert.deepEqual(JSON.parse(String(calls[0].init.body)), { p_op: 'op-1', p_kind: 'insert', p_target: { date: '2026-12-01', kcal: 2400 } });
});

test('a table with no write function is refused by name, so the operation stays queued', async () => {
    const { impl, calls } = fakeFetch([]);
    const transport = postgrestTransport(config(impl));

    /* A set has no write function of its own: it travels inside the session upload,
       so pushing one by itself has to stop the operation rather than drop it. */
    await assert.rejects(() => transport.push(op({ table: 'workout_sets' })), /no write function for workout_sets/);
    assert.equal(calls.length, 0, 'a request went out for a table that has no function');
});

test('an answer that is not one of the four results is an error, not a success', async () => {
    const transport = postgrestTransport(config(fakeFetch([json('ok')]).impl));
    await assert.rejects(() => transport.push(op()), /unexpected answer/);
});

test('a failed request carries the status and the start of the body', async () => {
    const transport = postgrestTransport(config(fakeFetch([json({ message: 'JWT expired' }, 401)]).impl));
    await assert.rejects(() => transport.push(op()), /apply_food_op: 401 .*JWT expired/);
});

test('a pull takes the watermark first, then each table below it, and keys every row', async () => {
    const { impl, calls } = fakeFetch([
        json(900),
        json([{ id: 'entry-1', sync_xid: 800 }]),
        /* One more request per table: the page carried no total, so the pull asks
           once more and is told the table is finished. */
        json([]),
        json([{ user_id: 'acct-a', effective_date: '2026-12-01', kcal: 2400, sync_xid: 850 }]),
        json([]),
    ]);
    const transport = postgrestTransport(config(impl));

    const page = await transport.pull('700', ['nutrition_entries', 'nutrition_targets']);

    assert.equal(calls[0].url, 'http://127.0.0.1:54321/rest/v1/rpc/pull_watermark');
    const entriesUrl = new URL(calls[1].url);
    assert.equal(entriesUrl.pathname, '/rest/v1/nutrition_entries');
    assert.equal(entriesUrl.searchParams.get('sync_xid') ?? '', 'gte.700');
    assert.deepEqual(entriesUrl.searchParams.getAll('sync_xid'), ['gte.700', 'lt.900']);
    assert.equal(entriesUrl.searchParams.get('order'), 'sync_xid.asc,id.asc', 'a page order that is not total can repeat or skip a row');

    assert.equal(page.cursor, '900');
    assert.deepEqual(page.rows.map((r) => [r.table, r.id]), [
        ['nutrition_entries', 'entry-1'],
        ['nutrition_targets', 'acct-a:2026-12-01'],
    ]);
});

test('a watermark below the cursor is refused rather than re-reading the same rows', async () => {
    const transport = postgrestTransport(config(fakeFetch([json(600)]).impl));
    await assert.rejects(() => transport.pull('700', ['nutrition_entries']), /went backwards/);
});

test('a table the client does not know is refused before any request goes out', async () => {
    const { impl, calls } = fakeFetch([json(900)]);
    const transport = postgrestTransport(config(impl));
    await assert.rejects(() => transport.pull('0', ['secrets']), /unknown table secrets/);
    assert.equal(calls.length, 1, 'only the watermark should have been asked for');
});
