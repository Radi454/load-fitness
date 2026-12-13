/* A row cannot be deleted straight out of a table (13 December 2026, from the
 * independent review of PR #6).
 *
 * Every synced table carried one policy, `for all`, so a DELETE reached the table.
 * A delete that removes the row instead of tombstoning it is invisible to every
 * other device: the pull has no tombstone to hand out, so the meal or the session
 * stays on the other device for ever, and the server has lost the row the person
 * deleted. The app never issues one; the operation functions write `deleted_at`.
 *
 * After this migration a direct DELETE is refused, while reads, inserts and updates
 * still reach the tables the way the pull and the functions need them to.
 *
 * The two checks at the end are the other half of the same claim, and the reason this
 * migration is not simply "no deletes": a person deleting their own meal, session or
 * goal still works, through the operation functions, and the row leaves what a device
 * reads; and the refusal is for the signed-in role only, so a connection with the
 * table owner's rights (the migrations, a service connection) can still remove a row.
 */

const A = '11111111-1111-1111-1111-111111111111';
const B = '22222222-2222-2222-2222-222222222222';

const entry = (id) => ({
    id,
    date: '2026-12-13',
    createdAt: '2026-12-13T20:00:00Z',
    meal: 'snack',
    foodId: 'koshari',
    foodRevision: 1,
    quantity: { amount: 200, unit: 'g' },
    resolved: { amount: 200, unit: 'g' },
    snapshot: { name: { en: 'Koshari', ar: null }, basis: 'per100g' },
});

