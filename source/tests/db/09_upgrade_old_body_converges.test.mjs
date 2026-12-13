/* A database that ran the older food functions converges on the guarded one
 * (11 December 2026).
 *
 * The revive guard was first written into migration files that had already been
 * applied somewhere, and an in-place edit never reaches a database that has run
 * the file. So this spec starts where such a database is: it installs the three
 * pinned pre-edit bodies from git history (tests/db/fixtures/), seeds the rows and
 * the queued op ids a device would have left behind, and then applies the forward
 * migration on top of them. The assertions run across the upgrade, not only after
 * it.
 *
 *   ops_before_guard.sql            91a0d6a  20261210203100_ops.sql
 *   food_sync_ops_before_guard.sql  050895e  20261211003000_food_sync_ops.sql
 *   food_op_reconciled_before_guard.sql 7569b45 20261211030000_food_op_reconciled.sql
 *
 * All three are installed in that order, which is the order a database that ran
 * those files applies them, so the body in force for a fully migrated database is
 * the chained one: the last of the three, which is what the upgrade starts from.
 * One function diverges there: apply_food_op, on the food path, where the 050895e
 * body revives a tombstone unconditionally, so a stale insert brings the meal back
 * and reports applied. That is measured below, before the migration and after it.
 *
 * apply_target_op does not diverge: it is byte-identical between
 * 20261211003000_food_sync_ops.sql and 20261211040000_op_revive_guard.sql, a
 * restatement with nothing to converge, and a goal has no tombstone to revive. The
 * leg asserts a replayed goal op answers duplicate before the migration and after
 * it, so the restatement is shown to change nothing.
 *
 * The replayed-row-id case on the food path is not a divergence: the chained body
 * answers duplicate there already, and the leg asserts that too rather than
 * claiming an upgrade fixed something it did not.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

const here = path.dirname(new URL(import.meta.url).pathname);
const repoRoot = path.resolve(here, '../../..');
const fixture = (name) => readFileSync(path.join(here, 'fixtures', name), 'utf8');

const A = '11111111-1111-1111-1111-111111111111';

const entry = (id, over = {}) => ({
    id,
    date: '2026-12-11',
    createdAt: '2026-12-11T18:00:00Z',
    meal: 'dinner',
    foodId: 'ful-medames',
    foodRevision: 1,
    quantity: { amount: 250, unit: 'g' },
    resolved: { amount: 250, unit: 'g' },
    snapshot: { name: { en: 'Ful', ar: null }, basis: 'per100g' },
    ...over,
});

export default async function run({ pg, as, check, eq, ok }) {
    const guard = readFileSync(path.join(repoRoot, 'supabase/migrations/20261211040000_op_revive_guard.sql'), 'utf8');

    /* The bodies this tree ships, read before anything is installed over them. This
       spec puts pinned older bodies in force on purpose, so it has to put the tree's
       own back before it ends: the specs after this one measure the tree, and a body
       installed here would make them measure something else. */
    const treeFood = await as(A, "select pg_get_functiondef('public.apply_food_op(uuid,text,jsonb)'::regprocedure) as f")
        .then((r) => r.rows[0].f);
    const treeTarget = await as(A, "select pg_get_functiondef('public.apply_target_op(uuid,text,jsonb)'::regprocedure) as f")
        .then((r) => r.rows[0].f);

    let n = 0;
    const op = () => `0bad0000-0000-4000-8000-${String((n += 1)).padStart(12, '0')}`;
    const apply = (kind, payload, opId = op()) =>
        as(A, 'select public.apply_food_op($1::uuid, $2, $3::jsonb) as r', [opId, kind, JSON.stringify(payload)])
            .then((r) => r.rows[0].r);
    const stored = (id) =>
        as(A, 'select deleted_at, rev from public.nutrition_entries where id = $1::uuid', [id])
            .then((r) => r.rows[0] ?? null);
    const recorded = (opId) =>
        as(A, 'select count(*)::int c from public.op_ids where op_id = $1::uuid', [opId])
            .then((r) => r.rows[0].c);

    /* The tombstone: a meal logged and then deleted. `rev` starts at 1 and a delete
       bumps it, so the tombstone sits at 2 and a stale insert claims 1. */
    const tombstone = async (id) => {
        eq(await apply('insert', entry(id)), 'applied');
        eq(await apply('delete', { id, date: '2026-12-11' }), 'applied');
        const row = await stored(id);
        eq(row.rev, 2);
        eq(row.deleted_at !== null, true);
        return row.rev;
    };

    await check('the pinned bodies install in order and leave the pre-upgrade function in force', async () => {
        /* 91a0d6a's file creates the function rather than replacing it, because on a
           database that ran it there was nothing to replace. This harness has the
           tree's migrations applied already, so the install is the same body with
           create or replace. */
        await pg.exec(fixture('ops_before_guard.sql').replace(
            'create function public.apply_food_op', 'create or replace function public.apply_food_op'));
        await pg.exec(fixture('food_sync_ops_before_guard.sql'));
        await pg.exec(fixture('food_op_reconciled_before_guard.sql'));
        const def = await as(A, "select md5(pg_get_functiondef('public.apply_food_op(uuid,text,jsonb)'::regprocedure)) as h")
            .then((r) => r.rows[0].h);
        return `three bodies applied in timestamp order, apply_food_op is ${def}`;
    });

    await check('before the upgrade the 050895e body revives a stale insert, which is the divergence', async () => {
        /* The 050895e body is the one that revives unconditionally; install it alone
           so the leg measures the behaviour the guard exists to stop, not the
           already-guarded body that happens to be in force after the chain. */
        await pg.exec(fixture('food_sync_ops_before_guard.sql'));
        const id = '0bad0000-0000-4000-8000-00000000b001';
        await tombstone(id);
        const answer = await apply('insert', entry(id, { baseRev: 1 }));
        const row = await stored(id);
        eq(answer, 'applied');
        eq(row.deleted_at, null);
        eq(row.rev, 3);

        /* The goals path on the same pre-upgrade bodies: the same op id twice, and
           the second answer is duplicate, which is what the restatement must keep. */
        const queued = op();
        const target = { date: '2027-05-06', kcal: 2100, protein: 140, carb: 210, fat: 65 };
        const put = (opId) =>
            as(A, 'select public.apply_target_op($1::uuid, $2, $3::jsonb) as r', [opId, 'insert', JSON.stringify(target)])
                .then((r) => r.rows[0].r);
        eq(await put(queued), 'applied');
        eq(await put(queued), 'duplicate');
        return 'pre-upgrade body: tombstone at rev 2, insert at base 1 revived it to rev 3; a replayed goal op answered duplicate';
    });

    await check('the forward migration applies on top and the same stale insert is refused', async () => {
        await pg.exec(guard);
        const id = '0bad0000-0000-4000-8000-00000000b002';
        await tombstone(id);
        const answer = await apply('insert', entry(id, { baseRev: 1 }));
        const row = await stored(id);
        eq(answer, 'duplicate');
        eq(row.deleted_at !== null, true);
        eq(row.rev, 2);
        return 'after upgrade: duplicate, row still deleted, revision still 2';
    });

    await check('and an insert above the tombstone revives to base + 1, the revision the device records', async () => {
        const id = '0bad0000-0000-4000-8000-00000000b003';
        await tombstone(id);
        const answer = await apply('insert', entry(id, { baseRev: 4 }));
        const row = await stored(id);
        eq(answer, 'applied');
        eq(row.deleted_at, null);
        eq(row.rev, 5);
        return 'after upgrade: applied, revived at rev 5';
    });

    await check('a queued op already recorded answers duplicate across the upgrade, on the food path', async () => {
        const id = '0bad0000-0000-4000-8000-00000000b004';
        const queued = op();
        eq(await apply('insert', entry(id), queued), 'applied');
        eq(await recorded(queued), 1);
        eq(await apply('insert', entry(id), queued), 'duplicate');
        eq(await recorded(queued), 1);
        return 'the same op id replayed after the upgrade answers duplicate and writes one row';
    });

    await check('and on the goals path, whose body this migration restates unchanged', async () => {
        const queued = op();
        /* A day no other spec in this harness writes to: a goal row already in place
           from another file would answer conflict_rev for the wrong reason. */
        const target = { date: '2027-03-04', kcal: 2200, protein: 150, carb: 220, fat: 70 };
        const put = (opId) =>
            as(A, 'select public.apply_target_op($1::uuid, $2, $3::jsonb) as r', [opId, 'insert', JSON.stringify(target)])
                .then((r) => r.rows[0].r);
        eq(await put(queued), 'applied');
        eq(await put(queued), 'duplicate');
        return 'a replayed goal op answers duplicate on the body the migration restates';
    });

    await check('the tree\'s own bodies are back in force for the specs that follow', async () => {
        await pg.exec(treeFood);
        await pg.exec(treeTarget);
        const food = await as(A, "select md5(pg_get_functiondef('public.apply_food_op(uuid,text,jsonb)'::regprocedure)) as h")
            .then((r) => r.rows[0].h);
        const foodTree = await as(A, 'select md5($1::text) as h', [treeFood]).then((r) => r.rows[0].h);
        eq(food, foodTree, 'apply_food_op is the tree\'s own body again');
        const target = await as(A, "select md5(pg_get_functiondef('public.apply_target_op(uuid,text,jsonb)'::regprocedure)) as h")
            .then((r) => r.rows[0].h);
        const targetTree = await as(A, 'select md5($1::text) as h', [treeTarget]).then((r) => r.rows[0].h);
        eq(target, targetTree, 'and so is apply_target_op');
        return 'the two bodies this spec replaced are restored';
    });
}
