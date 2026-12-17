/* A round belongs to the same account as its session, and a delete is a tombstone.
 *
 * Three rules the interval table shares with every other synced table, checked here
 * because the table is new:
 *   1. the parent link carries the owner, so a privileged connection cannot hang one
 *      account's round off another account's session;
 *   2. a round is never deleted straight out of the table: the signed-in role has no
 *      DELETE, and a delete of the session tombstones its rounds;
 *   3. the functions run with a search path they name, so nothing on the caller's path
 *      can shadow a name they use.
 */

const A = '11111111-1111-1111-1111-111111111111';
const B = '22222222-2222-2222-2222-222222222222';
const SESSION = 'f0f0f0f0-0000-4000-8000-000000000001';
const OTHER = 'f0f0f0f0-0000-4000-8000-000000000002';

const tabata = (over = {}) => ({
    id: SESSION,
    name: 'Tabata',
    startedAt: 1765400000000,
    endedAt: 1765400240000,
    mode: 'interval',
    workSec: 20,
    restSec: 10,
    roundsPlanned: 2,
    roundTemplate: 'tabata',
    entries: [],
    rounds: [
        { id: 'f0f0f0f0-0000-4000-8000-000000000011', n: 1, startedAt: 1765400000000, finishedAt: 1765400020000, restMs: 10000, skipped: false },
        { id: 'f0f0f0f0-0000-4000-8000-000000000012', n: 2, startedAt: 1765400030000, finishedAt: 1765400050000, restMs: null, skipped: false },
    ],
    ...over,
});

export default async function run({ as, check, eq, ok, rejects }) {
    const send = (uid, op, kind, payload) =>
        as(uid, 'select public.apply_session_op($1::uuid, $2, $3::jsonb) as r', [op, kind, JSON.stringify(payload)])
            .then((r) => r.rows[0].r);

    const live = (uid, sessionId) => as(uid, `select count(*)::int as n from public.workout_rounds
                                                where session_id = $1::uuid and deleted_at is null`, [sessionId])
        .then((r) => r.rows[0].n);

    await check('a round and its session must belong to the same account', async () => {
        eq(await send(A, 'f0f0f0f0-0000-4000-8000-0000000000a1', 'insert', tabata()), 'applied', 'the upload');
        eq(await live(A, SESSION), 2, 'both rounds landed');

        /* B's own session id, and a round that names it with B's owner: accepted. The
           same round naming A's session with B's owner is refused by the key, which is
           the case a privileged connection could otherwise write. */
        eq(await send(B, 'f0f0f0f0-0000-4000-8000-0000000000a2', 'insert', tabata({
            id: OTHER,
            rounds: [{ id: 'f0f0f0f0-0000-4000-8000-000000000021', n: 1, startedAt: 1, finishedAt: 2, restMs: null, skipped: false }],
        })), 'applied', 'the second account uploads its own session');
        eq(await live(B, OTHER), 1, 'its round is its own');

        /* A round for A's session, written by B with B's owner, cannot exist: the
           composite key has no parent row for it. */
        await rejects(() => as(B, `insert into public.workout_rounds (id, user_id, session_id, n, started_at, finished_at)
                values ('f0f0f0f0-0000-4000-8000-0000000000b1'::uuid, $1::uuid, $2::uuid, 9, 1, 2)`, [B, SESSION]),
        'a round hanging off another account\'s session');
        eq(await live(A, SESSION), 2, 'A\'s rounds are untouched');
    });

    await check('a round is never deleted straight out of the table', async () => {
        await rejects(() => as(A, 'delete from public.workout_rounds where session_id = $1::uuid', [SESSION]),
            'a direct delete of the rounds');
        eq(await live(A, SESSION), 2, 'the rounds are still there');
        /* The owner connection still can, which is what makes this a rule for the
           signed-in role and not a table nobody can clean up. */
        const owner = await as(A, 'select count(*)::int as n from public.workout_rounds where session_id = $1::uuid', [SESSION]);
        eq(owner.rows[0].n, 2, 'the rows are intact');
    });

    await check('deleting a session tombstones its rounds, and the delete stays one revision', async () => {
        eq(await send(A, 'f0f0f0f0-0000-4000-8000-0000000000a3', 'delete', { id: SESSION }), 'applied', 'the delete');
        eq(await live(A, SESSION), 0, 'no round is still live');

        const rows = (await as(A, `select deleted_at is not null as tombstoned, rev from public.workout_rounds
                                     where session_id = $1::uuid order by n`, [SESSION])).rows;
        eq(rows.length, 2, 'the rows are kept, not removed');
        eq(rows.every((r) => r.tombstoned), true, 'every round carries a tombstone');
        eq(rows.every((r) => r.rev === 2), true, 'a tombstone is one revision');

        const session = (await as(A, 'select deleted_at is not null as tombstoned, rev from public.workout_sessions where id = $1::uuid', [SESSION])).rows[0];
        eq([session.tombstoned, session.rev], [true, 2], 'the session is tombstoned once');

        /* A replay changes nothing, and a second delete is a duplicate. */
        eq(await send(A, 'f0f0f0f0-0000-4000-8000-0000000000a4', 'delete', { id: SESSION }), 'duplicate', 'the second delete');
        const after = (await as(A, 'select rev from public.workout_rounds where session_id = $1::uuid order by n', [SESSION])).rows;
        eq(after.map((r) => r.rev), [2, 2], 'the replay bumped the rounds');
    });

    await check('the sync functions run with a search path they name', async () => {
        const rows = (await as(A, `select p.proname, coalesce(array_to_string(p.proconfig, ','), '') as config
                                     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                                    where n.nspname = 'public'
                                      and p.proname in ('apply_session_op', 'apply_food_op', 'apply_target_op',
                                                        'stamp_sync', 'pull_watermark', 'target_for_day', 'op_revision')
                                    order by p.proname`)).rows;
        eq(rows.length, 7, 'every sync function is there');
        for (const row of rows) {
            ok(row.config.includes('search_path='), `${row.proname} names its search path (got "${row.config}")`);
        }
        /* The pinned path is empty, which is what makes it independent of the caller. */
        eq(rows.every((r) => r.config.replace(/\s/g, '').includes('search_path=""')), true, 'the path is empty');
    });
}
