-- Test-only shim. Real Supabase already provides all of this; it exists so the
-- migrations and the RLS policies can run against a plain Postgres (PGlite) with
-- no Docker. Never applied to a hosted project.

create schema if not exists auth;

create table if not exists auth.users (
    id uuid primary key,
    email text unique
);

create or replace function auth.uid() returns uuid
language sql stable as $$
    select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;

do $$
begin
    if not exists (select 1 from pg_roles where rolname = 'anon') then
        create role anon nologin;
    end if;
    if not exists (select 1 from pg_roles where rolname = 'authenticated') then
        create role authenticated nologin;
    end if;
end $$;

-- Supabase grants these to the API roles on a hosted project.
grant usage on schema auth to anon, authenticated;
