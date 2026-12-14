import { rejects } from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const A = '11111111-1111-1111-1111-111111111111';
const B = '22222222-2222-2222-2222-222222222222';
const id = (suffix) => `eee00000-0000-4000-8000-0000000000${suffix}`;
const migrationFile = new URL(
    '../../../supabase/migrations/20261214072309_enforce_synced_parent_ownership.sql',
    import.meta.url,
);

const relations = [
    {
        table: 'workout_entries',
        field: 'session_id',
        constraint: 'workout_entries_owned_session_fkey',
        rowIds: [id('03'), id('04')],
        parents: [id('01'), id('02')],
        otherRow: id('09'),
        insert: `insert into public.workout_entries (id, user_id, session_id, exercise_id, position)
                 values ($1, $2, $3, 'bench', 0)`,
    },
    {
        table: 'workout_sets',
        field: 'entry_id',
        constraint: 'workout_sets_owned_entry_fkey',
        rowIds: [id('05'), id('06')],
        parents: [id('03'), id('04')],
        otherRow: id('10'),
        insert: `insert into public.workout_sets
                    (id, user_id, entry_id, position, reps, weight, logged_at, done)
                 values ($1, $2, $3, 0, 7, 20, 1765400000000, true)`,
    },
    {
        table: 'saved_meal_items',
        field: 'meal_id',
        constraint: 'saved_meal_items_owned_meal_fkey',
        rowIds: [id('07'), id('08')],
        parents: [id('11'), id('12')],
        otherRow: id('13'),
        insert: `insert into public.saved_meal_items
                    (id, user_id, meal_id, position, food_id, food_revision, quantity, resolved, snapshot)
                 values ($1, $2, $3, 0, 'ful', 1, '{}', '{}', '{}')`,
    },
];

export default async function run({ q, as, check, eq }) {
    await check('rules preserve signed-in writes and enforce parent ownership on each synced relationship', async () => {
        for (const [owner, sessionId, mealId] of [[A, id('01'), id('11')], [B, id('02'), id('12')]]) {
            await as(owner, `insert into public.workout_sessions (id, user_id, name, started_at)
                             values ($1, $2, 'Workout', 1765400000000)`, [sessionId, owner]);
            await as(owner, `insert into public.saved_meals (id, user_id, name, created_at)
                             values ($1, $2, 'Meal', now())`, [mealId, owner]);
        }

        for (const rule of relations) {
            const [rowA, rowB] = rule.rowIds;
            const [parentA, parentB] = rule.parents;
            const denial = { code: '23503', constraint: rule.constraint };
            await as(A, rule.insert, [rowA, A, parentA]);
            await as(B, rule.insert, [rowB, B, parentB]);

            await rejects(() => as(A, rule.insert, [rule.otherRow, A, parentB]), denial);
            await rejects(() => as(A, `update public.${rule.table} set ${rule.field} = $1 where id = $2`,
                [parentB, rowA]), denial);

            const { rows } = await as(A, `update public.${rule.table} set position = 1 where id = $1
                                         returning ${rule.field} as parent_id, position`, [rowA]);
            eq(rows, [{ parent_id: parentA, position: 1 }], `${rule.table} keeps its original parent and can be edited`);
        }
    });

    await check('administrative parent cleanup preserves cascades within the owning account', async () => {
        await q('delete from public.workout_sessions where id = $1', [id('01')]);
        await q('delete from public.saved_meals where id = $1', [id('11')]);
        for (const { table, rowIds } of relations) {
            const { rows } = await q(`select id from public.${table} where id in ($1, $2)`, rowIds);
            eq(rows, [{ id: rowIds[1] }], `${table} retains the other account's row`);
        }
    });

    await check('migration refuses mismatched legacy data atomically and preserves repaired records', async () => {
        const db = new PGlite();
        try {
            const migration = await readFile(migrationFile, 'utf8');
            // This owner-only fixture models old stored relationships without creating accounts or enabling app access.
            await db.exec(`
                create table public.workout_sessions (id uuid primary key, user_id uuid not null);
                create table public.workout_entries (id uuid primary key, user_id uuid not null,
                    session_id uuid not null references public.workout_sessions (id) on delete cascade);
                create table public.workout_sets (id uuid primary key, user_id uuid not null,
                    entry_id uuid not null references public.workout_entries (id) on delete cascade);
                create table public.saved_meals (id uuid primary key, user_id uuid not null);
                create table public.saved_meal_items (id uuid primary key, user_id uuid not null,
                    meal_id uuid not null references public.saved_meals (id) on delete cascade);
            `);
            await db.query('insert into public.saved_meals values ($1, $2)', [id('01'), A]);
            await db.query('insert into public.saved_meal_items values ($1, $2, $3)', [id('02'), B, id('01')]);
            const constraints = () => db.query(`
                select conname, convalidated
                from pg_constraint
                where conrelid = 'public.workout_entries'::regclass
                order by conname
            `).then(({ rows }) => rows);
            const readItem = () => db.query('select * from public.saved_meal_items').then(({ rows }) => rows[0]);
            const earlierConstraints = await constraints();
            const mismatch = await readItem();
            await rejects(() => db.exec(migration), {
                code: '23503',
                message: 'Existing synced rows reference a parent owned by another account',
                detail: 'saved_meal_items_owned_meal_fkey',
            });
            eq(await constraints(), earlierConstraints, 'earlier DDL rolls back');
            eq(await readItem(), mismatch, 'the database leaves the inconsistent record for an explicit repair');

            await db.query('update public.saved_meal_items set user_id = $1 where id = $2', [A, mismatch.id]);
            const repaired = await readItem();
            await db.exec(migration);
            eq(await readItem(), repaired, 'migration does not change repaired data');
            const { rows } = await db.query(`select conname, convalidated
                from pg_constraint
                where conname in ($1, $2, $3)
                order by conname`, relations.map((rule) => rule.constraint));
            eq(rows, relations.map((rule) => rule.constraint).sort().map((conname) => ({ conname, convalidated: true })),
                'all three ownership constraints validate preexisting rows');
        } finally {
            await db.close();
        }
    });
}
