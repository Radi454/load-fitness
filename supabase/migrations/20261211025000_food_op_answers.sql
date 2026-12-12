-- Two answers from the food operation that were not facts (11 December 2026,
-- from the isolation run in scripts/auth-stack-test.mjs).
--
-- 1. An insert that collided with another account's row id answered `duplicate`,
--    because `on conflict (id) do nothing` fires on the unique index whatever the
--    policy says about the row underneath. Nothing was written and nothing about
--    the row was revealed, but the answer confirmed that the id exists: an
--    existence oracle for a uuid the caller guessed.
--
--    The collision is now looked up under the caller's own rows, which row level
--    security already scopes. The caller's own row still answers `duplicate`, so a
--    legitimate retry stays idempotent and the outbox settles it exactly as it did
--    before. A collision with a row this account cannot see answers `conflict_rev`
--    and writes nothing: the same answer an edit to somebody else's row gets.
--
-- 2. The delete branch answered `applied` without looking at how many rows it
--    changed, so a delete of a row that was already gone claimed to have done
--    something. It now mirrors apply_session_op: nothing changed means `duplicate`,
--    and the two functions agree instead of one being careful and the other not.
--
-- The op id is still recorded in the same transaction as the attempt, as it is for
-- every other path here, so a retry under the same op id answers `duplicate` and
-- changes nothing.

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
        /* The id is taken. Whose row took it decides the answer: this account's own
           row means the insert already landed (a retry), anybody else's means this
           id is not this account's to know about. */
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
               `applied` would be a claim the next pull contradicts. */
            return 'duplicate';
        end if;
        return 'applied';
    end if;

    raise exception 'unknown op kind %', p_kind using errcode = '22023';
end $$;

/* A replaced function keeps its privileges, but say it here too: the hardening
   migration is what took EXECUTE away from anon, and this function must stay
   reachable by a signed-in account and by nobody else. */
revoke execute on function public.apply_food_op(uuid, text, jsonb) from public, anon;
grant execute on function public.apply_food_op(uuid, text, jsonb) to authenticated;
