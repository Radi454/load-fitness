-- An interval (Tabata) session travels with its rounds and its timing.
--
-- A weights session records sets; an interval session records rounds. Until now a
-- round lived only in the device's own snapshot (`Session.intervalLog`), so a Tabata
-- session reached the account as a session with no entries at all: the other device
-- could not show a single round, and a session uploaded from one device came back on
-- the second as a workout with nothing in it.
--
-- Three things change here, and each of them is a fact the device already had:
--
--   * the session carries the mode it was run in and the plan it was run against
--     (work seconds, rest seconds, how many rounds), so a round's numbers mean
--     something without the plan sitting on one device;
--   * a round gets a table of its own: the round number, when it started, when it
--     ended, the rest actually taken after it, and whether it was cut short. A round
--     is an event like a set (§2): written once, never edited;
--   * a set keeps the work and rest it was measured with. The weights lane already
--     writes `startedAt`, `finishedAt` and `restMs` on the device and the fast path
--     leaves them out; until now both were dropped on the way up, so "غير مقاس" and
--     a measured set were the same row on the server.
--
-- Nothing is backfilled: a session uploaded before this migration has no rounds
-- because it never carried any, and inventing them from the plan would be a claim
-- about a workout nobody measured.

alter table public.workout_sessions
    add column mode text not null default 'weights' check (mode in ('weights', 'interval')),
    add column work_sec integer,
    add column rest_sec integer,
    add column rounds_planned integer,
    add column round_template text;

alter table public.workout_sets
    add column started_at bigint,
    add column finished_at bigint,
    add column rest_ms integer;

create table public.workout_rounds (
    id uuid primary key,
    user_id uuid not null references auth.users (id) on delete cascade,
    session_id uuid not null,
    n integer not null,
    started_at bigint not null,
    finished_at bigint not null,
    rest_ms integer,
    skipped boolean not null default false,
    deleted_at timestamptz,
    rev integer not null default 1,
    sync_xid bigint not null,
    updated_at timestamptz not null default now()
);

-- A round and its session belong to the same account, enforced by the key and not
-- only by row level security: the same relationship `20261214072309` gives every
-- synced child, so a privileged connection cannot hang one account's round off
-- another account's session either.
alter table public.workout_rounds
    add constraint workout_rounds_owned_session_fkey
        foreign key (user_id, session_id)
        references public.workout_sessions (user_id, id) on delete cascade;

-- One round number per session, so a retry that lands twice cannot double a round
-- the way a second insert of the same id cannot. The id is the primary key; this is
-- the rule the device relies on when it derives a round's id from its own log.
create unique index workout_rounds_session_n on public.workout_rounds (session_id, n);
create index workout_rounds_session_owner_idx on public.workout_rounds (session_id, user_id);
create index workout_rounds_sync on public.workout_rounds (user_id, sync_xid);

create trigger workout_rounds_stamp before insert or update on public.workout_rounds
    for each row execute function public.stamp_sync();

alter table public.workout_rounds enable row level security;
/* Per command, and no delete: a row leaves through a tombstone, never through a
   DELETE (20261213103000). The operation functions only ever insert or update, so
   they are unaffected. */
create policy workout_rounds_select on public.workout_rounds for select to authenticated
    using (user_id = auth.uid());
create policy workout_rounds_insert on public.workout_rounds for insert to authenticated
    with check (user_id = auth.uid());
create policy workout_rounds_update on public.workout_rounds for update to authenticated
    using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, insert, update on public.workout_rounds to authenticated;

-- The upload now carries the session's mode and plan, the rounds it ran, and each
-- set's measured work and rest. The shape of the call is unchanged, so a device on
-- the old payload still uploads: everything added here is optional and defaults to
-- what the old payload meant (a weights session, rounds with no timing).
create or replace function public.apply_session_op(p_op uuid, p_kind text, p_session jsonb)
returns text
language plpgsql
security invoker
as $$
declare
    v_uid uuid := auth.uid();
    v_id uuid := (p_session ->> 'id')::uuid;
    v_hit integer;
