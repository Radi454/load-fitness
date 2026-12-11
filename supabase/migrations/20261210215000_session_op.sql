-- A finished workout goes up as one operation (decided 10 December 2026: the open
-- session stays local, and its sets sync with the session once the session is
-- finished). One call carries the session, its entries and the sets that were
-- logged, so a half-uploaded session cannot exist: either the whole workout is on
-- the server or none of it is.
--
-- Sets are events (§2). They are inserted and never edited; an undone set travels
-- as a tombstone with its deleted_at, which is how a device that was offline learns
-- the set was undone.

create function public.apply_session_op(p_op uuid, p_kind text, p_session jsonb)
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
