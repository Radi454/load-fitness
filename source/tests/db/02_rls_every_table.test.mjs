/* Every synced table, not just the two the first spec happens to use. A table
 * that ships without a policy, or with the wrong one, is the failure this
 * catches: the account that owns a row is the only account that can read it,
 * change it or create it, and anon can touch none of them.
 *
 * The pull is checked the same way, because the pull query runs as the signed-in
 * user: if a policy were missing, a pull would hand one account another
 * account's rows.
 *
 * Each table names the row it creates, so these checks do not depend on what the
 * specs before them left behind.
 */

const A = '11111111-1111-1111-1111-111111111111';
const B = '22222222-2222-2222-2222-222222222222';

/** One insertable row per table, the predicate that finds exactly that row, and
 *  whether the table travels through the pull (op_ids does not; it has no sync_xid). */
const rows = {
    accounts: {
        pulled: true,
        key: `user_id = '${A}'`,
        insert: (uid) => `insert into public.accounts (user_id) values ('${uid}')`,
    },
    workout_sessions: {
        pulled: true,
        key: `id = 'dddddddd-0000-4000-8000-000000000001'`,
        insert: (uid) => `insert into public.workout_sessions (id, user_id, name, started_at)
            values ('dddddddd-0000-4000-8000-000000000001', '${uid}', 'Pull', 1765400000000)`,
    },
    workout_entries: {
        pulled: true,
        key: `id = 'dddddddd-0000-4000-8000-000000000002'`,
        insert: (uid) => `insert into public.workout_entries (id, user_id, session_id, exercise_id, position)
            values ('dddddddd-0000-4000-8000-000000000002', '${uid}', 'dddddddd-0000-4000-8000-000000000001', 'row', 0)`,
    },
    workout_sets: {
        pulled: true,
        key: `id = 'dddddddd-0000-4000-8000-000000000003'`,
        insert: (uid) => `insert into public.workout_sets (id, user_id, entry_id, position, reps, weight, logged_at, done)
            values ('dddddddd-0000-4000-8000-000000000003', '${uid}', 'dddddddd-0000-4000-8000-000000000002', 0, 10, 40, 1765400001000, true)`,
    },
    nutrition_entries: {
        pulled: true,
        key: `id = 'dddddddd-0000-4000-8000-000000000004'`,
        insert: (uid) => `insert into public.nutrition_entries
            (id, user_id, log_date, created_at, meal, food_id, food_revision, quantity, resolved, snapshot)
            values ('dddddddd-0000-4000-8000-000000000004', '${uid}', '2026-12-10', now(), 'snack', 'koshari', 1, '{}', '{}', '{}')`,
    },
    nutrition_targets: {
        pulled: true,
        key: `user_id = '${A}' and effective_date = '2026-11-01'`,
        insert: (uid) => `insert into public.nutrition_targets (user_id, effective_date, kcal) values ('${uid}', '2026-11-01', 2400)`,
    },
    saved_meals: {
        pulled: true,
        key: `id = 'dddddddd-0000-4000-8000-000000000005'`,
        insert: (uid) => `insert into public.saved_meals (id, user_id, name, created_at)
            values ('dddddddd-0000-4000-8000-000000000005', '${uid}', 'Breakfast', now())`,
    },
    saved_meal_items: {
        pulled: true,
        key: `id = 'dddddddd-0000-4000-8000-000000000006'`,
        insert: (uid) => `insert into public.saved_meal_items
            (id, user_id, meal_id, position, food_id, food_revision, quantity, resolved, snapshot)
            values ('dddddddd-0000-4000-8000-000000000006', '${uid}', 'dddddddd-0000-4000-8000-000000000005', 0, 'ful-medames', 1, '{}', '{}', '{}')`,
    },
    op_ids: {
        pulled: false,
        key: `op_id = 'dddddddd-0000-4000-8000-000000000007'`,
        insert: (uid) => `insert into public.op_ids (user_id, op_id, kind)
            values ('${uid}', 'dddddddd-0000-4000-8000-000000000007', 'insert')`,
    },
};

const count = (r) => r.rows[0].c;

export default async function run({ q, as, asAnon, check, eq, ok, rejects }) {
    for (const [table, spec] of Object.entries(rows)) {
        await check(`${table}: only its owner can read it, change it or create it`, async () => {
            await as(A, spec.insert(A));
            eq(count(await as(A, `select count(*)::int c from public.${table} where ${spec.key}`)), 1, 'the owner reads its row');
            eq(count(await as(B, `select count(*)::int c from public.${table} where ${spec.key}`)), 0, 'another account reads nothing');

            /* A direct delete is not a path any account has: since 13 December 2026 the
               privilege is gone and no policy allows it, so it is refused outright
               rather than matching nothing. Either answer means the row is untouched,
               which is what this check is about. */
            const deleted = await as(B, `delete from public.${table} where ${spec.key} returning 1 as one`).then(
                (r) => r.rows.length,
                () => 0,
            );
            eq(deleted, 0, 'another account changes nothing');

            await rejects(() => as(B, spec.insert(A)), 'another account creating a row for the owner');
            await rejects(() => asAnon(`select count(*) from public.${table} where ${spec.key}`), 'anon reading');
            await rejects(() => asAnon(spec.insert(A)), 'anon writing');

            eq(count(await as(A, `select count(*)::int c from public.${table} where ${spec.key}`)), 1, 'the owner still reads exactly one row');
        });
    }

    await check('a pull as another account returns none of the owner rows', async () => {
        const watermark = (await q('select public.pull_watermark() as w')).rows[0].w;
        for (const [table, spec] of Object.entries(rows)) {
            if (!spec.pulled) continue;
            const page = await as(B, `select count(*)::int c from public.${table} where sync_xid < $1::bigint`, [watermark]);
            eq(count(page), 0, `${table} leaks through the pull`);
        }
        ok(true, 'no table leaked');
    });
}
