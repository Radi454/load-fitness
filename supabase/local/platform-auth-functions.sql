-- Test-only shim for the functions a hosted Supabase project provides, and a
-- plain Postgres does not. It exists for the real-stack harness
-- (scripts/auth-stack-test.mjs), which runs the actual Supabase Auth server and
-- the actual PostgREST against a plain Postgres.
--
-- What is shimmed here, and what is not:
--
--   shimmed   auth.uid(), auth.jwt(), auth.role() and the schema grants. On a
--             hosted project these come from the platform's own bootstrap, not
--             from this repository. The definitions below are the platform's.
--   not shimmed  auth.users, auth.sessions, auth.refresh_tokens and the sign-in
--             endpoints: the real GoTrue server creates and owns them, and it is
--             the server that issues the tokens these functions read.
--
-- Never applied to a hosted project, and never applied by the PGlite or
-- two-connection gates: they use local/auth-stub.sql, which fakes the user table
-- too because they have no Auth server.

create or replace function auth.uid() returns uuid
language sql stable as $$
    select coalesce(
        nullif(current_setting('request.jwt.claim.sub', true), ''),
        (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
    )::uuid
$$;

create or replace function auth.jwt() returns jsonb
language sql stable as $$
    select coalesce(
        nullif(current_setting('request.jwt.claim', true), ''),
        nullif(current_setting('request.jwt.claims', true), '')
    )::jsonb
$$;

create or replace function auth.role() returns text
language sql stable as $$
    select coalesce(
        nullif(current_setting('request.jwt.claim.role', true), ''),
        (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role')
    )::text
$$;

grant usage on schema auth to anon, authenticated, service_role;
grant execute on function auth.uid(), auth.jwt(), auth.role() to anon, authenticated, service_role;
