/* An interval (Tabata) session goes up with its rounds, and its rounds come back.
 *
 * The failures these checks catch: a Tabata session that lands as a session with
 * nothing in it (no entries, no rounds), a round that loses the work and rest it
 * actually took, a replay that doubles the rounds, a round number that appears twice
 * in one session, and a second account that can read or write another account's
 * rounds. The measured work and rest of a weights set are checked here too, because
 * they travel in the same operation and were dropped by the same code.
 */

const A = '11111111-1111-1111-1111-111111111111';
const B = '22222222-2222-2222-2222-222222222222';

const SESSION = 'efefefef-0000-4000-8000-000000000001';

/** Eight rounds of 20 s work and 10 s rest, the last one with no rest after it. */
const rounds = () => Array.from({ length: 8 }, (_, i) => ({
    id: `efefefef-0000-4000-8000-0000000000${(i + 1).toString().padStart(2, '0')}`,
    n: i + 1,
    startedAt: 1765400000000 + i * 30000,
    finishedAt: 1765400020000 + i * 30000,
    restMs: i === 7 ? null : 10000,
    skipped: i === 2,
}));

const tabata = (over = {}) => ({
    id: SESSION,
    name: 'Tabata',
    startedAt: 1765400000000,
    endedAt: 1765400240000,
    planId: null,
    planDay: null,
    mode: 'interval',
    workSec: 20,
    restSec: 10,
    roundsPlanned: 8,
    roundTemplate: 'tabata',
    entries: [],
    rounds: rounds(),
    ...over,
});

