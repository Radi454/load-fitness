-- A synced child and its parent belong to the same account. The RLS policies
-- continue to control access to each row. The foreign keys enforce ownership
-- across the relationship, including writes made by privileged connections.
do $$
declare
    failed_constraint text;
begin
    alter table public.workout_sessions
        add constraint workout_sessions_owner_id_key unique (user_id, id);
    alter table public.workout_entries
        add constraint workout_entries_owner_id_key unique (user_id, id);
    alter table public.saved_meals
        add constraint saved_meals_owner_id_key unique (user_id, id);

    alter table public.workout_entries
        drop constraint workout_entries_session_id_fkey,
        add constraint workout_entries_owned_session_fkey
            foreign key (user_id, session_id)
            references public.workout_sessions (user_id, id) on delete cascade;

    alter table public.workout_sets
        drop constraint workout_sets_entry_id_fkey,
        add constraint workout_sets_owned_entry_fkey
            foreign key (user_id, entry_id)
            references public.workout_entries (user_id, id) on delete cascade;

    alter table public.saved_meal_items
        drop constraint saved_meal_items_meal_id_fkey,
        add constraint saved_meal_items_owned_meal_fkey
            foreign key (user_id, meal_id)
            references public.saved_meals (user_id, id) on delete cascade;

    create index workout_entries_session_owner_idx on public.workout_entries (session_id, user_id);
    create index workout_sets_entry_owner_idx on public.workout_sets (entry_id, user_id);
    create index saved_meal_items_meal_owner_idx on public.saved_meal_items (meal_id, user_id);
exception
    when foreign_key_violation then
        get stacked diagnostics failed_constraint = constraint_name;
        raise exception using
            errcode = '23503',
            message = 'Existing synced rows reference a parent owned by another account',
            detail = failed_constraint,
            hint = 'Resolve the affected links in a reviewed repair before retrying this migration.';
end $$;
