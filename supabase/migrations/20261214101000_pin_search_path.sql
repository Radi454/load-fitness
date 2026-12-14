-- Every function in `public` runs with a search path it names itself.
--
-- The database lint warns about a function whose search path is whatever the caller
-- happens to have: a role that can create objects in a schema earlier on the path can
-- shadow a name the function body uses, and the function then runs that instead. These
-- functions are the write path for synced data and the watermark every pull reads, so
-- the path they resolve names against is part of what they mean.
--
-- Empty is the strictest and the honest one: every table, function and type these
-- bodies name is already schema-qualified (`public.op_ids`, `auth.uid()`), and the
-- rest are in `pg_catalog`, which is always searched. `set search_path = ''` is stated
-- per function, so a caller cannot change it with `set` before calling.
--
-- Nothing about the answers changes; the database gate proves the same operations and
-- the same rows as before.

alter function public.stamp_sync() set search_path = '';
alter function public.pull_watermark() set search_path = '';
alter function public.target_for_day(date) set search_path = '';
alter function public.op_revision(uuid) set search_path = '';
alter function public.apply_session_op(uuid, text, jsonb) set search_path = '';
alter function public.apply_food_op(uuid, text, jsonb) set search_path = '';
alter function public.apply_target_op(uuid, text, jsonb) set search_path = '';