begin
    if v_uid is null then
        raise exception 'unauthenticated' using errcode = '28000';
    end if;
    if v_id is null then
        raise exception 'session id is required' using errcode = '22023';
    end if;

    insert into public.op_ids (user_id, op_id, kind) values (v_uid, p_op, p_kind)
        on conflict (user_id, op_id) do nothing;
    get diagnostics v_hit = row_count;
    if v_hit = 0 then
        return 'duplicate';
    end if;

    if p_kind = 'delete' then
        update public.workout_sessions
           set deleted_at = now(), rev = rev + 1
         where id = v_id and user_id = v_uid and deleted_at is null;
        get diagnostics v_hit = row_count;
        if v_hit = 0 then
            -- Already deleted, or never on the server: either way this delete changed
            -- nothing, and the device that sent it is up to date after its next pull.
            return 'duplicate';
        end if;
        /* The rounds go the same way as their session, as tombstones: a device that
           pulls after this delete learns the rounds are gone instead of being handed
           the rounds of a workout it no longer has. The rows stay where they are, so
           the delete stays one revision of one record and nothing is destroyed. */
        update public.workout_rounds
           set deleted_at = now(), rev = rev + 1
         where session_id = v_id and user_id = v_uid and deleted_at is null;
        return 'applied';
    end if;

    if p_kind <> 'insert' then
        raise exception 'a finished session is uploaded once; % is not supported', p_kind using errcode = '22023';
    end if;

    insert into public.workout_sessions
        (id, user_id, name, started_at, ended_at, plan_id, plan_day,
         mode, work_sec, rest_sec, rounds_planned, round_template)
    values (
        v_id, v_uid,
        p_session ->> 'name',
        (p_session ->> 'startedAt')::bigint,
        (p_session ->> 'endedAt')::bigint,
        p_session ->> 'planId',
        (p_session ->> 'planDay')::integer,
        coalesce(p_session ->> 'mode', 'weights'),
        (p_session ->> 'workSec')::integer,
        (p_session ->> 'restSec')::integer,
        (p_session ->> 'roundsPlanned')::integer,
        p_session ->> 'roundTemplate'
    )
    on conflict (id) do nothing;
    get diagnostics v_hit = row_count;
    if v_hit = 0 then
        -- The same workout, uploaded again under a new op id: it is already here.
        return 'duplicate';
    end if;

    insert into public.workout_entries (id, user_id, session_id, exercise_id, position, target_low, target_high, rest, active)
    select
        (e ->> 'id')::uuid, v_uid, v_id, e ->> 'exerciseId', (e ->> 'position')::integer,
        (e ->> 'targetLow')::integer, (e ->> 'targetHigh')::integer,
        (e ->> 'rest')::integer, (e ->> 'active')::integer
      from jsonb_array_elements(coalesce(p_session -> 'entries', '[]'::jsonb)) as e
    on conflict (id) do nothing;

    insert into public.workout_sets
        (id, user_id, entry_id, position, reps, weight, rir, kind, done, logged_at, deleted_at,
         started_at, finished_at, rest_ms)
    select
        (s ->> 'id')::uuid, v_uid, (e ->> 'id')::uuid, (s ->> 'position')::integer,
        (s ->> 'reps')::integer, coalesce((s ->> 'weight')::numeric, 0), (s ->> 'rir')::numeric,
        coalesce(s ->> 'kind', 'work'), coalesce((s ->> 'done')::boolean, true),
        (s ->> 'loggedAt')::bigint, (s ->> 'deletedAt')::timestamptz,
        (s ->> 'startedAt')::bigint, (s ->> 'finishedAt')::bigint, (s ->> 'restMs')::integer
      from jsonb_array_elements(coalesce(p_session -> 'entries', '[]'::jsonb)) as e,
           jsonb_array_elements(coalesce(e -> 'sets', '[]'::jsonb)) as s
    on conflict (id) do nothing;

    /* Rounds belong to the session, not to an entry: an interval round has no
       weight and no reps, so it is not a set and never hangs off one. */
    insert into public.workout_rounds
        (id, user_id, session_id, n, started_at, finished_at, rest_ms, skipped, deleted_at)
    select
        (r ->> 'id')::uuid, v_uid, v_id, (r ->> 'n')::integer,
        (r ->> 'startedAt')::bigint, (r ->> 'finishedAt')::bigint,
        (r ->> 'restMs')::integer, coalesce((r ->> 'skipped')::boolean, false),
        (r ->> 'deletedAt')::timestamptz
      from jsonb_array_elements(coalesce(p_session -> 'rounds', '[]'::jsonb)) as r
    /* No conflict target on purpose: a round is also unique per (session, n), and a
       second device that derived a different id for the same round number must not
       fail the whole upload over it. */
    on conflict do nothing;

    return 'applied';
end $$;

grant execute on function public.apply_session_op(uuid, text, jsonb) to authenticated;
