-- One apply_food_op, carrying every answer the two branches learned (11 December
-- 2026). Two migrations arrived from two lanes on the same night and the later one
-- wins by timestamp, so whichever ran second would have silently dropped the other
-- lane's behaviour: 20261211003000 taught the insert to revive a deleted meal, and
-- 20261211025000 taught it to stop answering an existence oracle and to stop
-- claiming a delete that changed nothing. This migration is the one function that
-- carries both, and it is later than either, so neither earlier definition is in
-- force.
--
-- The answers it gives an insert, in the order it decides them:
--   * the op id is already recorded: duplicate, before any row is touched, so a
--     retry after a lost answer costs nothing and changes nothing;
--   * the id is free: applied;
--   * the id belongs to this account and the row is a tombstone: revived in place,
--     one row, rev + 1, deleted_at null. A meal the person deleted on one device and
--     logged again on another comes back as the same record, not a second copy;
--   * the id belongs to this account and the row is live: duplicate, the same meal
--     uploaded twice is one meal;
--   * the id belongs to another account: conflict_rev, nothing written. It is the
--     same answer an edit to an invisible row gets, so it tells the client to re-read
--     without telling it that the id exists.
--
-- The lookup after the collision is scoped to the caller's own rows, which row level
-- security already enforces, so the foreign case needs no elevated read and no
-- helper with a wider surface than the function itself.
--
-- apply_target_op is unchanged by this migration: 20261211003000 gave it its delete
-- branch (clearing a goal is a delete for that day) and no later definition replaced
-- it.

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
            where id = v_id and user_id = v_uid and deleted_at is not null;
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
