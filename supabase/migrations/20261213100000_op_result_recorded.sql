-- The operation records the answer it gave, and a retry is told that answer again
-- (13 December 2026, from the independent review of PR #6).
--
-- The op id was recorded before the function knew what it was going to answer, and
-- every later call with that op id answered `duplicate`. That is right for an
-- operation that landed: nothing changed, and `duplicate` says so. It is wrong for
-- one that was refused. A refusal is answered `conflict_rev` or `conflict_deleted`
-- so the device refetches the row and re-applies on the revision it now holds; but
-- the refusal had already written the op id, so the retry after a lost answer came
-- back `duplicate`, which the outbox settles as success. The row never arrived and
-- the queue moved on: the person's edit was dropped by a lost HTTP response.
--
-- So the answer is written to the op row in the same transaction as the change,
-- and a call that finds its op id already recorded answers with what that op
-- actually did:
--
--   * a refusal (`conflict_rev`, `conflict_deleted`) is replayed word for word, so
--     a retry is refused again and the device can do what a refusal asks for;
--   * anything that was `applied` still answers `duplicate`, because that is the
--     true statement about this call: the change is on the server and this call
--     changed nothing. The client has always read `duplicate` that way, and its
--     settle path records no revision for it, which is also right: the pull brings
--     the revision the row actually landed at.
--
-- A row written before this migration has no answer recorded (`result` is null).
-- A retry of one of those answers `duplicate`, exactly as it did before, so a
-- database that upgrades mid-queue does not start replaying a refusal it never
-- stored. `apply_session_op` is untouched: its only answers are `applied` and
-- `duplicate`, which the old replay already returned faithfully.

alter table public.op_ids add column result text;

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
    v_result text;
begin
    if v_uid is null then
        raise exception 'unauthenticated' using errcode = '28000';
    end if;
    if v_id is null then
        raise exception 'entry id is required' using errcode = '22023';
    end if;

    /* The op id is claimed first, in the same transaction as the change it
       describes, so two tabs sending one operation still apply it once. Claiming it
       says nothing about the answer: the answer is written below, before this
       transaction commits, and a later call reads it back. */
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
        /* A tombstone at a later revision than this operation claims is not this
           insert's to revive: it is a stale retry, and reviving it would bring back a
           meal the person deleted. So the gate answers duplicate, and the revive below
           only runs when the insert is at least as new as the tombstone.
           The gate is the only reason base can exceed the stored revision on that
           path, and the revive's greatest() is what keeps the server's revision equal
           to the one the device will record. Keep the two together: the gate alone
           leaves the device ahead by one, and greatest() alone would let a stale
           insert pick up the server's revision and revive the meal. */
        if exists (
            select 1 from public.nutrition_entries
             where id = v_id and user_id = v_uid and deleted_at is not null
               and rev > v_base
        ) then
            v_result := 'duplicate';
        else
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
                v_result := 'applied';
            else
                /* The id is taken. If the row is this account's and deleted, the
                   person is logging the meal again: revive that row rather than
                   refusing or copying it. */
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
                    where id = v_id and user_id = v_uid and deleted_at is not null;
                get diagnostics v_hit = row_count;

                if v_hit = 1 then
                    v_result := 'applied';
                elsif exists (
                    /* This account's live row: the insert already landed. */
                    select 1 from public.nutrition_entries
                     where id = v_id and user_id = v_uid
                ) then
                    v_result := 'duplicate';
                else
                    /* A row this account cannot see: not its id to know about, and the
                       same answer an edit to somebody else's row gets. */
                    v_result := 'conflict_rev';
                end if;
            end if;
        end if;

    elsif p_kind = 'update' then
        update public.nutrition_entries
            set quantity = coalesce(p_entry -> 'quantity', quantity),
                resolved = coalesce(p_entry -> 'resolved', resolved),
                meal = coalesce(p_entry ->> 'meal', meal),
                log_date = coalesce((p_entry ->> 'date')::date, log_date),
                rev = rev + 1
            where id = v_id and user_id = v_uid and rev = v_base and deleted_at is null;
        get diagnostics v_hit = row_count;
        if v_hit = 1 then
            v_result := 'applied';
        elsif exists (select 1 from public.nutrition_entries where id = v_id and user_id = v_uid and deleted_at is not null) then
            v_result := 'conflict_deleted';
        else
            v_result := 'conflict_rev';
        end if;

    elsif p_kind = 'delete' then
        update public.nutrition_entries
            set deleted_at = now(), rev = rev + 1
            where id = v_id and user_id = v_uid and deleted_at is null;
        get diagnostics v_hit = row_count;
        if v_hit = 0 then
            /* Already deleted, or never on the server: nothing changed, and answering
               applied would be a claim the next pull contradicts. */
            v_result := 'duplicate';
        else
            v_result := 'applied';
        end if;

    else
        raise exception 'unknown op kind %', p_kind using errcode = '22023';
    end if;

    update public.op_ids set result = v_result where user_id = v_uid and op_id = p_op;
    return v_result;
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
        update public.nutrition_targets
            set kcal = null, protein = null, carb = null, fat = null, rev = rev + 1
            where user_id = v_uid and effective_date = v_day;
        get diagnostics v_hit = row_count;
        if v_hit = 0 then
            -- No goal was ever in effect from that day: there is nothing to clear.
            v_result := 'duplicate';
        else
            v_result := 'applied';
        end if;

    else
        raise exception 'unknown op kind %', p_kind using errcode = '22023';
    end if;

    update public.op_ids set result = v_result where user_id = v_uid and op_id = p_op;
    return v_result;
end $$;

grant execute on function public.apply_target_op(uuid, text, jsonb) to authenticated;
