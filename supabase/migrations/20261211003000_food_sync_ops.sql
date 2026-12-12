-- Two holes the food sync path exposed in the write functions (decided 11
-- December 2026, the meal-sync lane). Both are changes to functions that already
-- exist, not to the schema: no table, column or policy moves.
--
-- 1. A deleted meal can come back with the same id. The log offers undo, and the
--    undo puts the SAME entry id back (a copy would be a second record of one
--    meal). Until now an insert over a tombstone answered `duplicate`, which
--    meant the meal came back on the device that undid it and stayed deleted
--    everywhere else. An insert now revives a row that is deleted and owned by
--    the caller, and still answers `duplicate` for a row that is already live, so
--    a retried insert after a lost answer still changes nothing.
--
--    The revive is revision-checked, because a revive that only asked "is this row
--    deleted and mine" would let an OLD insert bring back a meal the person has
--    since deleted: an insert made before the delete, arriving after it, is the
--    same bytes as a deliberate undo unless the revision tells them apart. The
--    rule is one line, and it is the whole condition:
--
--        revive only when the insert is at least as new as the tombstone it
--        revives, that is, when the incoming baseRev >= the stored rev.
--
--    A stale insert answers `duplicate`, not `conflict_rev`: the operation is
--    obsolete rather than refused, so it leaves the queue and the next pull
--    removes the meal from the device that still shows it. `conflict_rev` would
--    leave a failed operation stopping the queue for a meal already deleted.
--    For this to work the device has to send the revision it knows, which it now
--    keeps after a delete (storage/outbox.ts: settleOp and planEntryChange).
--
-- 2. "No goal from this day on" is a thing a person can say: the settings screen
--    has a clear button. It travels as a delete for that day, which keeps the row
--    (so an older day keeps the goal it had) and empties its numbers. That is
--    what target_for_day reads as "no goal in effect".

create or replace function public.apply_food_op(p_op uuid, p_kind text, p_entry jsonb)
returns text
language plpgsql
security invoker
as $$
declare
    v_uid uuid := auth.uid();
    v_id uuid := (p_entry ->> 'id')::uuid;
    v_base integer := coalesce((p_entry ->> 'baseRev')::integer, 0);
    v_hit integer;
begin
    if v_uid is null then
        raise exception 'unauthenticated' using errcode = '28000';
    end if;
    if v_id is null then
        raise exception 'entry id is required' using errcode = '22023';
    end if;

    insert into public.op_ids (user_id, op_id, kind) values (v_uid, p_op, p_kind)
        on conflict (user_id, op_id) do nothing;
    get diagnostics v_hit = row_count;
    if v_hit = 0 then
        return 'duplicate';
    end if;

    if p_kind = 'insert' then
        /* The tombstone wins unless this insert is at least as new as it is. */
        if exists (
            select 1 from public.nutrition_entries
             where id = v_id
               and user_id = v_uid
               and deleted_at is not null
               and rev > v_base
        ) then
            return 'duplicate';
        end if;

        insert into public.nutrition_entries (
            id, user_id, log_date, created_at, meal, food_id, food_revision,
            quantity, resolved, snapshot
        ) values (
            v_id, v_uid, (p_entry ->> 'date')::date, (p_entry ->> 'createdAt')::timestamptz,
            p_entry ->> 'meal', p_entry ->> 'foodId', (p_entry ->> 'foodRevision')::integer,
            p_entry -> 'quantity', p_entry -> 'resolved', p_entry -> 'snapshot'
        )
        on conflict (id) do update
            set log_date = excluded.log_date,
                created_at = excluded.created_at,
                meal = excluded.meal,
                food_id = excluded.food_id,
                food_revision = excluded.food_revision,
                quantity = excluded.quantity,
                resolved = excluded.resolved,
                snapshot = excluded.snapshot,
                deleted_at = null,
                rev = public.nutrition_entries.rev + 1
            where public.nutrition_entries.deleted_at is not null
              and public.nutrition_entries.user_id = v_uid;
        get diagnostics v_hit = row_count;
        if v_hit = 0 then
            -- Already live: the same meal, uploaded twice, is one meal.
            return 'duplicate';
        end if;
        return 'applied';
    end if;

    if p_kind = 'update' then
        update public.nutrition_entries
            set quantity = coalesce(p_entry -> 'quantity', quantity),
                resolved = coalesce(p_entry -> 'resolved', resolved),
                meal = coalesce(p_entry ->> 'meal', meal),
                log_date = coalesce((p_entry ->> 'date')::date, log_date),
                rev = rev + 1
            where id = v_id and user_id = v_uid and rev = v_base and deleted_at is null;
        get diagnostics v_hit = row_count;
        if v_hit = 1 then
            return 'applied';
        end if;
        if exists (select 1 from public.nutrition_entries where id = v_id and user_id = v_uid and deleted_at is not null) then
            return 'conflict_deleted';
        end if;
        return 'conflict_rev';
    end if;

    if p_kind = 'delete' then
        update public.nutrition_entries
            set deleted_at = now(), rev = rev + 1
            where id = v_id and user_id = v_uid and deleted_at is null;
        get diagnostics v_hit = row_count;
        if v_hit = 0 then
            -- Already gone, or never here: either way this delete changed nothing.
            return 'duplicate';
        end if;
        return 'applied';
    end if;

    raise exception 'unknown op kind %', p_kind using errcode = '22023';
