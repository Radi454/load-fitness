-- A row cannot be deleted straight out of a table: a delete is a tombstone or it is
-- not a delete (13 December 2026, from the independent review of PR #6).
--
-- Every synced table carried one policy, `for all`, which includes DELETE. The app
-- never issues one: every change goes through the operation functions, and a delete
-- there writes `deleted_at` and one revision. But the grant was there, and a DELETE
-- that reaches the table directly removes the row from the server instead of leaving
-- a tombstone. The device that sent it drops the row from its own copy, and every
-- other device keeps the meal or the session for ever: the pull has nothing to hand
-- it, so there is no tombstone to learn from and no row to correct. The row is also
-- gone from the server, so the next restore or re-log recreates it with a fresh
-- revision, and the two devices disagree about a record neither of them can see the
-- other's side of.
--
-- So the policy that allows a delete is removed and the three that are needed stay,
-- written out per command, and the DELETE privilege goes with it. Rows are still
-- readable and writable exactly as before, and the operation functions are
-- unaffected: they run as the signed-in account and only ever insert or update. A
-- direct DELETE is now refused with a permission error rather than quietly matching
-- nothing, so anything that still tries one says so out loud instead of believing a
-- 204 that changed no row.
--
-- Nothing in the data moves. A row that was already hard-deleted by an older client
-- is not recoverable here; the fix is that no new one can happen.

revoke delete on
    public.accounts, public.workout_sessions, public.workout_entries, public.workout_sets,
    public.nutrition_entries, public.nutrition_targets, public.saved_meals,
    public.saved_meal_items
    from authenticated;

/* op_ids keeps its delete privilege and its policy on purpose. It is not a synced
   row: it never travels in a pull and no device holds a copy of it, so there is no
   tombstone to lose and nothing on another device to correct. What a deleted op id
   costs is that a replay of that operation applies again instead of answering
   duplicate, which is the idempotency of the account's own queue and not another
   device's data. The hosted acceptance run resets an account between specs by
   clearing this ledger, and that is the only way it can be cleared without a
   database connection. */

drop policy accounts_owner on public.accounts;
drop policy workout_sessions_owner on public.workout_sessions;
drop policy workout_entries_owner on public.workout_entries;
drop policy workout_sets_owner on public.workout_sets;
drop policy nutrition_entries_owner on public.nutrition_entries;
drop policy nutrition_targets_owner on public.nutrition_targets;
drop policy saved_meals_owner on public.saved_meals;
drop policy saved_meal_items_owner on public.saved_meal_items;

create policy accounts_select on public.accounts for select to authenticated
    using (user_id = auth.uid());
create policy accounts_insert on public.accounts for insert to authenticated
    with check (user_id = auth.uid());
create policy accounts_update on public.accounts for update to authenticated
    using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy workout_sessions_select on public.workout_sessions for select to authenticated
    using (user_id = auth.uid());
create policy workout_sessions_insert on public.workout_sessions for insert to authenticated
    with check (user_id = auth.uid());
create policy workout_sessions_update on public.workout_sessions for update to authenticated
    using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy workout_entries_select on public.workout_entries for select to authenticated
    using (user_id = auth.uid());
create policy workout_entries_insert on public.workout_entries for insert to authenticated
    with check (user_id = auth.uid());
create policy workout_entries_update on public.workout_entries for update to authenticated
    using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy workout_sets_select on public.workout_sets for select to authenticated
    using (user_id = auth.uid());
create policy workout_sets_insert on public.workout_sets for insert to authenticated
    with check (user_id = auth.uid());
create policy workout_sets_update on public.workout_sets for update to authenticated
    using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy nutrition_entries_select on public.nutrition_entries for select to authenticated
    using (user_id = auth.uid());
create policy nutrition_entries_insert on public.nutrition_entries for insert to authenticated
    with check (user_id = auth.uid());
create policy nutrition_entries_update on public.nutrition_entries for update to authenticated
    using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy nutrition_targets_select on public.nutrition_targets for select to authenticated
    using (user_id = auth.uid());
create policy nutrition_targets_insert on public.nutrition_targets for insert to authenticated
    with check (user_id = auth.uid());
create policy nutrition_targets_update on public.nutrition_targets for update to authenticated
    using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy saved_meals_select on public.saved_meals for select to authenticated
    using (user_id = auth.uid());
create policy saved_meals_insert on public.saved_meals for insert to authenticated
    with check (user_id = auth.uid());
create policy saved_meals_update on public.saved_meals for update to authenticated
    using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy saved_meal_items_select on public.saved_meal_items for select to authenticated
    using (user_id = auth.uid());
create policy saved_meal_items_insert on public.saved_meal_items for insert to authenticated
    with check (user_id = auth.uid());
create policy saved_meal_items_update on public.saved_meal_items for update to authenticated
    using (user_id = auth.uid()) with check (user_id = auth.uid());
