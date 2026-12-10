-- Synthetic test accounts. No real user data belongs in this file.
-- Ids are fixed so the specs can name them. Sign-in for these accounts is set up
-- by the harness (scripts/db-test.mjs locally, the Auth admin API in CI), never
-- by a password in the repository.
insert into auth.users (id, email) values
    ('11111111-1111-1111-1111-111111111111', 'load-test-a@example.test'),
    ('22222222-2222-2222-2222-222222222222', 'load-test-b@example.test')
on conflict (id) do nothing;
