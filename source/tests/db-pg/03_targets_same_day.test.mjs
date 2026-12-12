/* Decision 3, under two connections: calorie goals are effective-dated, and an
 * edit from two devices on the same day is decided by the row itself.
 *
 * Both devices read revision 1 and both send an update based on it. The second
 * update blocks on the row lock, and when the first commits it re-reads the row
 * and finds a revision it did not base its edit on, so it is told
 * `conflict_rev` instead of overwriting a goal the person never saw.
 */

const A = '11111111-1111-1111-1111-111111111111';

export default async function run({ connect, waitsForLock, check, eq, ok }) {
    const apply = (s, op, kind, target) =>
        s.query('select public.apply_target_op($1::uuid, $2, $3::jsonb) as r', [op, kind, JSON.stringify(target)])
            .then((r) => r.rows[0].r);

    const goalOn = (s, day) =>
        s.query('select effective_date, kcal, rev from public.target_for_day($1::date)', [day])
            .then((r) => (r.rows.length ? { day: r.rows[0].effective_date, kcal: r.rows[0].kcal, rev: r.rows[0].rev } : null));

    await check('two devices editing the same day: the row lock decides, and the loser is told conflict_rev', async () => {
        const one = await connect(A);
        const two = await connect(A);
        try {
            const day = '2026-12-05';
            await one.query('begin');
            eq(await apply(one, 'eeeeeeee-0000-4000-8000-0000000000a1', 'insert', { date: day, kcal: 2400 }), 'applied', 'the goal');
            await one.query('commit');

            await one.query('begin');
            eq(await apply(one, 'eeeeeeee-0000-4000-8000-0000000000a2', 'update', { date: day, baseRev: 1, kcal: 2200 }), 'applied', 'the first device');

            await two.query('begin');
            const loser = apply(two, 'eeeeeeee-0000-4000-8000-0000000000a3', 'update', { date: day, baseRev: 1, kcal: 2600 });
            await waitsForLock(loser);
            await one.query('commit');

            eq(await loser, 'conflict_rev', 'the second device, which was blocked on the row and then saw revision 2');
            await two.query('commit');

            const now = await goalOn(one, day);
            eq(now.kcal, 2200, 'the first device won');
            eq(now.rev, 2, 'one revision, not two');

            await two.query('begin');
            eq(await apply(two, 'eeeeeeee-0000-4000-8000-0000000000a4', 'update', { date: day, baseRev: 2, kcal: 2600 }), 'applied', 'the second device after refetching');
            await two.query('commit');
            eq((await goalOn(one, day)).kcal, 2600, 'and now it lands');
            ok((await goalOn(one, day)).rev === 3, 'the revision moved once more');
        } finally {
            await one.end();
            await two.end();
        }
    });
}
