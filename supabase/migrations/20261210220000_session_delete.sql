-- Deleting a session travels as a tombstone (decided 10 December 2026: a delete stays
-- a tombstone, "log it again" is an explicit choice that creates a new record with a
-- new id, and nothing revives the deleted record).
--
-- The delete is an operation like any other: it carries an op id, that id is recorded
-- in the same statement as the change, and a replay changes nothing. A delete of a
-- session that is already gone answers `duplicate` for the same reason an insert of a
-- session that is already there does: nothing changed, and answering `applied` would
-- be a claim the next pull contradicts.
--
-- The row is kept, with its entries and its sets: a device that was offline needs to
-- learn that the session is gone, and a device that never had it must not be handed a
-- half-deleted workout. What the pull shows is a tombstone, and what the app does with
-- it is remove the session from its own copy.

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
        return 'applied';
    end if;

    if p_kind <> 'insert' then
        raise exception 'a finished session is uploaded once; % is not supported', p_kind using errcode = '22023';
    end if;

    insert into public.workout_sessions (id, user_id, name, started_at, ended_at, plan_id, plan_day)
    values (
        v_id, v_uid,
        p_session ->> 'name',
        (p_session ->> 'startedAt')::bigint,
        (p_session ->> 'endedAt')::bigint,
        p_session ->> 'planId',
        (p_session ->> 'planDay')::integer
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

    insert into public.workout_sets (id, user_id, entry_id, position, reps, weight, rir, kind, done, logged_at, deleted_at)
    select
        (s ->> 'id')::uuid, v_uid, (e ->> 'id')::uuid, (s ->> 'position')::integer,
        (s ->> 'reps')::integer, coalesce((s ->> 'weight')::numeric, 0), (s ->> 'rir')::numeric,
        coalesce(s ->> 'kind', 'work'), coalesce((s ->> 'done')::boolean, true),
        (s ->> 'loggedAt')::bigint, (s ->> 'deletedAt')::timestamptz
      from jsonb_array_elements(coalesce(p_session -> 'entries', '[]'::jsonb)) as e,
           jsonb_array_elements(coalesce(e -> 'sets', '[]'::jsonb)) as s
    on conflict (id) do nothing;

    return 'applied';
end $$;

grant execute on function public.apply_session_op(uuid, text, jsonb) to authenticated;
