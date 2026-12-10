/* The two rules the decisions of 10 December 2026 turned into behaviour on the
 * server:
 *
 * - A delete stays a tombstone, and "log it again" is a new record with a new id.
 *   The deleted row must not come back, and an edit aimed at it must not revive it.
 * - Restore keeps what is already on the server and adds only what is new. Two
 *   runs of the same file cannot produce a second copy, and the row that is
 *   already there keeps its own values.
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

export default async function run({ as, check, eq, ok }) {
    const apply = (op, kind, payload) =>
        as(A, 'select public.apply_food_op($1::uuid, $2, $3::jsonb) as r', [op, kind, JSON.stringify(payload)])
            .then((r) => r.rows[0].r);

    const stored = (id) =>
        as(A, 'select id, deleted_at, rev, quantity from public.nutrition_entries where id = $1::uuid', [id])
            .then((r) => r.rows[0] || null);

    const count = () => as(A, 'select count(*)::int c from public.nutrition_entries').then((r) => r.rows[0].c);

    await check('logging a deleted entry again is a new record, and the tombstone stays a tombstone', async () => {
        const deleted = 'aaaaaaaa-0000-4000-8000-0000000000a1';
        const again = 'aaaaaaaa-0000-4000-8000-0000000000a2';

        eq(await apply('ffffffff-0000-4000-8000-000000000001', 'insert', entry(deleted)), 'applied', 'the first log');
        eq(await apply('ffffffff-0000-4000-8000-000000000002', 'delete', { id: deleted }), 'applied', 'the delete');
        eq(await apply('ffffffff-0000-4000-8000-000000000003', 'insert', entry(again)), 'applied', 'logging it again');

        const tomb = await stored(deleted);
        ok(tomb.deleted_at !== null, 'the deleted row came back');
        const fresh = await stored(again);
        ok(fresh.deleted_at === null, 'the new record is not live');
        ok(tomb.id !== fresh.id, 'the new record reused the id');

        eq(await apply('ffffffff-0000-4000-8000-000000000004', 'update', { id: deleted, baseRev: tomb.rev, quantity: { amount: 400, unit: 'g' } }),
            'conflict_deleted', 'an edit aimed at the deleted row');
        ok((await stored(deleted)).deleted_at !== null, 'an edit revived the deleted row');
    });

    await check('restoring rows that are already there adds no second copy, keeps the stored values, and reports duplicate', async () => {
        const id = 'aaaaaaaa-0000-4000-8000-0000000000a3';
        const before = await count();

        eq(await apply('ffffffff-0000-4000-8000-000000000005', 'insert', entry(id)), 'applied', 'the first restore');
        const first = await stored(id);

        eq(await apply('ffffffff-0000-4000-8000-000000000006', 'insert', entry(id, { quantity: { amount: 999, unit: 'g' } })),
            'duplicate', 'the second restore, which changed nothing and must say so');
        const second = await stored(id);

        eq(await count(), before + 1, 'a second copy appeared');
        eq(second.rev, first.rev, 'the stored row was rewritten');
        eq(second.quantity.amount, 250, 'the stored values were replaced by the file');
    });
}
