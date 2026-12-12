/* Deleting a session is an operation, and it stays a tombstone (decided 10 December
 * 2026: the record is not revived, "log it again" is a new record with a new id).
 *
 * The failures these checks catch: a delete that reaches one device and not the other,
 * a replay that deletes something else, and a delete that answers "applied" while the
 * row is still there for the next pull to hand back.
 */

const A = '11111111-1111-1111-1111-111111111111';
const B = '22222222-2222-2222-2222-222222222222';

const SESSION = 'cdcdcdcd-0000-4000-8000-000000000001';

const session = (over = {}) => ({
    id: SESSION,
    name: 'Push',
    startedAt: 1765400000000,
    endedAt: 1765403600000,
    planId: 'ppl',
    planDay: 2,
    entries: [
        {
            id: 'cdcdcdcd-0000-4000-8000-000000000011',
            exerciseId: 'bench-press',
            position: 0,
            targetLow: 8,
            targetHigh: 12,
            rest: 120,
            active: 40,
            sets: [
                { id: 'cdcdcdcd-0000-4000-8000-000000000021', position: 0, reps: 8, weight: 60, rir: 2, kind: 'work', done: true, loggedAt: 1765400100000 },
            ],
        },
    ],
    ...over,
});

export default async function run({ as, check, eq, ok, rejects }) {
    const send = (uid, op, kind, payload) =>
        as(uid, 'select public.apply_session_op($1::uuid, $2, $3::jsonb) as r', [op, kind, JSON.stringify(payload)])
            .then((r) => r.rows[0].r);

    const tombstone = (uid) =>
        as(uid, 'select deleted_at, rev from public.workout_sessions where id = $1::uuid', [SESSION])
            .then((r) => r.rows[0] ?? null);

    await check('a delete leaves the row behind with its tombstone and no revival', async () => {
        eq(await send(A, 'cdcdcdcd-0000-4000-8000-0000000000a1', 'insert', session()), 'applied', 'the upload');
        eq(await send(A, 'cdcdcdcd-0000-4000-8000-0000000000a2', 'delete', { id: SESSION }), 'applied', 'the delete');

        const row = await tombstone(A);
        ok(row !== null, 'the row was removed instead of tombstoned');
        ok(row.deleted_at !== null, 'the tombstone is missing');
        eq(row.rev, 2, 'a delete is one revision of the record');

        /* The sets stay: a device that was offline learns the session is gone, and the
           rows it already has are not half-deleted. */
        const sets = await as(A, `select count(*)::int as n from public.workout_sets s
            join public.workout_entries e on e.id = s.entry_id where e.session_id = $1::uuid`, [SESSION]);
        eq(sets.rows[0].n, 1, 'the logged set was deleted with the session');
    });

    await check('the same delete twice is a duplicate, and does not bump the record again', async () => {
        const before = await tombstone(A);
        eq(await send(A, 'cdcdcdcd-0000-4000-8000-0000000000a3', 'delete', { id: SESSION }), 'duplicate', 'the second delete');
        const after = await tombstone(A);
        eq(after.rev, before.rev, 'a duplicate changed the record');
        eq(after.deleted_at, before.deleted_at, 'a duplicate moved the tombstone');
    });

    await check('a replay of the first delete is a duplicate by its op id', async () => {
        eq(await send(A, 'cdcdcdcd-0000-4000-8000-0000000000a2', 'delete', { id: SESSION }), 'duplicate', 'the same op id');
    });

    await check('a delete for a session that was never on the server changes nothing', async () => {
        eq(await send(A, 'cdcdcdcd-0000-4000-8000-0000000000a4', 'delete', { id: 'cdcdcdcd-0000-4000-8000-0000000000ff' }), 'duplicate', 'an unknown session');
    });

    await check('another account cannot delete this session', async () => {
        eq(await send(B, 'cdcdcdcd-0000-4000-8000-0000000000a5', 'delete', { id: SESSION }), 'duplicate', 'the delete from another account');
        const row = await as(A, 'select deleted_at, rev from public.workout_sessions where id = $1::uuid', [SESSION]);
        eq(row.rows[0].rev, 2, 'another account changed the record');
    });

    await check('the delete moves the row past the cursor a pull is reading', async () => {
        /* A device that polled before the delete has to see the tombstone, not the row
           as it was. sync_xid is what the pull filters on, so it has to move. */
        const before = await as(A, `select sync_xid::text as x from public.workout_sessions where id = $1::uuid`, [SESSION]);
        eq(await send(A, 'cdcdcdcd-0000-4000-8000-0000000000a7', 'insert', session({ id: 'cdcdcdcd-0000-4000-8000-000000000002' })), 'applied', 'a second upload');
        const inserted = await as(A, `select sync_xid::text as x from public.workout_sessions where id = $1::uuid`, ['cdcdcdcd-0000-4000-8000-000000000002']);
        eq(await send(A, 'cdcdcdcd-0000-4000-8000-0000000000a8', 'delete', { id: 'cdcdcdcd-0000-4000-8000-000000000002' }), 'applied', 'its delete');
        const after = await as(A, `select sync_xid::text as x from public.workout_sessions where id = $1::uuid`, ['cdcdcdcd-0000-4000-8000-000000000002']);
        ok(BigInt(after.rows[0].x) > BigInt(inserted.rows[0].x), 'the tombstone did not move the row past the cursor');
        ok(before.rows[0].x.length > 0, 'the earlier tombstone is still readable');
    });

    await check('a kind other than insert and delete is refused', async () => {
        await rejects(() => send(A, 'cdcdcdcd-0000-4000-8000-0000000000a9', 'update', session()), 'an unsupported kind');
    });
}
