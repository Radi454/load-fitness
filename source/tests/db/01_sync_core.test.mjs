/* The two guarantees the whole sync design rests on: a row is visible to its
 * owner only, and a repeated operation changes nothing. Plus the edit and delete
 * rules for a food entry, which is the one record the user edits in place. */

const A = '11111111-1111-1111-1111-111111111111';
const B = '22222222-2222-2222-2222-222222222222';

const entry = (over = {}) => ({
    id: 'aaaaaaaa-0000-4000-8000-000000000001',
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

export default async function run({ q, as, asAnon, check, eq, ok, rejects }) {
    const apply = (uid, op, kind, payload) =>
        as(uid, 'select public.apply_food_op($1::uuid, $2, $3::jsonb) as r', [op, kind, JSON.stringify(payload)])
            .then((r) => r.rows[0].r);

    await check('a food entry lands for its owner and is invisible to another account', async () => {
        eq(await apply(A, 'aaaaaaaa-0000-4000-8000-0000000000f1', 'insert', entry()), 'applied', 'insert');
        eq((await as(A, 'select count(*)::int c from public.nutrition_entries')).rows[0].c, 1, 'owner count');
        eq((await as(B, 'select count(*)::int c from public.nutrition_entries')).rows[0].c, 0, 'other account count');
    });

    await check('the same operation twice changes nothing', async () => {
        eq(await apply(A, 'aaaaaaaa-0000-4000-8000-0000000000f1', 'insert', entry()), 'duplicate', 'retry');
        eq((await as(A, 'select count(*)::int c from public.nutrition_entries')).rows[0].c, 1, 'count after retry');
    });

    await check('one account cannot write a row owned by another', async () => {
        await rejects(() => as(B, `insert into public.nutrition_entries
            (id, user_id, log_date, created_at, meal, food_id, food_revision, quantity, resolved, snapshot)
            values (gen_random_uuid(), '${A}', '2026-12-10', now(), 'lunch', 'x', 1, '{}', '{}', '{}')`),
        'cross-account insert');
    });

    await check('the anonymous role cannot read the tables', async () => {
        await rejects(() => asAnon('select count(*) from public.nutrition_entries'), 'anon read');
    });

    await check('a failed operation leaves no op id behind, so the retry applies', async () => {
        const op = 'aaaaaaaa-0000-4000-8000-0000000000f2';
        await rejects(() => apply(A, op, 'insert', entry({ id: 'aaaaaaaa-0000-4000-8000-000000000002', date: undefined })), 'bad payload');
        eq((await as(A, 'select count(*)::int c from public.op_ids where op_id = $1::uuid', [op])).rows[0].c, 0, 'op id rolled back');
        eq(await apply(A, op, 'insert', entry({ id: 'aaaaaaaa-0000-4000-8000-000000000002' })), 'applied', 'retry');
        eq((await as(A, 'select count(*)::int c from public.nutrition_entries')).rows[0].c, 2, 'count after retry');
    });

    await check('a quantity change bumps the revision and a stale edit is refused', async () => {
        const r = await apply(A, 'aaaaaaaa-0000-4000-8000-0000000000f3', 'update',
            { id: 'aaaaaaaa-0000-4000-8000-000000000001', baseRev: 1, quantity: { amount: 300, unit: 'g' } });
        eq(r, 'applied', 'update');
        const row = (await as(A, 'select rev, quantity from public.nutrition_entries where id = $1::uuid', ['aaaaaaaa-0000-4000-8000-000000000001'])).rows[0];
        eq(row.rev, 2, 'rev');
        eq(row.quantity.amount, 300, 'amount');
        eq(await apply(A, 'aaaaaaaa-0000-4000-8000-0000000000f4', 'update',
            { id: 'aaaaaaaa-0000-4000-8000-000000000001', baseRev: 1, quantity: { amount: 400, unit: 'g' } }), 'conflict_rev', 'stale edit');
    });

    await check('a delete wins over an edit made on another device', async () => {
        eq(await apply(A, 'aaaaaaaa-0000-4000-8000-0000000000f5', 'delete', { id: 'aaaaaaaa-0000-4000-8000-000000000001' }), 'applied', 'delete');
        eq(await apply(A, 'aaaaaaaa-0000-4000-8000-0000000000f6', 'update',
            { id: 'aaaaaaaa-0000-4000-8000-000000000001', baseRev: 2, quantity: { amount: 500, unit: 'g' } }), 'conflict_deleted', 'edit after delete');
    });

    await check('the pull cursor returns every committed row and nothing twice', async () => {
        const w0 = (await q('select public.pull_watermark() as w')).rows[0].w;
        eq(await apply(A, 'aaaaaaaa-0000-4000-8000-0000000000f7', 'insert', entry({ id: 'aaaaaaaa-0000-4000-8000-000000000003', meal: 'dinner' })), 'applied', 'insert');
        const w1 = (await q('select public.pull_watermark() as w')).rows[0].w;
        ok(BigInt(w1) >= BigInt(w0), 'watermark moves forward');
        const page = await as(A, 'select id, deleted_at from public.nutrition_entries where sync_xid >= 0 and sync_xid < $1::bigint', [w1]);
        const ids = page.rows.map((r) => r.id).sort();
        eq(ids, ['aaaaaaaa-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-000000000002', 'aaaaaaaa-0000-4000-8000-000000000003'], 'page contents');
        ok(page.rows.some((r) => r.id === 'aaaaaaaa-0000-4000-8000-000000000001' && r.deleted_at !== null), 'the deleted row travels as a tombstone');
        ok(page.rows.some((r) => r.id === 'aaaaaaaa-0000-4000-8000-000000000003'), 'the row written after the cursor was taken is included');
        const again = await as(A, 'select id from public.nutrition_entries where sync_xid >= $1::bigint and sync_xid < $2::bigint', [w1, (await q('select public.pull_watermark() as w')).rows[0].w]);
        eq(again.rows.length, 0, 'second page is empty');
    });

    await check('a set is undone by a tombstone, never edited', async () => {
        await as(A, `insert into public.workout_sessions (id, user_id, name, started_at)
            values ('bbbbbbbb-0000-4000-8000-000000000001', '${A}', 'Push', 1765400000000)`);
        await as(A, `insert into public.workout_entries (id, user_id, session_id, exercise_id, position)
            values ('bbbbbbbb-0000-4000-8000-000000000002', '${A}', 'bbbbbbbb-0000-4000-8000-000000000001', 'bench-press', 0)`);
        await as(A, `insert into public.workout_sets (id, user_id, entry_id, position, reps, weight, logged_at, done)
            values ('bbbbbbbb-0000-4000-8000-000000000003', '${A}', 'bbbbbbbb-0000-4000-8000-000000000002', 0, 8, 60, 1765400001000, true)`);
        await as(A, `update public.workout_sets set deleted_at = now(), rev = rev + 1 where id = 'bbbbbbbb-0000-4000-8000-000000000003'`);
        const row = (await as(A, 'select rev, deleted_at from public.workout_sets where id = $1::uuid', ['bbbbbbbb-0000-4000-8000-000000000003'])).rows[0];
        eq(row.rev, 2, 'rev after undo');
        ok(row.deleted_at !== null, 'tombstone');
        eq((await as(B, 'select count(*)::int c from public.workout_sets')).rows[0].c, 0, 'other account sees nothing');
    });
}
