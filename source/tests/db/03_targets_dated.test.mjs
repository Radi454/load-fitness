/* Calorie goals, effective-dated (decided 10 December 2026): one goal per account
 * per effective day, keyed to the local log day, and a day keeps the goal that
 * was in effect then.
 *
 * The two failures these checks catch: a second goal on a day the account already
 * has one (two rows for one day, and the log cannot say which applied), and an
 * edit from a second device landing on a revision it never saw.
 */

const A = '11111111-1111-1111-1111-111111111111';
const B = '22222222-2222-2222-2222-222222222222';

export default async function run({ q, as, check, eq, ok, rejects }) {
    const apply = (uid, op, kind, target) =>
        as(uid, 'select public.apply_target_op($1::uuid, $2, $3::jsonb) as r', [op, kind, JSON.stringify(target)])
            .then((r) => r.rows[0].r);

    const goalOn = (uid, day) =>
        as(uid, 'select effective_date, kcal, rev from public.target_for_day($1::date)', [day])
            .then((r) => (r.rows.length ? { day: r.rows[0].effective_date, kcal: r.rows[0].kcal, rev: r.rows[0].rev } : null));

    const op = (suffix) => `eeeeeeee-0000-4000-8000-0000000000${suffix}`;

    await check('a day keeps the goal that was in effect then', async () => {
        eq(await apply(A, op('01'), 'insert', { date: '2026-12-01', kcal: 2400 }), 'applied', 'first goal');
        eq(await apply(A, op('02'), 'insert', { date: '2026-12-03', kcal: 1800 }), 'applied', 'later goal');

        eq((await goalOn(A, '2026-12-01')).kcal, 2400, 'the day it took effect');
        eq((await goalOn(A, '2026-12-02')).kcal, 2400, 'a day between the two keeps the older goal');
        eq((await goalOn(A, '2026-12-03')).kcal, 1800, 'the day the new goal took effect');
        eq((await goalOn(A, '2027-01-01')).kcal, 1800, 'a later day keeps the newest goal');
        eq(await goalOn(A, '2020-01-01'), null, 'a day before any goal has none');
    });

    await check('one goal per account per day, and the second attempt is told so', async () => {
        const before = await goalOn(A, '2026-12-01');
        eq(await apply(A, op('03'), 'insert', { date: '2026-12-01', kcal: 3000 }), 'conflict_rev', 'second goal on the same day');
        const after = await goalOn(A, '2026-12-01');
        eq(after, before, 'the stored goal changed');
        eq((await as(A, 'select count(*)::int c from public.nutrition_targets where effective_date = $1::date', ['2026-12-01'])).rows[0].c, 1, 'one row for the day');
    });

    await check('two devices editing the same day: the second is refused on the revision it never saw', async () => {
        const day = '2026-12-01';
        const base = (await goalOn(A, day)).rev;
        eq(await apply(A, op('04'), 'update', { date: day, baseRev: base, kcal: 2200 }), 'applied', 'the first device');
        eq(await apply(A, op('05'), 'update', { date: day, baseRev: base, kcal: 2600 }), 'conflict_rev', 'the second device, on the old revision');

        const now = await goalOn(A, day);
        eq(now.kcal, 2200, 'the first device won');
        eq(now.rev, base + 1, 'one revision, not two');

        eq(await apply(A, op('06'), 'update', { date: day, baseRev: now.rev, kcal: 2600 }), 'applied', 'the second device after refetching');
        eq((await goalOn(A, day)).kcal, 2600, 'and now it lands');
    });

    await check('the op id still decides a repeat, so a retry cannot apply twice', async () => {
        eq(await apply(A, op('06'), 'update', { date: '2026-12-01', baseRev: 99, kcal: 9999 }), 'duplicate', 'the same op again');
        eq((await goalOn(A, '2026-12-01')).kcal, 2600, 'a repeat changed the goal');
    });

    await check('a goal is invisible to another account', async () => {
        eq(await goalOn(B, '2026-12-01'), null, 'another account reads a goal');
        eq((await as(B, 'select count(*)::int c from public.nutrition_targets')).rows[0].c, 0, 'another account counts goals');
        await rejects(() => apply(B, op('07'), 'insert', { date: '2026-12-01', kcal: 1000 }).then((r) => {
            if (r === 'applied') throw new Error('the other account wrote the owner goal');
        }), 'another account writing the same day');
        eq((await goalOn(A, '2026-12-01')).kcal, 2600, 'the owner goal survived');
    });

    /* Changed 11 December 2026 with the meal-sync lane: the settings screen has a
       clear button, so "no goal from this day on" has to be sayable. It travels as
       a delete for that day, which keeps the row and empties its numbers: the day
       and every later day then have no goal, and the days before it keep theirs. */
    await check('clearing a goal is a delete for that day: it and later days have none, earlier days keep theirs', async () => {
        eq(await apply(A, op('08'), 'delete', { date: '2026-12-03' }), 'applied', 'clearing from that day');
        eq((await goalOn(A, '2026-12-01')).kcal, 2600, 'the earliest goal is untouched');
        eq((await goalOn(A, '2026-12-02')).kcal, 2600, 'the day before keeps the goal it had');
        eq((await goalOn(A, '2026-12-03')).kcal, null, 'the day it was cleared has no goal');
        eq((await goalOn(A, '2027-01-01')).kcal, null, 'and neither do later days');

        /* A repeat of the same clear is still one operation. */
        eq(await apply(A, op('08'), 'delete', { date: '2026-12-03' }), 'duplicate', 'the same op again');
        ok((await goalOn(A, '2026-12-03')).rev === 2, 'one revision, not two');
    });
}
