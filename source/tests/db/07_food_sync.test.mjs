/* A meal logged from the screen, on the server (11 December 2026).
 *
 * The client writes the meal and the operation that uploads it in one
 * transaction, so what these checks cover is the other end: that one operation
 * puts one row on the server, that a repeat of it is a duplicate rather than a
 * second meal, that an edit carries the revision it was made on, and that a
 * delete stays a delete until the same person undoes it on the same record.
 *
 * The isolation check is the one the person asked for by name: a second account
 * cannot see the meal at all, cannot delete it, and cannot take its id.
 */

const A = '11111111-1111-1111-1111-111111111111';
const B = '22222222-2222-2222-2222-222222222222';

const entry = (id, over = {}) => ({
    id,
    date: '2026-12-11',
    createdAt: '2026-12-11T18:00:00Z',
    meal: 'dinner',
    foodId: 'ful-medames',
    foodRevision: 1,
    quantity: { amount: 250, unit: 'g' },
    resolved: { amount: 250, unit: 'g' },
    snapshot: { name: { en: 'Ful', ar: null }, basis: 'per100g' },
    ...over,
});

export default async function run({ as, check, eq, ok, rejects }) {
    const apply = (uid, op, kind, payload) =>
        as(uid, 'select public.apply_food_op($1::uuid, $2, $3::jsonb) as r', [op, kind, JSON.stringify(payload)])
            .then((r) => r.rows[0].r);

    const applyTarget = (uid, op, kind, payload) =>
        as(uid, 'select public.apply_target_op($1::uuid, $2, $3::jsonb) as r', [op, kind, JSON.stringify(payload)])
            .then((r) => r.rows[0].r);

    const stored = (uid, id) =>
        as(uid, `select id, to_char(log_date, 'YYYY-MM-DD') as day, deleted_at, rev, resolved
                   from public.nutrition_entries where id = $1::uuid`, [id])
            .then((r) => r.rows[0] || null);

    const op = (suffix) => `f00d0000-0000-4000-8000-0000000000${suffix}`;
    const meal = 'f00d1111-0000-4000-8000-000000000001';

    await check('one operation puts one meal on the server, with the day and the amount it was logged with', async () => {
        eq(await apply(A, op('01'), 'insert', entry(meal)), 'applied', 'the first upload');
        const row = await stored(A, meal);
        ok(row !== null, 'the meal is on the server');
        eq(row.deleted_at, null, 'and it is live');
        eq(row.rev, 1, 'a fresh row is at revision 1');
        eq(row.resolved.amount, 250, 'the amount travels as it was logged');
        eq(row.resolved.unit, 'g', 'in the unit it was logged in');
        eq(row.day, '2026-12-11', 'and the local day it belongs to');
    });

    await check('the same operation again is a duplicate, and the same meal again is still one row', async () => {
        eq(await apply(A, op('01'), 'insert', entry(meal)), 'duplicate', 'the same op id');
        eq(await apply(A, op('02'), 'insert', entry(meal)), 'duplicate', 'a new op id for a row that is already here');
        const count = await as(A, 'select count(*)::int c from public.nutrition_entries where id = $1::uuid', [meal]).then((r) => r.rows[0].c);
        eq(count, 1, 'one meal, not two');
        eq((await stored(A, meal)).rev, 1, 'and the row was not rewritten');
    });

    await check('an edit carries the revision it was made on, and a stale one is refused', async () => {
        eq(await apply(A, op('03'), 'update', { id: meal, baseRev: 1, resolved: { amount: 300, unit: 'g' }, quantity: { amount: 300, unit: 'g' } }), 'applied', 'the edit');
        eq((await stored(A, meal)).rev, 2, 'one revision per applied change');
        eq((await stored(A, meal)).resolved.amount, 300, 'the new amount');

        eq(await apply(A, op('04'), 'update', { id: meal, baseRev: 1, resolved: { amount: 900, unit: 'g' } }), 'conflict_rev', 'an edit on the revision it never saw');
        eq((await stored(A, meal)).resolved.amount, 300, 'the refused edit changed nothing');
    });

    await check('a delete is a tombstone, and the edit aimed at it is told the row is gone', async () => {
        eq(await apply(A, op('05'), 'delete', { id: meal }), 'applied', 'the delete');
        const row = await stored(A, meal);
        ok(row.deleted_at !== null, 'the row is kept, with its tombstone');
        eq(row.rev, 3, 'a delete is one revision');
        eq(await apply(A, op('05'), 'delete', { id: meal }), 'duplicate', 'the same delete again');
        eq(await apply(A, op('06'), 'delete', { id: meal }), 'duplicate', 'a new op for a row already deleted');
        eq((await stored(A, meal)).rev, 3, 'a repeat does not bump the row');
        eq(await apply(A, op('07'), 'update', { id: meal, baseRev: 3, resolved: { amount: 10, unit: 'g' } }), 'conflict_deleted', 'an edit on a deleted meal');
    });

    await check('an insert made before the delete does not bring the meal back when it arrives after it', async () => {
        /* The device that made the insert never learned about the delete, so it
           sends the revision it was made on, which is behind the tombstone. */
        eq(await apply(A, op('20'), 'insert', entry(meal, { baseRev: 2 })), 'duplicate', 'an insert older than the tombstone');
        let row = await stored(A, meal);
        ok(row.deleted_at !== null, 'the meal stays deleted');
        eq(row.rev, 3, 'and the tombstone was not bumped');

        eq(await apply(A, op('21'), 'insert', entry(meal, { baseRev: 0 })), 'duplicate', 'an insert that knows nothing about the row');
        row = await stored(A, meal);
        ok(row.deleted_at !== null, 'still deleted');
        eq(row.rev, 3, 'still one row, still at the same revision');
    });

    await check('undoing the delete puts the same record back, once', async () => {
        /* The undo carries the revision the device knows, which is the tombstone's:
           that is what makes it a deliberate undo rather than a stale insert. */
        eq(await apply(A, op('08'), 'insert', entry(meal, { baseRev: 3, resolved: { amount: 300, unit: 'g' }, quantity: { amount: 300, unit: 'g' } })), 'applied', 'the undo');
        const row = await stored(A, meal);
        eq(row.deleted_at, null, 'the meal is live again');
        eq(row.rev, 4, 'reviving is a revision like any other');
        eq(row.resolved.amount, 300, 'with the amounts it was logged with');
        eq(await apply(A, op('09'), 'insert', entry(meal)), 'duplicate', 'a second undo of a live row changes nothing');
        eq((await stored(A, meal)).rev, 4, 'and does not bump it');
    });

    await check('another account cannot see the meal, delete it, or take its id', async () => {
        eq(await stored(B, meal), null, 'the other account reads the meal');
        eq(await as(B, 'select count(*)::int c from public.nutrition_entries').then((r) => r.rows[0].c), 0, 'the other account counts meals');
        eq(await apply(B, op('10'), 'delete', { id: meal }), 'duplicate', 'the other account deletes it');
        eq((await stored(A, meal)).deleted_at, null, 'the owner meal survived that delete');
        /* Taking the id is answered as a revision conflict, not as an error and not as
           a duplicate: the same answer an edit to an invisible row gets, so the client
           re-reads instead of dropping an operation that wrote nothing, and the id
           still does not confirm that it exists. The reconciled apply_food_op answers
           this way on purpose; see 08_food_op_reconciled.test.mjs. */
        eq(await apply(B, op('11'), 'insert', entry(meal)), 'conflict_rev', 'the other account inserts over the id');
        eq((await stored(A, meal)).rev, 4, 'the owner row was not rewritten');
        eq(await stored(B, meal), null, 'and nothing became visible to the other account');
    });

    await check('a goal is dated to the day it was set, and clearing it is a delete for that day', async () => {
        eq(await applyTarget(A, op('12'), 'insert', { date: '2026-12-11', kcal: 2100 }), 'applied', 'the goal');
        const today = await as(A, 'select kcal, rev from public.target_for_day($1::date)', ['2026-12-11']).then((r) => r.rows[0]);
        eq(today.kcal, 2100, 'the goal in effect on the day it was set');
        const before = await as(A, 'select kcal from public.target_for_day($1::date)', ['2026-10-31']).then((r) => r.rows[0]);
        eq(before ?? null, null, 'a day before any goal has none');

        eq(await applyTarget(A, op('13'), 'update', { date: '2026-12-11', baseRev: today.rev, kcal: 2300 }), 'applied', 'a change the same day');
        eq((await as(A, 'select kcal from public.target_for_day($1::date)', ['2026-12-11'])).rows[0].kcal, 2300, 'the newer goal');

        eq(await applyTarget(A, op('14'), 'delete', { date: '2026-12-11' }), 'applied', 'clearing it');
        const cleared = await as(A, 'select kcal from public.target_for_day($1::date)', ['2026-12-11']).then((r) => r.rows[0]);
        eq(cleared.kcal, null, 'no goal from that day on');
        eq(await applyTarget(A, op('14'), 'delete', { date: '2026-12-11' }), 'duplicate', 'the same clear again');

        /* And the goal is the owner's alone: the other account cannot see the row
           this spec wrote, whatever goals it has of its own. */
        const theirs = await as(B, 'select count(*)::int c from public.nutrition_targets where user_id = $1::uuid', [A]).then((r) => r.rows[0].c);
        eq(theirs, 0, 'another account reads the owner goals');
        const mine = await as(A, 'select count(*)::int c from public.nutrition_targets where user_id = $1::uuid and effective_date = $2::date', [A, '2026-12-11']).then((r) => r.rows[0].c);
        eq(mine, 1, 'the owner still has the day it set');
    });
}
