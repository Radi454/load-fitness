-- The operation records the revision it saved, so an undo of a delete carries the
-- revision the server has (13 December 2026, from the independent review of PR #6).
--
-- A delete is not revision-checked: it tombstones whatever is there. So the device
-- cannot know the revision its delete produced. The outbox records `baseRev + 1` for
-- every change that lands, and that is right for an insert and an update, where the
-- server writes exactly that. For a delete it is a guess: a meal whose revision the
-- device never learned is deleted from base 0 and tombstoned at, say, revision 6.
-- The device then believes the row is at 1, and the undo it sends says so.
--
-- The undo is an insert, and an insert revives a tombstone only when it is at least
-- as new as the tombstone, which is what stops a stale insert bringing back a meal
-- the person deleted. So the undo is refused as `duplicate`, the outbox settles it
-- as done, and the meal stays deleted on every device: the undo appears not to work.
--
-- The server is the only side that knows that revision, so it now records it with
-- the answer it already records, and hands it back for the op id the device still
-- holds:
--
--     select public.op_revision('<the op id of the delete>')  ->  6
--
-- and the undo sends that as its baseRev. `result_rev` is the revision the op left
-- the row at, not the row's current revision: after a delete it stays the
-- tombstone's, which is what an undo needs even if nothing else has touched the row.
--
-- It is null when the op was refused, when the row is not this account's, and on a
-- row recorded before this migration. A device that gets null falls back to what it
-- did before (its own record of the revision, then the pull), so an upgrade in the
-- middle of a queue changes no answer.

alter table public.op_ids add column result_rev integer;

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
    v_rev integer;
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

    /* The revision this operation left the row at, as the server saved it. For a
       delete that is the tombstone's revision, which is the one an undo has to carry
       back: the device cannot know it, because the delete does not send a revision
       and the row may have moved on another device. */
    select rev into v_rev from public.nutrition_entries where id = v_id and user_id = v_uid;

    update public.op_ids set result = v_result, result_rev = v_rev
     where user_id = v_uid and op_id = p_op;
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
    v_rev integer;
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

    select rev into v_rev from public.nutrition_targets where user_id = v_uid and effective_date = v_day;

    update public.op_ids set result = v_result, result_rev = v_rev
     where user_id = v_uid and op_id = p_op;
    return v_result;
end $$;

grant execute on function public.apply_target_op(uuid, text, jsonb) to authenticated;

/* The revision the server saved for one operation, for the account that made it.
   Row level security on op_ids is what scopes it: another account's op id is simply
   not there, which reads as null. */
create function public.op_revision(p_op uuid)
returns integer
language sql
stable
security invoker
as $$
    select result_rev from public.op_ids
     where user_id = auth.uid() and op_id = p_op
$$;

revoke execute on function public.op_revision(uuid) from public, anon;
grant execute on function public.op_revision(uuid) to authenticated;