export default async function run({ q, as, check, eq, ok }) {
    const op = (suffix) => `0f0f0000-0000-4000-8000-00000000${suffix}`;
    const apply = (opId, kind, payload) =>
        as(A, 'select public.apply_food_op($1::uuid, $2, $3::jsonb) as r', [opId, kind, JSON.stringify(payload)])
            .then((r) => r.rows[0].r);
    const stored = (id) =>
        as(A, 'select deleted_at, rev, meal from public.nutrition_entries where id = $1::uuid', [id])
            .then((r) => r.rows[0] ?? null);
    const directDelete = (uid, table, key, value) =>
        as(uid, `delete from public.${table} where ${key} = $1 returning 1 as one`, [value])
            .then((r) => r.rows.length, () => 0);

    await check('a signed-in account cannot delete its own meal row straight out of the table', async () => {
        const id = '0f0f0000-0000-4000-8000-00000000f001';
        eq(await apply(op('0001'), 'insert', entry(id)), 'applied', 'the meal');
        const before = await stored(id);
        ok(before, 'the row is on the server');

        eq(await directDelete(A, 'nutrition_entries', 'id', id), 0, 'a direct delete changes no row');
        eq(await stored(id), before, 'the row is still there, untouched');
        eq(await directDelete(B, 'nutrition_entries', 'id', id), 0, "and another account's direct delete changes none either");
        eq(await stored(id), before, 'still untouched');
    });

    await check('and cannot remove a tombstone, so the other devices keep learning about the delete', async () => {
        const id = '0f0f0000-0000-4000-8000-00000000f002';
        eq(await apply(op('0010'), 'insert', entry(id)), 'applied', 'the meal');
        eq(await apply(op('0011'), 'delete', { id }), 'applied', 'the delete through the operation');
        const tomb = await stored(id);
        ok(tomb.deleted_at, 'the tombstone is on the server');

        eq(await directDelete(A, 'nutrition_entries', 'id', id), 0, 'a direct delete of the tombstone changes no row');
        eq(await stored(id), tomb, 'the tombstone is still there for the next pull');
    });

    await check('the same holds for a session and for a goal', async () => {
        const session = '0f0f0000-0000-4000-8000-00000000f003';
        eq(await as(A, 'select public.apply_session_op($1::uuid, $2, $3::jsonb) as r',
            [op('0020'), 'insert', JSON.stringify({ id: session, name: 'Push', startedAt: 1765400000000, endedAt: 1765403600000, entries: [] })])
            .then((r) => r.rows[0].r), 'applied', 'the session');
        eq(await directDelete(A, 'workout_sessions', 'id', session), 0, 'a direct delete of the session changes no row');
        eq(await as(A, 'select count(*)::int c from public.workout_sessions where id = $1::uuid', [session]).then((r) => r.rows[0].c), 1, 'the session is still there');

        const day = '2027-11-09';
        eq(await as(A, 'select public.apply_target_op($1::uuid, $2, $3::jsonb) as r', [op('0021'), 'insert', JSON.stringify({ date: day, kcal: 2300 })])
            .then((r) => r.rows[0].r), 'applied', 'the goal');
        eq(await directDelete(A, 'nutrition_targets', 'effective_date', day), 0, 'a direct delete of the goal changes no row');
        eq(await as(A, 'select kcal from public.nutrition_targets where user_id = $1::uuid and effective_date = $2::date', [A, day])
            .then((r) => r.rows[0]?.kcal ?? null), 2300, 'the goal is still there');
    });

    await check('reads and edits still reach the table: the pull and the functions need them', async () => {
        const id = '0f0f0000-0000-4000-8000-00000000f004';
        eq(await apply(op('0030'), 'insert', entry(id)), 'applied', 'the meal');
        eq(await as(A, 'select count(*)::int c from public.nutrition_entries where id = $1::uuid', [id]).then((r) => r.rows[0].c), 1, 'a direct read still sees it');
        const updated = await as(A, "update public.nutrition_entries set meal = 'lunch' where id = $1::uuid returning 1 as one", [id]).then((r) => r.rows.length);
        eq(updated, 1, 'a direct update still changes its own row');
        eq((await stored(id)).meal, 'lunch', 'and the change is there');
    });

    /* The delete a person actually makes: the log's delete, the session's delete, the
       settings screen's clear. Each one goes through the operation function, leaves a
       tombstone for the other devices, and takes the row out of what this device reads.
       Nothing here goes near a direct DELETE, which is the point. */
    await check("the person's own delete still works through the operation path, and the row leaves the live read", async () => {
        const id = '0f0f0000-0000-4000-8000-00000000f005';
        eq(await apply(op('0040'), 'insert', entry(id)), 'applied', 'the meal');
        eq(await apply(op('0041'), 'delete', { id }), 'applied', 'the delete the log offers');
        ok((await stored(id)).deleted_at, 'it left a tombstone, which is what the other devices learn from');
        eq(await as(A, 'select count(*)::int c from public.nutrition_entries where id = $1::uuid and deleted_at is null', [id])
            .then((r) => r.rows[0].c), 0, 'and the row is gone from what a device reads');

        const session = '0f0f0000-0000-4000-8000-00000000f006';
        const sessionOp = (opId, kind) =>
            as(A, 'select public.apply_session_op($1::uuid, $2, $3::jsonb) as r',
                [opId, kind, JSON.stringify({ id: session, name: 'Pull', startedAt: 1765400000000, endedAt: 1765403600000, entries: [] })])
                .then((r) => r.rows[0].r);
        eq(await sessionOp(op('0042'), 'insert'), 'applied', 'the session');
        eq(await sessionOp(op('0043'), 'delete'), 'applied', 'deleting the session');
        eq(await as(A, 'select count(*)::int c from public.workout_sessions where id = $1::uuid and deleted_at is null', [session])
            .then((r) => r.rows[0].c), 0, 'and the session is gone from what a device reads');

        const day = '2027-12-02';
        eq(await as(A, 'select public.apply_target_op($1::uuid, $2, $3::jsonb) as r', [op('0044'), 'insert', JSON.stringify({ date: day, kcal: 2500 })])
            .then((r) => r.rows[0].r), 'applied', 'the goal');
        eq(await as(A, 'select public.apply_target_op($1::uuid, $2, $3::jsonb) as r', [op('0045'), 'delete', JSON.stringify({ date: day })])
            .then((r) => r.rows[0].r), 'applied', 'clearing the goal');
        eq(await as(A, 'select kcal from public.target_for_day($1::date)', [day]).then((r) => r.rows[0]?.kcal ?? null), null,
            'and the day has no goal any more');
    });

    await check('the refusal is for the signed-in role only: the owner connection still removes a row', async () => {
        const id = '0f0f0000-0000-4000-8000-00000000f007';
        eq(await apply(op('0050'), 'insert', entry(id)), 'applied', 'the meal');
        /* `q` runs as the table owner, which is what the migrations and a service
           connection use: the privilege was taken from `authenticated`, not from the
           owner, and row level security does not apply to it. */
        const removed = await q('delete from public.nutrition_entries where id = $1::uuid returning 1 as one', [id])
            .then((r) => r.rows.length);
        eq(removed, 1, 'the owner connection deletes the row');
        eq(await stored(id), null, 'and it is gone');
    });
}
