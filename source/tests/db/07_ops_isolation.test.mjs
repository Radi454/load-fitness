/* The write functions, as another account and as anon.
 *
 * tests/db/02 proves the tables: another account cannot read, change or create a
 * row. This spec proves the same for the functions the client actually calls,
 * because those are the paths a device uses and a policy alone does not say what
 * a function does with someone else's id.
 *
 * Every check here is about effect, not about the answer's wording: the row the
 * owner has must still be exactly as it was. Where an answer is quoted, it is
 * quoted because the client's behaviour depends on it.
 *
 * The same spec runs on PGlite (`npm run db:test`) and on a real Postgres with two
 * connections (`npm run db:test:pg`), so the isolation the app depends on is
 * covered by CI and not only by the real-stack harness.
 */

const A = '11111111-1111-1111-1111-111111111111';
const B = '22222222-2222-2222-2222-222222222222';

const ENTRY = 'eeeeeeee-0000-4000-8000-000000000001';
const SESSION = 'eeeeeeee-0000-4000-8000-000000000002';

const count = (r) => r.rows[0].c;
const one = (r) => r.rows[0];

export default async function run({ q, as, asAnon, check, eq, ok, rejects }) {
    /* A's own rows, written the way the app writes them: through the functions. */
    await as(A, `select public.apply_food_op('aaaaaaaa-0000-4000-8000-000000000001', 'insert', $1::jsonb)`, [
        JSON.stringify({ id: ENTRY, date: '2026-12-11', createdAt: '2026-12-11T08:00:00Z', meal: 'lunch', foodId: 'koshari', foodRevision: 1, quantity: {}, resolved: { kcal: 620 }, snapshot: {} }),
    ]);
    await as(A, `select public.apply_session_op('aaaaaaaa-0000-4000-8000-000000000002', 'insert', $1::jsonb)`, [
        JSON.stringify({ id: SESSION, name: 'Push', startedAt: 1765400000000, endedAt: 1765403600000, entries: [] }),
    ]);
    await as(A, `select public.apply_target_op('aaaaaaaa-0000-4000-8000-000000000003', 'insert', $1::jsonb)`, [
        JSON.stringify({ date: '2026-12-11', kcal: 2400 }),
    ]);

    const food = async (uid) => one(await as(A, 'select rev, meal, resolved, deleted_at from public.nutrition_entries where id = $1', [ENTRY]));
    const session = async (uid) => one(await as(A, 'select rev, deleted_at from public.workout_sessions where id = $1', [SESSION]));
    const goal = async () => one(await as(A, "select rev, kcal from public.nutrition_targets where user_id = $1 and effective_date = '2026-12-11'", [A]));

    await check('A can edit and delete its own food entry', async () => {
        eq(one(await as(A, `select public.apply_food_op('aaaaaaaa-0000-4000-8000-000000000004', 'update', $1::jsonb) as r`, [
            JSON.stringify({ id: ENTRY, baseRev: 1, resolved: { kcal: 700 } }),
        ])).r, 'applied', 'the edit');
        eq((await food()).rev, 2, 'the revision after the edit');
        eq(one(await as(A, `select public.apply_food_op('aaaaaaaa-0000-4000-8000-000000000005', 'delete', $1::jsonb) as r`, [
            JSON.stringify({ id: ENTRY }),
        ])).r, 'applied', 'the delete');
        const after = await food();
        eq(after.rev, 3, 'the revision after the delete');
        ok(after.deleted_at, 'the delete left a tombstone');
    });

    await check("B's update of A's food entry changes nothing", async () => {
        const before = await food();
        const answer = one(await as(B, `select public.apply_food_op('bbbbbbbb-0000-4000-8000-000000000001', 'update', $1::jsonb) as r`, [
            JSON.stringify({ id: ENTRY, baseRev: 3, resolved: { kcal: 1 } }),
        ])).r;
        eq(answer, 'conflict_rev', "the answer to B");
        eq(await food(), before, "A's row");
    });

    await check("B's delete of A's food entry changes nothing", async () => {
        const before = await food();
        await as(B, `select public.apply_food_op('bbbbbbbb-0000-4000-8000-000000000002', 'delete', $1::jsonb)`, [JSON.stringify({ id: ENTRY })]);
        eq(await food(), before, "A's row");
    });

    await check("B's insert reusing A's entry id writes nothing and says nothing about it", async () => {
        const before = await food();
        const answer = one(await as(B, `select public.apply_food_op('bbbbbbbb-0000-4000-8000-000000000003', 'insert', $1::jsonb) as r`, [
            JSON.stringify({ id: ENTRY, date: '2026-12-11', createdAt: '2026-12-11T09:00:00Z', meal: 'snack', foodId: 'x', foodRevision: 1, quantity: {}, resolved: {}, snapshot: {} }),
        ])).r;
        eq(await food(), before, "A's row");
        eq(count(await as(B, 'select count(*)::int c from public.nutrition_entries where id = $1', [ENTRY])), 0, "B's own view");
        /* The id is taken by a row B cannot see. `duplicate` would confirm that the id
           exists, so the answer is the one an edit to somebody else's row gets. */
        eq(answer, 'conflict_rev', "the answer to B");
    });

    /* The row is a tombstone at this point: A deleted it two checks ago. Logging that
       meal again is the undo the log offers, and the function revives the same row
       rather than refusing it or copying it. The retry of an insert that already
       landed is then tested where it can happen, on a live row. */
    await check('A re-logging a meal it deleted revives the row, and the retry is a duplicate', async () => {
        const tombstone = await food();
        eq(tombstone.deleted_at === null, false, 'the row this check starts from');
        /* The undo carries the tombstone's own revision, baseRev = tombstone.rev. That is
           what the app now records on a delete, and it is the only base the gate lets
           through: an insert that knows less than the tombstone is a stale retry. */
        const stale = JSON.stringify({ id: ENTRY, baseRev: 0, date: '2026-12-11', createdAt: '2026-12-11T08:00:00Z', meal: 'lunch', foodId: 'koshari', foodRevision: 1, quantity: {}, resolved: { kcal: 620 }, snapshot: {} });
        eq(one(await as(A, `select public.apply_food_op('aaaaaaaa-0000-4000-8000-00000000000a', 'insert', $1::jsonb) as r`, [stale])).r,
            'duplicate', 'an insert that knows nothing about the tombstone');
        eq(await food(), tombstone, 'the tombstone after that refusal, unbumped');
        const body = JSON.stringify({ id: ENTRY, baseRev: tombstone.rev, date: '2026-12-11', createdAt: '2026-12-11T08:00:00Z', meal: 'lunch', foodId: 'koshari', foodRevision: 1, quantity: {}, resolved: { kcal: 620 }, snapshot: {} });
        eq(one(await as(A, `select public.apply_food_op('aaaaaaaa-0000-4000-8000-000000000006', 'insert', $1::jsonb) as r`, [body])).r,
            'applied', 'logging the deleted meal again');
        const live = await food();
        eq(live.deleted_at, null, 'the row after the re-log');
        eq(live.rev, tombstone.rev + 1, 'one revision for the revive');
        eq(one(await as(A, `select public.apply_food_op('aaaaaaaa-0000-4000-8000-000000000008', 'insert', $1::jsonb) as r`, [body])).r,
            'duplicate', 'the retry of an insert that already landed');
        eq(await food(), live, 'the row after the retry');
    });

    await check('a delete of a row that is already gone answers duplicate, not applied', async () => {
        /* The row the check before this one revived, so there is something to delete:
           the first delete is a real tombstone and the second is the one that changed
           nothing, which is the answer this check is about. That revive carried the
           tombstone's revision (baseRev = tombstone.rev); it is why there is a live row
           here at all, and the earlier version of this check failed because its insert
           sent baseRev 0 and the gate refused it. */
        eq(one(await as(A, `select public.apply_food_op('aaaaaaaa-0000-4000-8000-000000000009', 'delete', $1::jsonb) as r`, [
            JSON.stringify({ id: ENTRY }),
        ])).r, 'applied', 'the first delete');
        const gone = await food();
        eq(gone.deleted_at === null, false, 'the row after the first delete');
        eq(one(await as(A, `select public.apply_food_op('aaaaaaaa-0000-4000-8000-000000000007', 'delete', $1::jsonb) as r`, [
            JSON.stringify({ id: ENTRY }),
        ])).r, 'duplicate', 'the second delete');
        eq(await food(), gone, 'the row after the second delete');
    });

    await check("B's delete of A's session changes nothing", async () => {
        const before = await session();
        const answer = one(await as(B, `select public.apply_session_op('bbbbbbbb-0000-4000-8000-000000000004', 'delete', $1::jsonb) as r`, [
            JSON.stringify({ id: SESSION }),
        ])).r;
        eq(answer, 'duplicate', "the answer to B");
        eq(await session(), before, "A's session");
    });

    await check("B's update of A's goal changes nothing", async () => {
        const before = await goal();
        const answer = one(await as(B, `select public.apply_target_op('bbbbbbbb-0000-4000-8000-000000000005', 'update', $1::jsonb) as r`, [
            JSON.stringify({ date: '2026-12-11', baseRev: before.rev, kcal: 1 }),
        ])).r;
        eq(answer, 'conflict_rev', "the answer to B");
        eq(await goal(), before, "A's goal");
    });

    await check('the goal in effect is the caller\'s own, never another account\'s', async () => {
        /* The specs run against one database in filename order, so another account may
           already have a goal of its own on this day: what matters is that neither
           caller is ever handed a row that belongs to the other. */
        for (const [uid, name] of [[A, 'A'], [B, 'B']]) {
            eq(count(await as(uid, `select count(*)::int c from public.target_for_day('2026-12-11') where user_id <> $1`, [uid])), 0, `${name} was handed another account's goal`);
        }
        ok(count(await as(A, `select count(*)::int c from public.target_for_day('2026-12-11')`)) >= 1, 'A is handed its own goal');
    });

    await check('an unauthenticated caller cannot reach a write function', async () => {
        /* The whole row, not the revision: a rev on its own cannot tell a live row from
           a tombstone, and this is the check that follows a delete. */
        const before = await food();
        await rejects(
            () => asAnon(`select public.apply_food_op('cccccccc-0000-4000-8000-000000000001', 'delete', $1::jsonb)`, [JSON.stringify({ id: ENTRY })]),
            'anon calling apply_food_op',
        );
        await rejects(
            () => asAnon(`select public.apply_session_op('cccccccc-0000-4000-8000-000000000002', 'delete', $1::jsonb)`, [JSON.stringify({ id: SESSION })]),
            'anon calling apply_session_op',
        );
        await rejects(
            () => asAnon(`select public.apply_target_op('cccccccc-0000-4000-8000-000000000003', 'update', $1::jsonb)`, [JSON.stringify({ date: '2026-12-11', baseRev: 1, kcal: 1 })]),
            'anon calling apply_target_op',
        );
        await rejects(() => asAnon('select public.pull_watermark()'), 'anon reading the watermark');
        eq(await food(), before, "A's entry after anon's attempts");
    });

    await check('the op id is per account: B replaying A\'s op id is B\'s own operation', async () => {
        const before = await food();
        const answer = one(await as(B, `select public.apply_food_op('aaaaaaaa-0000-4000-8000-000000000004', 'insert', $1::jsonb) as r`, [
            JSON.stringify({ id: 'bbbbbbbb-0000-4000-8000-0000000000ff', date: '2026-12-11', createdAt: '2026-12-11T10:00:00Z', meal: 'snack', foodId: 'y', foodRevision: 1, quantity: {}, resolved: {}, snapshot: {} }),
        ])).r;
        eq(answer, 'applied', "the answer to B");
        eq(await food(), before, "A's row");
        eq(count(await as(B, 'select count(*)::int c from public.nutrition_entries')), 1, "B's own row");
    });
}
