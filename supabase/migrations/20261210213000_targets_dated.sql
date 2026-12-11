-- Calorie goals become effective-dated (decided 10 December 2026).
--
-- One goal per account per effective day, keyed to the local log day. A day's
-- goal is the row with the greatest effective_date on or before that day, so an
-- older day keeps the goal that was in effect then.
--
-- This is its own migration rather than an edit of the first one, so the change
-- the decision caused is visible in the history the lanes build on.

alter table public.nutrition_targets add column effective_date date;

-- No hosted project has ever run this schema, so this backfill should touch
-- nothing. If a row is here anyway, it becomes effective from the day it was last
-- written: earlier days keep no goal rather than inheriting one they never had.
update public.nutrition_targets set effective_date = updated_at::date where effective_date is null;

alter table public.nutrition_targets alter column effective_date set not null;
alter table public.nutrition_targets drop constraint nutrition_targets_pkey;
alter table public.nutrition_targets add primary key (user_id, effective_date);

-- The goal in effect on a day, which is what the log and the analytics read.
create function public.target_for_day(p_day date)
returns setof public.nutrition_targets
language sql stable security invoker as $$
    select *
      from public.nutrition_targets
     where user_id = auth.uid()
       and effective_date <= p_day
     order by effective_date desc
     limit 1
$$;

-- The write path for goals, the same shape as apply_food_op: one operation per
-- call, the op id recorded in the same transaction as the change.
--   applied         the goal landed
--   duplicate       this op id already landed; nothing changed
--   conflict_rev    that day already has a goal (on insert), or the goal changed
--                   on another device (on update): refetch and edit on the new
--                   revision
create function public.apply_target_op(p_op uuid, p_kind text, p_target jsonb)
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

    raise exception 'unknown op kind %', p_kind using errcode = '22023';
end $$;

grant execute on function public.target_for_day(date) to authenticated;
grant execute on function public.apply_target_op(uuid, text, jsonb) to authenticated;
