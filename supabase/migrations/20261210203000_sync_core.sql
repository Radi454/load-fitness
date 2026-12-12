-- LOAD sync core (draft until docs/sync/contract-draft.md is frozen).
--
-- Two mechanisms everything else depends on:
--
-- 1. A pull cursor that cannot skip a row. Every synced row carries `sync_xid`,
--    the transaction id that last wrote it, stamped by a trigger. A pull reads
--    `sync_xid >= cursor and sync_xid < public.pull_watermark()`, and the next
--    cursor is that watermark. The watermark is the oldest transaction still in
--    flight, so a row written by a transaction that commits late is never
--    skipped: it was excluded by the previous pull, and its id is still above
--    the cursor, so the next pull returns it.
--
-- 2. Idempotent operations. Every client operation has an op id, recorded in
--    `op_ids` in the same transaction as the change it causes. A retry after a
--    lost response hits the primary key and changes nothing.
--
-- Rows are per record, not per document, so two devices editing different
-- records never overwrite each other. Mutable rows carry `rev`; a write must
-- send the rev it was based on.

create table public.accounts (
    user_id uuid primary key references auth.users (id) on delete cascade,
    settings jsonb not null default '{}'::jsonb,
    rev integer not null default 1,
    sync_xid bigint not null,
    updated_at timestamptz not null default now()
);

create table public.workout_sessions (
    id uuid primary key,
    user_id uuid not null references auth.users (id) on delete cascade,
    name text not null,
    started_at bigint not null,
    ended_at bigint,
    plan_id text,
    plan_day integer,
    deleted_at timestamptz,
    rev integer not null default 1,
    sync_xid bigint not null,
    updated_at timestamptz not null default now()
);

create table public.workout_entries (
    id uuid primary key,
    user_id uuid not null references auth.users (id) on delete cascade,
    session_id uuid not null references public.workout_sessions (id) on delete cascade,
    exercise_id text not null,
    position integer not null,
    target_low integer,
    target_high integer,
    rest integer,
    active integer,
    deleted_at timestamptz,
    rev integer not null default 1,
    sync_xid bigint not null,
    updated_at timestamptz not null default now()
);

-- A logged set is an event: it is never edited, it is undone (a tombstone) and
-- re-logged. That keeps the set history honest and removes the edit conflict.
create table public.workout_sets (
    id uuid primary key,
    user_id uuid not null references auth.users (id) on delete cascade,
    entry_id uuid not null references public.workout_entries (id) on delete cascade,
    position integer not null,
    reps integer not null,
    weight numeric not null default 0,
    rir numeric,
    kind text not null default 'work' check (kind in ('warmup', 'work')),
    done boolean not null default false,
    logged_at bigint not null,
    deleted_at timestamptz,
    rev integer not null default 1,
    sync_xid bigint not null,
    updated_at timestamptz not null default now()
);

-- A food entry is a record the user edits: quantity, meal slot, delete. It keeps
-- a frozen snapshot of what it was logged with, so a catalog change never
-- rewrites history.
create table public.nutrition_entries (
    id uuid primary key,
    user_id uuid not null references auth.users (id) on delete cascade,
    log_date date not null,
    created_at timestamptz not null,
    meal text not null check (meal in ('breakfast', 'lunch', 'dinner', 'snack')),
    food_id text not null,
    food_revision integer not null,
    quantity jsonb not null,
    resolved jsonb not null,
    snapshot jsonb not null,
    deleted_at timestamptz,
    rev integer not null default 1,
    sync_xid bigint not null,
    updated_at timestamptz not null default now()
);

create table public.nutrition_targets (
    user_id uuid primary key references auth.users (id) on delete cascade,
    kcal integer,
    protein numeric,
    carb numeric,
    fat numeric,
    rev integer not null default 1,
    sync_xid bigint not null,
    updated_at timestamptz not null default now()
);

create table public.saved_meals (
    id uuid primary key,
    user_id uuid not null references auth.users (id) on delete cascade,
    name text not null,
    created_at timestamptz not null,
    deleted_at timestamptz,
    rev integer not null default 1,
    sync_xid bigint not null,
    updated_at timestamptz not null default now()
);