end $$;

grant execute on function public.apply_food_op(uuid, text, jsonb) to authenticated;

create or replace function public.apply_target_op(p_op uuid, p_kind text, p_target jsonb)
returns text
language plpgsql
security invoker
as $$
declare
    v_uid uuid := auth.uid();
    v_day date := (p_target ->> 'date')::date;
    v_base integer := coalesce((p_target ->> 'baseRev')::integer, 0);
    v_hit integer;
begin
    if v_uid is null then
        raise exception 'unauthenticated' using errcode = '28000';
    end if;
    if v_day is null then
        raise exception 'effective date is required' using errcode = '22023';
    end if;

    insert into public.op_ids (user_id, op_id, kind) values (v_uid, p_op, p_kind)
        on conflict (user_id, op_id) do nothing;
    get diagnostics v_hit = row_count;
    if v_hit = 0 then
        return 'duplicate';
    end if;

    if p_kind = 'insert' then
        insert into public.nutrition_targets (user_id, effective_date, kcal, protein, carb, fat)
        values (
            v_uid, v_day,
            (p_target ->> 'kcal')::integer,
            (p_target ->> 'protein')::numeric,
            (p_target ->> 'carb')::numeric,
            (p_target ->> 'fat')::numeric
        )
        on conflict (user_id, effective_date) do nothing;
        get diagnostics v_hit = row_count;
        if v_hit = 0 then
            return 'conflict_rev';
        end if;
        return 'applied';
    end if;

    if p_kind = 'update' then
        update public.nutrition_targets
            set kcal = coalesce((p_target ->> 'kcal')::integer, kcal),
                protein = coalesce((p_target ->> 'protein')::numeric, protein),
                carb = coalesce((p_target ->> 'carb')::numeric, carb),
                fat = coalesce((p_target ->> 'fat')::numeric, fat),
                rev = rev + 1
            where user_id = v_uid and effective_date = v_day and rev = v_base;
        get diagnostics v_hit = row_count;
        if v_hit = 1 then
            return 'applied';
        end if;
        return 'conflict_rev';
    end if;

    if p_kind = 'delete' then
        update public.nutrition_targets
            set kcal = null, protein = null, carb = null, fat = null, rev = rev + 1
            where user_id = v_uid and effective_date = v_day;
        get diagnostics v_hit = row_count;
        if v_hit = 0 then
            -- No goal was ever in effect from that day: there is nothing to clear.
            return 'duplicate';
        end if;
        return 'applied';
    end if;

    raise exception 'unknown op kind %', p_kind using errcode = '22023';
end $$;

grant execute on function public.apply_target_op(uuid, text, jsonb) to authenticated;
