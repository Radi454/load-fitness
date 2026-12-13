-- Clearing a goal on a day that has no row of its own writes that day's row
-- (13 December 2026, from the independent review of PR #6).
--
-- A goal is effective-dated: a day's goal is the newest row on or before it. So
-- "no goal from this day on" has to be said with a row on that day. The clear only
-- ever updated the row for that exact day, and a day that had no row of its own
-- answered `duplicate` and wrote nothing: the previous goal stayed in effect, and
-- the screen that had just cleared it showed the old goal again after the next pull.
-- The device's own copy said cleared, the server said 2,400 kcal, and the day the
-- person cleared kept the goal they had removed.
--
-- The clear now leaves a row on the day whatever is there:
--
--   * a row with numbers on it is emptied in place, one revision on, as before;
--   * a day with no row at all gets one, with no numbers on it. That is the row
--     target_for_day reads for that day and every later day, so they have no goal,
--     while the days before it keep the goal that was in effect then;
--   * a day whose row is already empty changes nothing, and answers `duplicate`,
--     which is what a second clear of the same day means.
--
-- The row is created through the same insert the set path uses, so a concurrent set
-- on that day wins the primary key and the clear answers `duplicate` instead of
-- failing. Nothing here rewrites an existing row's numbers except the clear it is
-- asked for, so this migration is safe on the data already there.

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
    v_result text;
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
        select result into v_result from public.op_ids where user_id = v_uid and op_id = p_op;
        if v_result is null or v_result = 'applied' then
            return 'duplicate';
        end if;
        return v_result;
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
            v_result := 'conflict_rev';
        else
            v_result := 'applied';
        end if;

    elsif p_kind = 'update' then
        update public.nutrition_targets
            set kcal = coalesce((p_target ->> 'kcal')::integer, kcal),
                protein = coalesce((p_target ->> 'protein')::numeric, protein),
                carb = coalesce((p_target ->> 'carb')::numeric, carb),
                fat = coalesce((p_target ->> 'fat')::numeric, fat),
                rev = rev + 1
            where user_id = v_uid and effective_date = v_day and rev = v_base;
        get diagnostics v_hit = row_count;
        if v_hit = 1 then
            v_result := 'applied';
        else
            v_result := 'conflict_rev';
        end if;

    elsif p_kind = 'delete' then
        /* Only a row that still carries numbers is a change. */
        update public.nutrition_targets
            set kcal = null, protein = null, carb = null, fat = null, rev = rev + 1
            where user_id = v_uid and effective_date = v_day
              and (kcal is not null or protein is not null or carb is not null or fat is not null);
        get diagnostics v_hit = row_count;

        if v_hit = 1 then
            v_result := 'applied';
        elsif exists (
            select 1 from public.nutrition_targets
             where user_id = v_uid and effective_date = v_day
        ) then
            /* The day already says "no goal": this clear changed nothing. */
            v_result := 'duplicate';
        else
            /* The day had no row of its own, so the goal in effect came from an
               earlier day. This is the row that ends it: no numbers, from this day
               on, and the earlier days keep theirs. */
            insert into public.nutrition_targets (user_id, effective_date)
            values (v_uid, v_day)
            on conflict (user_id, effective_date) do nothing;
            get diagnostics v_hit = row_count;
            if v_hit = 1 then
                v_result := 'applied';
            else
                /* A set on this day landed first: this clear is not the newest word. */
                v_result := 'duplicate';
            end if;
        end if;

    else
        raise exception 'unknown op kind %', p_kind using errcode = '22023';
    end if;

    update public.op_ids set result = v_result where user_id = v_uid and op_id = p_op;
    return v_result;
end $$;

grant execute on function public.apply_target_op(uuid, text, jsonb) to authenticated;
