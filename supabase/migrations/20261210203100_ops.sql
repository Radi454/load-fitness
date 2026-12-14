-- The write path. One function per operation kind, one operation per call, so the
-- op id and the change it causes are committed or rolled back together.
--
-- Return codes the client maps to the three visible states plus retry:
--   applied           the change landed now
--   duplicate         nothing changed: this op id already landed, or the row id
--                    is already on the server (a restore that reached it twice)
--   conflict_deleted  the record was deleted on another device; the delete wins
--   conflict_rev      the record changed on another device; the client refetches
--                    and re-applies on the new revision

create function public.apply_food_op(p_op uuid, p_kind text, p_entry jsonb)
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
        insert into public.nutrition_entries (
            id, user_id, log_date, created_at, meal, food_id, food_revision,
            quantity, resolved, snapshot
        ) values (
            v_id, v_uid, (p_entry ->> 'date')::date, (p_entry ->> 'createdAt')::timestamptz,
            p_entry ->> 'meal', p_entry ->> 'foodId', (p_entry ->> 'foodRevision')::integer,
            p_entry -> 'quantity', p_entry -> 'resolved', p_entry -> 'snapshot'
        )
        on conflict (id) do nothing;
        get diagnostics v_hit = row_count;
        if v_hit = 0 then
            return 'duplicate';
        end if;
        return 'applied';
    end if;

    if p_kind = 'update' then
        update public.nutrition_entries
            set quantity = coalesce(p_entry -> 'quantity', quantity),
                resolved = coalesce(p_entry -> 'resolved', resolved),
                meal = coalesce(p_entry ->> 'meal', meal),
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
        return 'applied';
    end if;

    raise exception 'unknown op kind %', p_kind using errcode = '22023';
end $$;

grant execute on function public.apply_food_op(uuid, text, jsonb) to authenticated;
