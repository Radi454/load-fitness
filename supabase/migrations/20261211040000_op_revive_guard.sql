-- The revive guard, carried inside the write it protects (11 December 2026).
--
-- 20261211030000 put the guard for a stale insert in front of the revive as its own
-- check: read whether a tombstone sits at a later revision, answer duplicate if it
-- does, then update. A check before the write does not protect the write. Another
-- session can delete the meal between the check and the update, and the update then
-- revives a tombstone the check never saw.
--
-- So the guard moves into the UPDATE's own WHERE clause. The row the update touches
-- is the row it tested, in one statement, and a tombstone at a later revision than
-- this insert claims simply does not match: the revive writes nothing, the insert
-- falls through to the existence check, and the answer is duplicate, which is what a
-- stale retry must hear. An insert at or above the tombstone's revision matches and
-- revives, and its revision becomes base + 1, the revision the device records for it.
--
-- The answers themselves do not change. Both cases the guard separates were seeded
-- and measured before and after: a tombstone at revision 3 with an insert at base 2
-- answers duplicate and leaves the row deleted with no revision written; the same
-- tombstone with an insert at base 4 answers applied and stores revision 5.
--
-- This migration restates the two functions that were edited in place after they had
-- already been applied somewhere (20261211030000, 20261211003000, 20261210203100), so
-- a database that ran the older bodies converges on these. apply_target_op is
-- restated unchanged: a goal has no tombstone to revive, so nothing there needs the
-- guard.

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

    /* The op id is recorded before anything else, in the same transaction as the
       change it describes. That ordering is what makes a retry free: an operation
       that already landed answers duplicate without touching a row. */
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
        if v_hit = 1 then
            return 'applied';
        end if;

        /* The id is taken. If the row is this account's and deleted, the person is
           logging the meal again: revive that row rather than refusing or copying it. */
        update public.nutrition_entries
            set log_date = (p_entry ->> 'date')::date,
                created_at = (p_entry ->> 'createdAt')::timestamptz,
                meal = p_entry ->> 'meal',
                food_id = p_entry ->> 'foodId',
                food_revision = (p_entry ->> 'foodRevision')::integer,
                quantity = p_entry -> 'quantity',
                resolved = p_entry -> 'resolved',
                snapshot = p_entry -> 'snapshot',
                deleted_at = null,
                rev = greatest(public.nutrition_entries.rev, v_base) + 1
            where id = v_id and user_id = v_uid and deleted_at is not null
              and rev <= v_base;
        get diagnostics v_hit = row_count;
        if v_hit = 1 then
            return 'applied';
        end if;

        /* Not revived: either this account's live row, which means the insert already
           landed, or a row this account cannot see, which is not its id to know about. */
        if exists (
            select 1 from public.nutrition_entries
             where id = v_id and user_id = v_uid
        ) then
            return 'duplicate';
        end if;
        return 'conflict_rev';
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
            /* Already deleted, or never on the server: nothing changed, and answering
               applied would be a claim the next pull contradicts. */
            return 'duplicate';
        end if;
        return 'applied';
    end if;

    raise exception 'unknown op kind %', p_kind using errcode = '22023';
end $$;

revoke execute on function public.apply_food_op(uuid, text, jsonb) from public, anon;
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
