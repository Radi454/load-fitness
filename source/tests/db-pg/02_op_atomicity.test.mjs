/* The op id and the change it causes are one unit, under the two interleavings
 * that can separate them: a transaction that rolls back after the operation
 * succeeded, and a second tab sending the same operation while the first one is
 * still open.
 *
 * If the op id could outlive the change, a retry would come back `duplicate`
 * and the user's entry would never land. That is the failure these checks rule
 * out; they need two connections, so they live here and not in tests/db.
 */

const A = '11111111-1111-1111-1111-111111111111';

const entry = (id, over = {}) => ({
    id,
    date: '2026-12-10',
    createdAt: '2026-12-10T18:00:00Z',
    meal: 'lunch',
    foodId: 'koshari',
    foodRevision: 1,
    quantity: { amount: 300, unit: 'g' },
    resolved: { amount: 300, unit: 'g' },
    snapshot: { name: { en: 'Koshari', ar: null }, basis: 'per100g' },
    ...over,
});

export default async function run({ admin, connect, check, eq, ok, rejects }) {
    const apply = async (s, op, kind, payload) =>
        (await s.query('select public.apply_food_op($1::uuid, $2, $3::jsonb) as r', [op, kind, JSON.stringify(payload)]))
            .rows[0].r;

    const count = async (s, table, column, value) =>
        (await s.query(`select count(*)::int c from public.${table} where ${column} = $1::uuid`, [value])).rows[0].c;

    /** Waits until a backend is blocked on a lock, so the overlap is observed and not assumed. */
    async function waitsForLock(pending) {
        let settled = false;
        pending.then(() => { settled = true; }, () => { settled = true; });
        for (let i = 0; i < 150; i += 1) {
            const waiting = (await admin.query(
                "select count(*)::int c from pg_stat_activity where wait_event_type = 'Lock'",
            )).rows[0].c;
            if (waiting > 0) return;
            if (settled) throw new Error('the second tab did not wait on the op id: its operation settled on its own');
            await new Promise((resolve) => setTimeout(resolve, 20));
        }
        throw new Error('the second tab never showed as waiting on a lock');
    }

    await check('the op id and the change are one unit: neither is visible before the commit, and a rollback takes both', async () => {
        const one = await connect(A);
        const other = await connect(A);
        try {
            const id = 'aaaaaaaa-0000-4000-8000-0000000000d1';
            const op = 'aaaaaaaa-0000-4000-8000-0000000000f1';

            await one.query('begin');
            eq(await apply(one, op, 'insert', entry(id)), 'applied', 'the operation lands inside its transaction');
            eq(await count(one, 'op_ids', 'op_id', op), 1, 'its op id is in the same transaction');
            eq(await count(other, 'op_ids', 'op_id', op), 0, 'another connection does not see the op id yet');
            eq(await count(other, 'nutrition_entries', 'id', id), 0, 'and does not see the row either');

            // Any later statement in the same transaction can fail; the unit goes together.
            await rejects(() => one.query('insert into public.nutrition_entries (id) values (gen_random_uuid())'), 'a later statement in the same transaction');
            await one.query('rollback');

            eq(await count(one, 'op_ids', 'op_id', op), 0, 'no op id survives the rollback');
            eq(await count(one, 'nutrition_entries', 'id', id), 0, 'no row survives it either');
            eq(await apply(one, op, 'insert', entry(id)), 'applied', 'the retry applies; it is not swallowed as a duplicate');
            eq(await count(one, 'nutrition_entries', 'id', id), 1, 'the entry exists exactly once');
            eq(await count(one, 'op_ids', 'op_id', op), 1, 'with one op id');
        } finally {
            await one.end();
            await other.end();
        }
    });

    await check('two tabs sending the same operation at once apply it once and the second is told duplicate', async () => {
        const one = await connect(A);
        const two = await connect(A);
        try {
            const id = 'aaaaaaaa-0000-4000-8000-0000000000d2';
            const op = 'aaaaaaaa-0000-4000-8000-0000000000f2';

            await one.query('begin');
            eq(await apply(one, op, 'insert', entry(id)), 'applied', 'the first tab');

            await two.query('begin');
            const retry = apply(two, op, 'insert', entry(id));
            await waitsForLock(retry);
            await one.query('commit');

            eq(await retry, 'duplicate', 'the second tab is told duplicate');
            await two.query('commit');

            eq(await count(one, 'nutrition_entries', 'id', id), 1, 'the entry exists exactly once');
            eq(await count(one, 'op_ids', 'op_id', op), 1, 'with one op id');
        } finally {
            await one.end();
            await two.end();
        }
    });
}
