/* The pull cursor, under the interleaving it exists for: two operations take
 * their transaction numbers in order and reach the server in the reverse order.
 *
 * This is the property docs/sync/contract-draft.md §4 claims and nothing could
 * test before, because it needs two transactions open at once. Each check also
 * shows the failure it guards against: a watermark of "everything numbered
 * below the newest number" hands out the later row and moves the cursor past
 * the earlier one, which then never reaches that device again.
 */

const A = '11111111-1111-1111-1111-111111111111';

const entry = (id, over = {}) => ({
    id,
    date: '2026-12-10',
    createdAt: '2026-12-10T18:00:00Z',
    meal: 'breakfast',
    foodId: 'ful-medames',
    foodRevision: 1,
    quantity: { amount: 250, unit: 'g' },
    resolved: { amount: 250, unit: 'g' },
    snapshot: { name: { en: 'Ful', ar: null }, basis: 'per100g' },
    ...over,
});

export default async function run({ connect, check, eq, ok }) {
    const apply = async (s, op, kind, payload) =>
        (await s.query('select public.apply_food_op($1::uuid, $2, $3::jsonb) as r', [op, kind, JSON.stringify(payload)]))
            .rows[0].r;

    /** The number the server stamped on this connection's open transaction. */
    const xid = async (s) => (await s.query('select pg_current_xact_id()::text as x')).rows[0].x;

    /** The cursor a pull advances to: the oldest transaction still in flight. */
    const watermark = async (s) => (await s.query('select public.pull_watermark()::text as w')).rows[0].w;

    /** The newest number assigned so far, which is the watermark a naive pull would use. */
    const newestNumber = async (s) => (await s.query('select pg_snapshot_xmax(pg_current_snapshot())::text as w')).rows[0].w;

    /** One page of the pull, as §4 defines it. */
    const page = async (s, cursor, upTo) =>
        (await s.query(
            'select id from public.nutrition_entries where sync_xid >= $1::bigint and sync_xid < $2::bigint order by id',
            [cursor, upTo],
        )).rows.map((r) => r.id);

    await check('a pull never skips an operation that takes its number first and commits last', async () => {
        const first = await connect(A);
        const second = await connect(A);
        const pull = await connect(A);
        try {
            const entryFirst = 'aaaaaaaa-0000-4000-8000-0000000000c1';
            const entrySecond = 'aaaaaaaa-0000-4000-8000-0000000000c2';
            const cursor = await watermark(pull);

            await first.query('begin');
            eq(await apply(first, 'aaaaaaaa-0000-4000-8000-0000000000e1', 'insert', entry(entryFirst)), 'applied', 'the first operation, still open');
            const n1 = await xid(first);

            await second.query('begin');
            eq(await apply(second, 'aaaaaaaa-0000-4000-8000-0000000000e2', 'insert', entry(entrySecond)), 'applied', 'the second operation');
            const n2 = await xid(second);
            ok(BigInt(n2) > BigInt(n1), `the numbers are in order: ${n1} then ${n2}`);

            // The later number reaches the server first.
            await second.query('commit');

            const w = await watermark(pull);
            eq(w, n1, 'the watermark is the number still in flight, not the newest committed one');
            eq(await page(pull, cursor, w), [], 'the pull hands out nothing while the earlier operation is open');
            eq(
                (await pull.query('select id from public.nutrition_entries order by id')).rows.map((r) => r.id),
                [entrySecond],
                'the second row is committed and readable by a plain select',
            );

            const newest = await newestNumber(pull);
            eq(await page(pull, cursor, newest), [entrySecond], 'a newest-number watermark hands out the later row');

            await first.query('commit');
            const w2 = await watermark(pull);
            ok(BigInt(w2) > BigInt(n2), 'the watermark has moved past both numbers');

            eq(await page(pull, cursor, w2), [entryFirst, entrySecond], 'the next pull returns both rows, each once');
            eq(await page(pull, w2, await watermark(pull)), [], 'and the page after it is empty');
            eq(await page(pull, newest, w2), [], 'a device that had taken the newest number as its cursor never sees the first row again');
            eq(
                (await pull.query('select count(*)::int c from public.nutrition_entries')).rows[0].c,
                2,
                'while both rows are on the server',
            );
        } finally {
            await first.end();
            await second.end();
            await pull.end();
        }
    });

    await check('a row a late transaction changed comes back once more with the new revision', async () => {
        const edit = await connect(A);
        const pull = await connect(A);
        try {
            const id = 'aaaaaaaa-0000-4000-8000-0000000000c3';

            const start = await watermark(pull);
            await edit.query('begin');
            eq(await apply(edit, 'aaaaaaaa-0000-4000-8000-0000000000e3', 'insert', entry(id)), 'applied', 'the insert');
            await edit.query('commit');
            const cursor = await watermark(pull);
            eq(await page(pull, start, cursor), [id], 'the first pull hands the row out');

            await edit.query('begin');
            eq(await apply(edit, 'aaaaaaaa-0000-4000-8000-0000000000e4', 'update', { id, baseRev: 1, quantity: { amount: 300, unit: 'g' } }), 'applied', 'the edit');
            const open = await watermark(pull);
            eq(await page(pull, cursor, open), [], 'the open edit is not handed out while it can still be rolled back');

            await edit.query('commit');
            const next = await watermark(pull);
            eq(await page(pull, cursor, next), [id], 'the next pull returns the row again');
            eq(
                (await pull.query('select rev from public.nutrition_entries where id = $1::uuid', [id])).rows[0].rev,
                2,
                'with the new revision, so the repeat is the update and not the stale copy',
            );
            eq(await page(pull, next, await watermark(pull)), [], 'and then it stops');
        } finally {
            await edit.end();
            await pull.end();
        }
    });
}
