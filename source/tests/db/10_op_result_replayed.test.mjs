/* The operation records the answer it gave, and a retry is told that answer again
 * (13 December 2026, from the independent review of PR #6).
 *
 * The defect: the op id was written before the answer was known, so every retry
 * answered `duplicate` whatever the first call had said. A refusal is the case that
 * hurts. The device is told `conflict_rev` so it refetches the row and re-applies on
 * the revision it now holds; if that answer is lost on the way back, the retry comes
 * back `duplicate`, the outbox settles it as success, and the person's edit is gone
 * from the server with nothing left to retry.
 *
 * Each check below is one refusal, replayed: the first answer, then the same op id
 * again, then the row it was about. The last check is the case that must not change:
 * an operation that landed still answers `duplicate` when it is replayed, because
 * that is the true statement about the second call.
 */

const A = '11111111-1111-1111-1111-111111111111';
const B = '22222222-2222-2222-2222-222222222222';

const entry = (id, over = {}) => ({
    id,
    date: '2026-12-12',
    createdAt: '2026-12-12T18:00:00Z',
    meal: 'dinner',
    foodId: 'ful-medames',
    foodRevision: 1,
    quantity: { amount: 250, unit: 'g' },
    resolved: { amount: 250, unit: 'g' },
    snapshot: { name: { en: 'Ful', ar: null }, basis: 'per100g' },
    ...over,
});

export default async function run({ as, check, eq }) {
    const op = (suffix) => `0c0c0000-0000-4000-8000-00000000${suffix}`;
    const apply = (uid, opId, kind, payload) =>
        as(uid, 'select public.apply_food_op($1::uuid, $2, $3::jsonb) as r', [opId, kind, JSON.stringify(payload)])
            .then((r) => r.rows[0].r);
    const applyTarget = (uid, opId, kind, payload) =>
        as(uid, 'select public.apply_target_op($1::uuid, $2, $3::jsonb) as r', [opId, kind, JSON.stringify(payload)])
            .then((r) => r.rows[0].r);
    const stored = (uid, id) =>
        as(uid, `select deleted_at, rev, quantity, meal from public.nutrition_entries where id = $1::uuid`, [id])
            .then((r) => r.rows[0] ?? null);
    const recorded = (uid, opId) =>
        as(uid, 'select result from public.op_ids where user_id = $1::uuid and op_id = $2::uuid', [uid, opId])
            .then((r) => r.rows[0]?.result ?? null);

    await check('a refused insert is refused again when the same op id comes back', async () => {
        const id = '0c0c0000-0000-4000-8000-00000000c001';
        eq(await apply(A, op('0001'), 'insert', entry(id)), 'applied', 'the owner logs it');
        const before = await stored(A, id);

        const refused = op('0002');
        eq(await apply(B, refused, 'insert', entry(id)), 'conflict_rev', 'another account tries the same id');
        eq(await apply(B, refused, 'insert', entry(id)), 'conflict_rev', 'the same op id again, after a lost answer');
        eq(await recorded(B, refused), 'conflict_rev', 'and the refusal is what the op recorded');

        eq(await stored(A, id), before, "the owner's row");
        eq(await as(B, 'select count(*)::int c from public.nutrition_entries where id = $1::uuid', [id]).then((r) => r.rows[0].c), 0,
            'and nothing of the other account was written');
    });

    await check('a refused edit is refused again, and the row it was about did not move', async () => {
        const id = '0c0c0000-0000-4000-8000-00000000c002';
        eq(await apply(A, op('0010'), 'insert', entry(id)), 'applied', 'the meal');
        eq(await apply(A, op('0011'), 'update', entry(id, { baseRev: 1, quantity: { amount: 300, unit: 'g' } })), 'applied', 'an edit to rev 2');

        /* The second device edits on the revision it saw before that edit. */
        const stale = op('0012');
        const staleEdit = entry(id, { baseRev: 1, quantity: { amount: 900, unit: 'g' } });
        eq(await apply(A, stale, 'update', staleEdit), 'conflict_rev', 'an edit on a revision that moved');
        eq(await apply(A, stale, 'update', staleEdit), 'conflict_rev', 'the same op id again');
        eq(await recorded(A, stale), 'conflict_rev', 'the recorded answer');

        const row = await stored(A, id);
        eq(row.rev, 2, 'one revision, not two');
        eq(row.quantity.amount, 300, 'and the losing edit never landed');
    });

    await check('an edit of a deleted meal is refused as deleted again', async () => {
        const id = '0c0c0000-0000-4000-8000-00000000c003';
        eq(await apply(A, op('0020'), 'insert', entry(id)), 'applied', 'the meal');
        eq(await apply(A, op('0021'), 'delete', { id }), 'applied', 'deleting it on another device');
        const gone = await stored(A, id);

        const late = op('0022');
        const lateEdit = entry(id, { baseRev: 1, quantity: { amount: 400, unit: 'g' } });
        eq(await apply(A, late, 'update', lateEdit), 'conflict_deleted', 'the late edit');
        eq(await apply(A, late, 'update', lateEdit), 'conflict_deleted', 'the same op id again');
        eq(await stored(A, id), gone, 'the tombstone is untouched');
    });

    await check('a refused goal is refused again, and the day keeps the goal it had', async () => {
        const day = '2027-08-02';
        eq(await applyTarget(A, op('0030'), 'insert', { date: day, kcal: 2100 }), 'applied', 'the first goal');

        const second = op('0031');
        eq(await applyTarget(A, second, 'insert', { date: day, kcal: 2600 }), 'conflict_rev', 'a second goal on the same day');
        eq(await applyTarget(A, second, 'insert', { date: day, kcal: 2600 }), 'conflict_rev', 'the same op id again');
        eq(await recorded(A, second), 'conflict_rev', 'the recorded answer');

        eq(await as(A, 'select kcal, rev from public.nutrition_targets where user_id = $1::uuid and effective_date = $2::date', [A, day])
            .then((r) => r.rows[0]), { kcal: 2100, rev: 1 }, 'the day still holds the first goal, at one revision');
    });

    await check('an operation that landed still answers duplicate when it is replayed', async () => {
        const id = '0c0c0000-0000-4000-8000-00000000c004';
        const landed = op('0040');
        eq(await apply(A, landed, 'insert', entry(id)), 'applied', 'the insert');
        const row = await stored(A, id);
        eq(await apply(A, landed, 'insert', entry(id)), 'duplicate', 'the same op id again: nothing changed now');
        eq(await stored(A, id), row, 'and the row is where the first call left it');
        eq(await recorded(A, landed), 'applied', 'what the op recorded');
    });
}
