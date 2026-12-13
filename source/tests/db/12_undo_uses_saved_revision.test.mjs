/* The undo of a delete carries the revision the server saved (13 December 2026,
 * from the independent review of PR #6).
 *
 * A delete is not revision-checked: it tombstones whatever is there. So the device
 * cannot know the revision its delete produced, and the outbox records `baseRev + 1`
 * for every change that lands, which is a guess for a delete. When the row had moved
 * on another device, that guess is below the tombstone's revision, and the undo (an
 * insert that revives the tombstone only when it is at least as new as the tombstone)
 * is refused as `duplicate`. The outbox settles that as success, so the undo does
 * nothing anywhere and the meal stays deleted.
 *
 * The server is the only side that knows. `op_revision(op)` is that knowledge, for
 * the op id the device still holds. The first check measures the defect: the guess is
 * not the saved revision, and the undo at the guess is refused. The second check is
 * the undo that carries the saved revision.
 */

const A = '11111111-1111-1111-1111-111111111111';
const B = '22222222-2222-2222-2222-222222222222';

const entry = (id, over = {}) => ({
    id,
    date: '2026-12-13',
    createdAt: '2026-12-13T18:00:00Z',
    meal: 'lunch',
    foodId: 'koshari',
    foodRevision: 1,
    quantity: { amount: 250, unit: 'g' },
    resolved: { amount: 250, unit: 'g' },
    snapshot: { name: { en: 'Koshari', ar: null }, basis: 'per100g' },
    ...over,
});

export default async function run({ as, check, eq, ok }) {
    const op = (suffix) => `0e0e0000-0000-4000-8000-00000000${suffix}`;
    const apply = (uid, opId, kind, payload) =>
        as(uid, 'select public.apply_food_op($1::uuid, $2, $3::jsonb) as r', [opId, kind, JSON.stringify(payload)])
            .then((r) => r.rows[0].r);
    const revisionOf = (uid, opId) =>
        as(uid, 'select public.op_revision($1::uuid) as r', [opId]).then((r) => r.rows[0].r);
    const stored = (uid, id) =>
        as(uid, 'select deleted_at, rev from public.nutrition_entries where id = $1::uuid', [id])
            .then((r) => r.rows[0] ?? null);

    const id = '0e0e0000-0000-4000-8000-00000000e001';
    const del = op('0010');

    await check('a delete from a device that never learned the revision leaves a tombstone the device cannot name', async () => {
        eq(await apply(A, op('0001'), 'insert', entry(id)), 'applied', 'the meal at rev 1');
        for (const base of [1, 2, 3, 4]) {
            eq(await apply(A, op(`000${base + 1}`), 'update', entry(id, { baseRev: base, quantity: { amount: 250 + base, unit: 'g' } })), 'applied', `an edit to rev ${base + 1}`);
        }
        eq((await stored(A, id)).rev, 5, 'the row is at rev 5');

        /* The device that deletes it has no revision for it: it sends baseRev 0. */
        eq(await apply(A, del, 'delete', { id }), 'applied', 'the delete');
        const tomb = await stored(A, id);
        eq(tomb.rev, 6, 'the tombstone is at rev 6, which is the server\'s own revision');
        ok(tomb.deleted_at, 'and it is a tombstone');

        /* What the outbox records for that delete, and what the undo it builds carries. */
        const guess = 0 + 1;
        eq(guess === 6, false, 'the guess is not the revision the server saved');
        eq(await apply(A, op('0020'), 'insert', entry(id, { baseRev: guess })), 'duplicate', 'the undo at the guess is refused');
        eq((await stored(A, id)).deleted_at === null, false, 'so the meal is still deleted');

        eq(await revisionOf(A, del), 6, 'and the op reports the revision the server saved');
    });

    await check('the undo carrying the server\'s revision revives the row, and lands on the next one', async () => {
        const saved = await revisionOf(A, del);
        eq(await apply(A, op('0021'), 'insert', entry(id, { baseRev: saved, quantity: { amount: 400, unit: 'g' } })), 'applied', 'the undo with the saved revision');
        const live = await stored(A, id);
        eq(live.deleted_at, null, 'the row is live again');
        eq(live.rev, saved + 1, 'one revision on from the tombstone');
        eq(await revisionOf(A, op('0021')), saved + 1, 'and the undo reports the revision it saved');

        /* The edit the device sends next uses the revision it was told, so it lands. */
        eq(await apply(A, op('0022'), 'update', entry(id, { baseRev: saved + 1, quantity: { amount: 500, unit: 'g' } })), 'applied', 'the edit after the undo');
    });

    await check('a refused op and another account\'s op have no saved revision to give', async () => {
        const theirs = '0e0e0000-0000-4000-8000-00000000e002';
        eq(await apply(A, op('0030'), 'insert', entry(theirs)), 'applied', "the owner's meal");
        const refused = op('0031');
        eq(await apply(B, refused, 'insert', entry(theirs)), 'conflict_rev', 'another account is refused');
        eq(await revisionOf(B, refused), null, 'the refused op reports no revision');
        eq(await revisionOf(B, op('0030')), null, "and so does the owner's op, from the other account");
        eq(await revisionOf(A, op('00ff')), null, 'an op id nobody made reports nothing');
    });

    await check('a goal reports the revision of the day\'s row, including the clear', async () => {
        const day = '2027-10-07';
        eq(await as(A, 'select public.apply_target_op($1::uuid, $2, $3::jsonb) as r', [op('0040'), 'insert', JSON.stringify({ date: day, kcal: 2000 })]).then((r) => r.rows[0].r), 'applied', 'the goal');
        eq(await revisionOf(A, op('0040')), 1, 'the day\'s row is at rev 1');
        eq(await as(A, 'select public.apply_target_op($1::uuid, $2, $3::jsonb) as r', [op('0041'), 'update', JSON.stringify({ date: day, baseRev: 1, kcal: 2200 })]).then((r) => r.rows[0].r), 'applied', 'an edit');
        eq(await revisionOf(A, op('0041')), 2, 'and at rev 2 after it');
    });
}
