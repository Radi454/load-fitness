/* "No goal from this day on" writes that day's row, even when the day has none of
 * its own (13 December 2026, from the independent review of PR #6).
 *
 * A goal is effective-dated: the goal on a day is the newest row on or before it. So
 * a clear that only updates the row for its exact day does nothing when that day has
 * no row, and the goal from an earlier day stays in effect. The screen that cleared
 * it shows no goal until the next pull, and then the old goal is back: the server
 * never heard the clear at all.
 *
 * These checks are the shape of that: a clear on a day between and after the goals
 * that exist, a clear of a day that does have a row (which must keep working the way
 * it did), and a clear of a day before any goal at all.
 */

const A = '11111111-1111-1111-1111-111111111111';
const B = '22222222-2222-2222-2222-222222222222';

export default async function run({ as, check, eq, ok }) {
    const op = (suffix) => `0d0d0000-0000-4000-8000-00000000${suffix}`;
    const apply = (uid, opId, kind, payload) =>
        as(uid, 'select public.apply_target_op($1::uuid, $2, $3::jsonb) as r', [opId, kind, JSON.stringify(payload)])
            .then((r) => r.rows[0].r);
    const goalOn = (uid, day) =>
        as(uid, 'select effective_date, kcal, protein, carb, fat, rev from public.target_for_day($1::date)', [day])
            .then((r) => (r.rows.length ? { day: r.rows[0].effective_date, kcal: r.rows[0].kcal, rev: r.rows[0].rev } : null));
    const dayRow = (uid, day) =>
        as(uid, 'select kcal, protein, carb, fat, rev from public.nutrition_targets where user_id = $1::uuid and effective_date = $2::date', [uid, day])
            .then((r) => r.rows[0] ?? null);

    await check('clearing a day with no row of its own ends the goal from that day, and earlier days keep theirs', async () => {
        eq(await apply(A, op('0001'), 'insert', { date: '2027-09-01', kcal: 2400 }), 'applied', 'the first goal');
        eq(await apply(A, op('0002'), 'insert', { date: '2027-09-03', kcal: 1800 }), 'applied', 'the second goal');
        eq((await goalOn(A, '2027-09-04')).kcal, 1800, 'the goal in effect on the day before the clear');

        /* The clear lands on a day that has no row: 2027-09-05 inherits 09-03's goal. */
        eq(await apply(A, op('0003'), 'delete', { date: '2027-09-05' }), 'applied', 'clearing from a day with no row of its own');

        const cleared = await dayRow(A, '2027-09-05');
        ok(cleared, 'the clear wrote that day\'s row');
        eq([cleared.kcal, cleared.protein, cleared.carb, cleared.fat], [null, null, null, null], 'and the row carries no numbers');
        eq(cleared.rev, 1, 'a new row, one revision');

        eq((await goalOn(A, '2027-09-05')).kcal, null, 'the day it was cleared has no goal');
        eq((await goalOn(A, '2027-09-04')).kcal, 1800, 'the day before it keeps the goal it had');
        eq((await goalOn(A, '2027-09-01')).kcal, 2400, 'and so does the day the first goal took effect');
        eq((await goalOn(A, '2027-12-31')).kcal, null, 'later days have none');
    });

    await check('clearing the same day again changes nothing and moves no revision', async () => {
        eq(await apply(A, op('0004'), 'delete', { date: '2027-09-05' }), 'duplicate', 'a second clear of a day that already says "no goal"');
        eq((await dayRow(A, '2027-09-05')).rev, 1, 'still one revision');
        eq(await as(A, 'select count(*)::int c from public.nutrition_targets where user_id = $1::uuid and effective_date = $2::date', [A, '2027-09-05'])
            .then((r) => r.rows[0].c), 1, 'one row for the day, not two');
    });

    await check('clearing a day that does have a goal still empties that row in place', async () => {
        eq(await apply(A, op('0005'), 'delete', { date: '2027-09-03' }), 'applied', 'clearing a day with a goal on it');
        const row = await dayRow(A, '2027-09-03');
        eq([row.kcal, row.protein, row.carb, row.fat], [null, null, null, null], 'the numbers are gone');
        eq(row.rev, 2, 'the same row, one revision on');
        eq((await goalOn(A, '2027-09-02')).kcal, 2400, 'the day before keeps its goal');
        eq((await goalOn(A, '2027-09-03')).kcal, null, 'and that day has none');
    });

    await check('clearing a day before any goal writes a row and invents no goal', async () => {
        const day = '2028-03-01';
        const earlierBefore = await goalOn(A, '2028-02-28');
        eq(await apply(A, op('0006'), 'delete', { date: day }), 'applied', 'a clear on a day past every goal that exists');
        eq((await dayRow(A, day)).kcal, null, 'the row is there, with no numbers');
        eq(await goalOn(A, '2028-02-28'), earlierBefore, 'the days before it resolve exactly as they did');
        eq((await goalOn(A, day)).kcal, null, 'and the day it was written on has no goal');
        eq((await goalOn(A, '2028-04-01')).kcal, null, 'nor does a day after it');
    });

    await check("another account's clear writes nothing of the owner's", async () => {
        const before = await dayRow(A, '2027-09-01');
        eq(await apply(B, op('0007'), 'delete', { date: '2027-09-01' }), 'applied', "the other account clears its own day");
        eq(await dayRow(A, '2027-09-01'), before, "the owner's goal row");
        /* B's clear writes B's own row on that day, with no numbers on it: the two
           accounts are dated the same way and never see each other's row. */
        eq((await dayRow(B, '2027-09-01')).kcal, null, "and the other account's own row carries no numbers");
        eq((await goalOn(B, '2027-09-01')).kcal, null, 'so the other account has no goal that day either');
    });
}
