-- Hardening from the real-stack isolation run (11 December 2026).
--
-- Postgres grants EXECUTE on every new function to PUBLIC, so the write functions
-- in the migrations above were callable by the anon role as well as by a signed-in
-- account. They check auth.uid() themselves and raise `unauthenticated` when there
-- is none, so this was not a hole; what this migration removes is an unauthenticated
-- caller's ability to reach the function body at all, and to read the transaction id
-- that pull_watermark() hands back.
--
-- Row level security is untouched: the policies in 20261210203000_sync_core.sql are
-- still what separates one account from another, and the real-stack harness
-- (scripts/auth-stack-test.mjs) proves that over HTTP with two accounts.
--
-- Measured before this migration, as anon, against a real PostgREST:
--   POST /rest/v1/rpc/apply_food_op -> 500 "unauthenticated" (the body ran)
--   POST /rest/v1/rpc/pull_watermark -> 200 <a transaction id>
-- After it, both are refused before the function runs.

revoke execute on function public.apply_food_op(uuid, text, jsonb) from public, anon;
revoke execute on function public.apply_target_op(uuid, text, jsonb) from public, anon;
revoke execute on function public.apply_session_op(uuid, text, jsonb) from public, anon;
revoke execute on function public.target_for_day(date) from public, anon;
revoke execute on function public.pull_watermark() from public, anon;
revoke execute on function public.stamp_sync() from public, anon;

grant execute on function public.apply_food_op(uuid, text, jsonb) to authenticated;
grant execute on function public.apply_target_op(uuid, text, jsonb) to authenticated;
grant execute on function public.apply_session_op(uuid, text, jsonb) to authenticated;
grant execute on function public.target_for_day(date) to authenticated;
grant execute on function public.pull_watermark() to authenticated;
