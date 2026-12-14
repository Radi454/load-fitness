/* The two answers an insert has to give at once (11 December 2026).
 *
 * Two migrations met on one night: one taught an insert to revive a meal the person
 * had deleted, the other taught it to stop answering as an existence oracle and to
 * stop claiming a delete that changed nothing. By timestamp only one of them could
 * be in force, so this spec pins the function that carries both, and it pins the
 * cases that exist only once both are present:
 *
 *   1. the same account deletes a meal and logs it again under the same id, and gets
 *      one revived row rather than a duplicate, a refusal, or a second copy;
 *   2. another account inserting that same id is told conflict_rev and writes
 *      nothing, which is also what keeps the id from answering as an oracle;
 *   3. the tombstone this all runs against is written before the reconciled function
 *      is called, so the revive is proved on a database that already carries the row
 *      a device would have left behind, not only on a fresh one.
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

export default async function run({ as, check, eq }) {
    const op = (suffix) => `f00d0000-0000-4000-8000-00000001${suffix}`;
    const apply = (uid, op, kind, payload) =>
        as(uid, 'select public.apply_food_op($1::uuid, $2, $3::jsonb) as r', [op, kind, JSON.stringify(payload)])
            .then((r) => r.rows[0].r);

    const stored = (uid, id) =>
        as(uid, `select id, deleted_at, rev, quantity, to_char(log_date, 'YYYY-MM-DD') as day
                   from public.nutrition_entries where id = $1::uuid`, [id]).then((r) => r.rows[0] ?? null);

    const rows = (uid, id) =>
        as(uid, 'select count(*)::int c from public.nutrition_entries where id = $1::uuid and user_id = $2::uuid', [id, uid])
            .then((r) => r.rows[0].c);

    await check('a meal deleted and logged again under the same id comes back as one revived row', async () => {
        const id = 'aaaaaaaa-1111-4000-8000-000000000001';
        eq(await apply(A, op('1000'), 'insert', entry(id)), 'applied', 'the meal');
        eq(await apply(A, op('1001'), 'delete', { id }), 'applied', 'deleting it');
        eq((await stored(A, id)).deleted_at === null, false, 'the row is a tombstone');

        /* A stale insert first: baseRev 0 against a tombstone at revision 2 is a retry
           that knows nothing about the delete, and the gate refuses it without moving
           the tombstone. This is the pair to the undo below, in one place. */
        eq(await apply(A, op('1003'), 'insert', entry(id, { baseRev: 0 })), 'duplicate', 'an insert that knows nothing about the tombstone');
        const stillGone = await stored(A, id);
        eq(stillGone.deleted_at === null, false, 'still a tombstone after the refusal');
        eq(stillGone.rev, 2, 'and its revision did not move');

        /* The undo: the same entry id, the same record, a new operation, carrying the
           tombstone's revision (baseRev 2), which is what the device records on a delete. */
        eq(await apply(A, op('1002'), 'insert', entry(id, { baseRev: 2, quantity: { amount: 300, unit: 'g' } })), 'applied', 'logging it again');
        const back = await stored(A, id);
        eq(back.deleted_at, null, 'the row is live again');
        eq(back.quantity.amount, 300, 'with the amount the person just logged');
        eq(back.day, '2026-12-11', 'on the day they logged it');
        eq(await rows(A, id), 1, 'one row, not a second copy');
        eq(back.rev, 3, 'insert, delete, revive: three revisions of one row');
    });

    await check('the same insert replayed is a duplicate, and a delete of a tombstone changes nothing', async () => {
        const id = 'aaaaaaaa-1111-4000-8000-000000000002';
        eq(await apply(A, op('1010'), 'insert', entry(id)), 'applied', 'the meal');
        eq(await apply(A, op('1010'), 'insert', entry(id)), 'duplicate', 'the same operation again');
        eq(await apply(A, op('1011'), 'delete', { id }), 'applied', 'deleting it');
        eq(await apply(A, op('1012'), 'delete', { id }), 'duplicate', 'deleting it twice');
        eq((await stored(A, id)).rev, 2, 'the second delete did not move the revision');
    });

    await check('another account inserting that id is refused as a revision conflict and writes nothing', async () => {
        const id = 'aaaaaaaa-1111-4000-8000-000000000003';
        eq(await apply(A, op('1020'), 'insert', entry(id)), 'applied', 'the owner logs it');
        const before = await stored(A, id);

        eq(await apply(B, op('1021'), 'insert', entry(id)), 'conflict_rev', 'another account tries the same id');
        eq(await rows(B, id), 0, 'nothing of theirs was written');
        const after = await stored(A, id);
        eq(after.rev, before.rev, 'the owner row did not move');
        eq(after.quantity.amount, 250, 'and its values are untouched');

        /* The refusal is indistinguishable from an ordinary revision conflict, which
           is what keeps it from answering whether the id exists. */
        const stranger = 'aaaaaaaa-1111-4000-8000-0000000000ff';
        eq(await apply(B, op('1022'), 'insert', entry(stranger)), 'applied', 'an id nobody holds is simply theirs');
        eq(await apply(B, op('1023'), 'update', entry(id, { baseRev: 1 })), 'conflict_rev', 'an edit to a row they cannot see');
    });

    /* A device that deleted this meal before this change never learned the tombstone's
       revision, so its undo arrives at baseRev 0 and the gate refuses it: the meal stays
       deleted. That is the accepted behaviour, not a fixture to align, and it is a named
       limit in the preview guide. */
    await check('an undo from a device that deleted before this change is refused, and the meal stays deleted', async () => {
        const id = 'aaaaaaaa-1111-4000-8000-000000000004';
        /* The state a device leaves behind: a row written by the earlier definition and
           tombstoned there, sitting in the table before this function ever runs. */
        await as(A, `insert into public.nutrition_entries
                        (id, user_id, log_date, created_at, meal, food_id, food_revision, quantity, resolved, snapshot, deleted_at, rev)
                     values ($1::uuid, $2::uuid, '2026-12-10', '2026-12-10T19:00:00Z', 'dinner', 'ful-medames', 1,
                             '{"amount":200,"unit":"g"}'::jsonb, '{"amount":200,"unit":"g"}'::jsonb,
                             '{"name":{"en":"Ful","ar":null},"basis":"per100g"}'::jsonb, now(), 2)`, [id, A]);
        eq((await stored(A, id)).deleted_at === null, false, 'the pre-existing tombstone');

        eq(await apply(A, op('1030'), 'insert', entry(id)), 'duplicate', 'an undo that carries no revision, refused');
        const back = await stored(A, id);
        eq(back.deleted_at === null, false, 'still a tombstone');
        eq(back.rev, 2, 'and its revision did not move');
        eq(await rows(A, id), 1, 'still one row, not copied');
    });

    /* The gate lets an insert through when it is at least as new as the tombstone, so a
       base newer than the stored revision is reachable. The revive then has to land on
       the revision the device will record (baseRev + 1) rather than stored + 1, or the
       device is ahead of the server and its very next edit is refused for no reason the
       person can see. Proven by the edit that follows the undo. */
    await check('a revive from a base newer than the tombstone lands where the device will record', async () => {
        const id = 'aaaaaaaa-1111-4000-8000-000000000005';
        eq(await apply(A, op('1040'), 'insert', entry(id)), 'applied', 'the meal at rev 1');
        eq(await apply(A, op('1041'), 'update', entry(id, { baseRev: 1, quantity: { amount: 300, unit: 'g' } })), 'applied', 'an edit to rev 2');
        eq(await apply(A, op('1042'), 'update', entry(id, { baseRev: 2, quantity: { amount: 400, unit: 'g' } })), 'applied', 'an edit to rev 3');
        eq(await apply(A, op('1043'), 'update', entry(id, { baseRev: 3, quantity: { amount: 500, unit: 'g' } })), 'applied', 'an edit to rev 4');
        eq(await apply(A, op('1044'), 'delete', { id }), 'applied', 'deleting it leaves a tombstone at rev 5');
        eq((await stored(A, id)).rev, 5, 'the tombstone is at 5');

        eq(await apply(A, op('1045'), 'insert', entry(id, { baseRev: 9 })), 'applied', 'an undo from a base newer than the tombstone');
        const live = await stored(A, id);
        eq(live.deleted_at, null, 'live again');
        eq(live.rev, 10, 'greatest(5, 9) + 1: the revision the device records, not stored + 1');

        eq(await apply(A, op('1046'), 'update', entry(id, { baseRev: 10, quantity: { amount: 600, unit: 'g' } })), 'applied', 'the edit the device sends next');
        eq((await stored(A, id)).rev, 11, 'and it lands at 11 rather than being refused');
    });
}