create table public.saved_meal_items (
    id uuid primary key,
    user_id uuid not null references auth.users (id) on delete cascade,
    meal_id uuid not null references public.saved_meals (id) on delete cascade,
    position integer not null,
    food_id text not null,
    food_revision integer not null,
    quantity jsonb not null,
    resolved jsonb not null,
    snapshot jsonb not null,
    deleted_at timestamptz,
    rev integer not null default 1,
    sync_xid bigint not null,
    updated_at timestamptz not null default now()
);

create table public.op_ids (
    user_id uuid not null references auth.users (id) on delete cascade,
    op_id uuid not null,
    kind text not null,
    applied_at timestamptz not null default now(),
    primary key (user_id, op_id)
);

create index workout_sessions_sync on public.workout_sessions (user_id, sync_xid);
create index workout_entries_sync on public.workout_entries (user_id, sync_xid);
create index workout_sets_sync on public.workout_sets (user_id, sync_xid);
create index nutrition_entries_sync on public.nutrition_entries (user_id, sync_xid);
create index nutrition_entries_day on public.nutrition_entries (user_id, log_date);
create index saved_meal_items_sync on public.saved_meal_items (user_id, sync_xid);

create function public.stamp_sync() returns trigger
language plpgsql as $$
begin
    new.sync_xid := pg_current_xact_id()::text::bigint;
    new.updated_at := now();
    return new;
end $$;

create trigger accounts_stamp before insert or update on public.accounts
    for each row execute function public.stamp_sync();
create trigger workout_sessions_stamp before insert or update on public.workout_sessions
    for each row execute function public.stamp_sync();
create trigger workout_entries_stamp before insert or update on public.workout_entries
    for each row execute function public.stamp_sync();
create trigger workout_sets_stamp before insert or update on public.workout_sets
    for each row execute function public.stamp_sync();
create trigger nutrition_entries_stamp before insert or update on public.nutrition_entries
    for each row execute function public.stamp_sync();
create trigger nutrition_targets_stamp before insert or update on public.nutrition_targets
    for each row execute function public.stamp_sync();
create trigger saved_meals_stamp before insert or update on public.saved_meals
    for each row execute function public.stamp_sync();
create trigger saved_meal_items_stamp before insert or update on public.saved_meal_items
    for each row execute function public.stamp_sync();

-- The oldest transaction still in flight. Everything below it has committed and
-- is safe to hand to a client; everything at or above it may still be undone.
create function public.pull_watermark() returns bigint
language sql stable as $$
    select pg_snapshot_xmin(pg_current_snapshot())::text::bigint
$$;

-- Row level security: one owner per row, reads and writes both.
alter table public.accounts enable row level security;
alter table public.workout_sessions enable row level security;
alter table public.workout_entries enable row level security;
alter table public.workout_sets enable row level security;
alter table public.nutrition_entries enable row level security;
alter table public.nutrition_targets enable row level security;
alter table public.saved_meals enable row level security;
alter table public.saved_meal_items enable row level security;
alter table public.op_ids enable row level security;

create policy accounts_owner on public.accounts for all to authenticated
    using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy workout_sessions_owner on public.workout_sessions for all to authenticated
    using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy workout_entries_owner on public.workout_entries for all to authenticated
    using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy workout_sets_owner on public.workout_sets for all to authenticated
    using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy nutrition_entries_owner on public.nutrition_entries for all to authenticated
    using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy nutrition_targets_owner on public.nutrition_targets for all to authenticated
    using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy saved_meals_owner on public.saved_meals for all to authenticated
    using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy saved_meal_items_owner on public.saved_meal_items for all to authenticated
    using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy op_ids_owner on public.op_ids for all to authenticated
    using (user_id = auth.uid()) with check (user_id = auth.uid());

grant usage on schema public to authenticated;
grant select, insert, update, delete on
    public.accounts, public.workout_sessions, public.workout_entries, public.workout_sets,
    public.nutrition_entries, public.nutrition_targets, public.saved_meals,
    public.saved_meal_items, public.op_ids
    to authenticated;
revoke all on all tables in schema public from anon;