export default async function run({ as, check, eq, ok, rejects }) {
    const upload = (uid, op, kind, payload) =>
        as(uid, 'select public.apply_session_op($1::uuid, $2, $3::jsonb) as r', [op, kind, JSON.stringify(payload)])
            .then((r) => r.rows[0].r);

    const counts = (uid, sessionId) => as(uid, `select
            (select count(*)::int from public.workout_rounds where session_id = $1::uuid) as rounds,
            (select count(*)::int from public.workout_entries where session_id = $1::uuid) as entries,
            (select count(*)::int from public.workout_sets s
               join public.workout_entries e on e.id = s.entry_id
              where e.session_id = $1::uuid) as sets`, [sessionId]).then((r) => r.rows[0]);

    await check('a Tabata session goes up with its rounds and the plan it ran against', async () => {
        eq(await upload(A, 'efefefef-0000-4000-8000-0000000000f1', 'insert', tabata()), 'applied', 'the upload');

        const row = (await as(A, `select mode, work_sec, rest_sec, rounds_planned, round_template, ended_at
                                    from public.workout_sessions where id = $1::uuid`, [SESSION])).rows[0];
        eq([row.mode, row.work_sec, row.rest_sec, row.rounds_planned, row.round_template], ['interval', 20, 10, 8, 'tabata'], 'the session record');
        eq(Number(row.ended_at), 1765400240000, 'the session kept its end');

        eq(await counts(A, SESSION), { rounds: 8, entries: 0, sets: 0 }, 'a round is neither an entry nor a set');

        const first = (await as(A, `select n, started_at, finished_at, rest_ms, skipped
                                       from public.workout_rounds where session_id = $1::uuid and n = 1`, [SESSION])).rows[0];
        eq([first.n, Number(first.started_at), Number(first.finished_at), Number(first.rest_ms), first.skipped],
            [1, 1765400000000, 1765400020000, 10000, false], 'the first round');

        const last = (await as(A, `select rest_ms from public.workout_rounds where session_id = $1::uuid and n = 8`, [SESSION])).rows[0];
        eq(last.rest_ms, null, 'the last round has no rest after it');

        const skipped = (await as(A, `select count(*)::int as n from public.workout_rounds
                                        where session_id = $1::uuid and skipped`, [SESSION])).rows[0].n;
        eq(skipped, 1, 'the round that was cut short is marked');
    });

    await check('the same Tabata session uploaded again under a new op id adds no round', async () => {
        const before = await counts(A, SESSION);
        eq(await upload(A, 'efefefef-0000-4000-8000-0000000000f2', 'insert', tabata()), 'duplicate', 'the replay');
        eq(await counts(A, SESSION), before, 'the replay wrote rounds');
    });

    await check('the same op id twice is a duplicate', async () => {
        eq(await upload(A, 'efefefef-0000-4000-8000-0000000000f1', 'insert', tabata()), 'duplicate', 'the same op');
    });

    await check('one session cannot hold two rounds with the same round number', async () => {
        /* The device derives a round id from the round itself, so a second id for the
           same (session, round) is a bug, not a second round. The table refuses it
           rather than letting the history say a round happened twice. */
        await rejects(() => as(A, `insert into public.workout_rounds
                (id, user_id, session_id, n, started_at, finished_at)
                values ('efefefef-0000-4000-8000-0000000000aa', $1::uuid, $2::uuid, 3, 1, 2)`, [A, SESSION]),
        'a second round 3 in the same session');
    });

    await check('a weights session keeps the work and rest each set was measured with', async () => {
        const measured = {
            id: 'efefefef-0000-4000-8000-000000000002',
            name: 'Push',
            startedAt: 1765401000000,
            endedAt: 1765404600000,
            entries: [{
                id: 'efefefef-0000-4000-8000-000000000021',
                exerciseId: 'bench-press',
                position: 0,
                targetLow: 8,
                targetHigh: 12,
                rest: 120,
                active: 40,
                sets: [
                    { id: 'efefefef-0000-4000-8000-000000000031', position: 0, reps: 8, weight: 60, rir: 2, kind: 'work', done: true, loggedAt: 1765401000000, startedAt: 1765400990000, finishedAt: 1765401030000, restMs: 120000 },
                    /* The fast path: no timing at all. It must arrive as "not measured". */
                    { id: 'efefefef-0000-4000-8000-000000000032', position: 1, reps: 8, weight: 60, rir: 1, kind: 'work', done: true, loggedAt: 1765401200000 },
                ],
            }],
            rounds: [],
        };
        eq(await upload(A, 'efefefef-0000-4000-8000-0000000000f3', 'insert', measured), 'applied', 'the upload');

        const rows = (await as(A, `select id, started_at, finished_at, rest_ms from public.workout_sets
                                    where entry_id = $1::uuid order by position`, ['efefefef-0000-4000-8000-000000000021'])).rows;
        eq([Number(rows[0].started_at), Number(rows[0].finished_at), Number(rows[0].rest_ms)], [1765400990000, 1765401030000, 120000], 'the measured set');
        eq([rows[1].started_at, rows[1].finished_at, rows[1].rest_ms], [null, null, null], 'the unmeasured set stayed unmeasured');

        /* The session row says weights, so the other device does not read it as an
           interval session with no rounds. */
        const mode = (await as(A, `select mode from public.workout_sessions where id = $1::uuid`,
            ['efefefef-0000-4000-8000-000000000002'])).rows[0].mode;
        eq(mode, 'weights', 'a session uploaded without a mode is a weights session');
    });

    await check('another account cannot read the rounds, and cannot attach its own to the session', async () => {
        const seen = await as(B, 'select count(*)::int as n from public.workout_rounds where session_id = $1::uuid', [SESSION]);
        eq(seen.rows[0].n, 0, 'another account sees the rounds');

        /* B uploads a session under A's id: refused, and nothing hangs off A's session. */
        const squatted = tabata({
            rounds: [{
                id: 'efefefef-0000-4000-8000-0000000000bb',
                n: 9, startedAt: 1, finishedAt: 2, restMs: null, skipped: false,
            }],
        });
        eq(await upload(B, 'efefefef-0000-4000-8000-0000000000f4', 'insert', squatted), 'duplicate', 'the same session id from another account');
        eq((await counts(A, SESSION)).rounds, 8, 'rounds hanging off the session after the squat');
        const own = await as(B, 'select count(*)::int as n from public.workout_rounds where id = $1::uuid',
            ['efefefef-0000-4000-8000-0000000000bb']);
        eq(own.rows[0].n, 0, 'the squatted round exists');
    });

    await check('an interval session with no rounds is still a session, and a bad payload is refused', async () => {
        /* An empty interval session is not history on the device, but the server does
           not invent rounds for it either: the plan is recorded, nothing else. */
        const empty = tabata({ id: 'efefefef-0000-4000-8000-000000000003', rounds: [] });
        eq(await upload(A, 'efefefef-0000-4000-8000-0000000000f5', 'insert', empty), 'applied', 'the empty session');
        eq((await counts(A, 'efefefef-0000-4000-8000-000000000003')).rounds, 0, 'rounds invented for an empty session');
        await rejects(() => upload(A, 'efefefef-0000-4000-8000-0000000000f6', 'update', tabata()), 'an unsupported kind');
        await rejects(() => upload(A, 'efefefef-0000-4000-8000-0000000000f7', 'insert', tabata({ id: undefined })), 'a session without an id');
    });
}
