/* A finished workout goes up in one operation (decision 1: the open session stays
 * local, and its sets sync with the session once it is finished).
 *
 * The failures these checks catch: a session that lands without its sets, a replay
 * that doubles the sets, and a set that arrives edited rather than as the event it
 * is.
 */

const A = '11111111-1111-1111-1111-111111111111';
const B = '22222222-2222-2222-2222-222222222222';

const session = (over = {}) => ({
    id: 'abababab-0000-4000-8000-000000000001',
    name: 'Push',
    startedAt: 1765400000000,
    endedAt: 1765403600000,
    planId: 'ppl',
    planDay: 2,
    entries: [
        {
            id: 'abababab-0000-4000-8000-000000000011',
            exerciseId: 'bench-press',
            position: 0,
            targetLow: 8,
            targetHigh: 12,
            rest: 120,
            active: 40,
            sets: [
                { id: 'abababab-0000-4000-8000-000000000021', position: 0, reps: 8, weight: 60, rir: 2, kind: 'work', done: true, loggedAt: 1765400100000 },
                { id: 'abababab-0000-4000-8000-000000000022', position: 1, reps: 8, weight: 60, rir: 1, kind: 'work', done: true, loggedAt: 1765400300000 },
            ],
        },
        {
            id: 'abababab-0000-4000-8000-000000000012',
            exerciseId: 'overhead-press',
            position: 1,
            targetLow: 8,
            targetHigh: 10,
            rest: 90,
            active: 35,
            sets: [
                { id: 'abababab-0000-4000-8000-000000000023', position: 0, reps: 10, weight: 30, rir: 3, kind: 'work', done: true, loggedAt: 1765400500000 },
            ],
        },
    ],
    ...over,
});

export default async function run({ as, check, eq, ok, rejects }) {
    const upload = (uid, op, kind, payload) =>
        as(uid, 'select public.apply_session_op($1::uuid, $2, $3::jsonb) as r', [op, kind, JSON.stringify(payload)])
            .then((r) => r.rows[0].r);

    /** Rows this session owns, so the counts do not depend on what other specs left behind. */
    const counts = (uid, sessionId) =>
        as(uid, `select
            (select count(*)::int from public.workout_sessions where id = $1::uuid) as sessions,
            (select count(*)::int from public.workout_entries where session_id = $1::uuid) as entries,
            (select count(*)::int from public.workout_sets s
              join public.workout_entries e on e.id = s.entry_id
             where e.session_id = $1::uuid) as sets`, [sessionId]).then((r) => r.rows[0]);

    const FIRST = 'abababab-0000-4000-8000-000000000001';

    await check('a finished session goes up with its entries and its logged sets in one call', async () => {
        eq(await upload(A, 'abababab-0000-4000-8000-0000000000f1', 'insert', session()), 'applied', 'the upload');
        const c = await counts(A, FIRST);
        eq([c.sessions, c.entries, c.sets], [1, 2, 3], 'rows written');

        const row = (await as(A, `select name, ended_at, plan_id, plan_day from public.workout_sessions where id = $1::uuid`,
            ['abababab-0000-4000-8000-000000000001'])).rows[0];
        eq([row.name, Number(row.ended_at), row.plan_id, row.plan_day], ['Push', 1765403600000, 'ppl', 2], 'the session record');

        const set = (await as(A, `select reps, weight, rir, kind, done, logged_at from public.workout_sets where id = $1::uuid`,
            ['abababab-0000-4000-8000-000000000021'])).rows[0];
        eq([set.reps, Number(set.weight), Number(set.rir), set.kind, set.done, Number(set.logged_at)], [8, 60, 2, 'work', true, 1765400100000], 'the set');
    });

    await check('the same workout uploaded again under a new op id changes nothing', async () => {
        const before = await counts(A, FIRST);
        eq(await upload(A, 'abababab-0000-4000-8000-0000000000f2', 'insert', session()), 'duplicate', 'the replay');
        eq(await counts(A, FIRST), before, 'the replay wrote rows');
    });

    await check('the same op id twice is a duplicate', async () => {
        eq(await upload(A, 'abababab-0000-4000-8000-0000000000f1', 'insert', session()), 'duplicate', 'the same op');
    });

    await check('an undone set travels as a tombstone with the session', async () => {
        const s = session({
            id: 'abababab-0000-4000-8000-000000000002',
            entries: [{
                id: 'abababab-0000-4000-8000-000000000013',
                exerciseId: 'row',
                position: 0,
                targetLow: 8,
                targetHigh: 12,
                rest: 90,
                active: 35,
                sets: [
                    { id: 'abababab-0000-4000-8000-000000000024', position: 0, reps: 10, weight: 40, rir: 2, kind: 'work', done: true, loggedAt: 1765400600000, deletedAt: '2026-12-10T19:00:00Z' },
                ],
            }],
        });
        eq(await upload(A, 'abababab-0000-4000-8000-0000000000f3', 'insert', s), 'applied', 'the upload');
        const row = (await as(A, 'select deleted_at, rev from public.workout_sets where id = $1::uuid',
            ['abababab-0000-4000-8000-000000000024'])).rows[0];
        ok(row.deleted_at !== null, 'the undone set arrived as a live set');
        eq(row.rev, 1, 'a tombstone is not an edit');
    });

    await check('another account cannot attach rows to a session it does not own', async () => {
        /* Account A's session id, but entry and set ids nobody has used. If the
           upload went through, these would land on A's session as B's rows. */
        const squatted = session({
            entries: [{
                id: 'abababab-0000-4000-8000-000000000091',
                exerciseId: 'row',
                position: 0,
                targetLow: 8,
                targetHigh: 12,
                rest: 90,
                active: 35,
                sets: [{ id: 'abababab-0000-4000-8000-000000000092', position: 0, reps: 10, weight: 40, rir: 2, kind: 'work', done: true, loggedAt: 1765400700000 }],
            }],
        });
        eq(await upload(B, 'abababab-0000-4000-8000-0000000000f4', 'insert', squatted), 'duplicate', 'the same session id from another account');
        eq((await counts(B, FIRST)).sessions, 0, 'another account sees the session');
        eq((await counts(A, FIRST)).entries, 2, 'entries hanging off the session');

        const seen = (uid) => as(uid, 'select count(*)::int as n from public.workout_entries where id = $1::uuid',
            ['abababab-0000-4000-8000-000000000091']).then((r) => r.rows[0].n);
        eq([await seen(A), await seen(B)], [0, 0], 'the squatted entry exists');
    });

    await check('a session is uploaded once, and a bad payload is refused', async () => {
        await rejects(() => upload(A, 'abababab-0000-4000-8000-0000000000f5', 'update', session()), 'an unsupported kind');
        await rejects(() => upload(A, 'abababab-0000-4000-8000-0000000000f6', 'insert', session({ id: undefined })), 'a session without an id');
    });
}
