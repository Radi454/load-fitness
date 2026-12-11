# Sync: real Supabase Auth, and what keeps two accounts apart

Written 11 December 2026 on `feat/sync-auth-isolation`, rebased onto `f8605f2`
(`lane-l/outbox-read-order`, one commit on `c7170ea`: the restore work on the
ordered drain, plus one order for the queue that the read and the drain share).

Two questions this document answers with evidence rather than intention:

1. What signs a device in, what the session is, and what a person sees when it
   ends.
2. What stops one account reading or writing another account's rows, per table,
   measured against the real servers.

The proof runs: `npm run test:stack` (see [Running the stack](#running-the-stack)).
It made 124 HTTP round trips and 60 checks against PostgreSQL 17.12, the Supabase
Auth server 2.199.0 and PostgREST 16.8, all on this machine, with two synthetic
accounts created by that Auth server.

---

## 1. Auth

### What the device keeps

| Key | Contents | Secret? |
|---|---|---|
| `load.sync.endpoint` | `{ url, anonKey, env }`: where the project is | No. The publishable key is public by design. |
| `load.sync.session` | `{ accessToken, refreshToken, expiresAt, userId, email }` | Yes, it is the device's identity. |

Both are in `localStorage`, which is where the sync client already reads its
settings from, and both are written by `source/src/lib/sync/auth.ts`.

The password is never stored, never put in the session, and dropped from the
sign-in card's state as soon as the request returns, whether it worked or not. No
service key exists anywhere in the client: a test walks `source/src` and fails if
one appears (`tests/sync-auth.test.ts`).

### Signing in

`POST {url}/auth/v1/token?grant_type=password`, with `apikey: <publishable key>`
and `{ email, password }`. The answer is a session:

```json
{ "access_token": "eyJ...", "token_type": "bearer", "expires_in": 3600,
  "expires_at": 1796951155, "refresh_token": "rx4gl3...",
  "user": { "id": "...", "email": "...", "role": "authenticated" } }
```

`expires_at` is in **seconds**; the app stores milliseconds. The access token's
claims, read off a token the real server issued: `sub` (the account id), `role:
authenticated` (which is the role every policy grants to), `aud`, `session_id`,
and `exp - iat = 3600`.

### Surviving a reload

A reload is a new read of the same two keys. `StoreProvider` reads the endpoint
and the session at boot; if both are there it builds the `SyncClient` from them
and the first sync pass runs without a password. The account id in the session is
also the name of the device's IndexedDB database, so two accounts on one browser
never share an outbox or a pull cursor.

Signing in and reloading take the same path: `signIn` writes the session and the
component re-renders, which starts the client exactly as a reload would. There is
no second way to become signed in.

### Renewing

`createTokenSource` hands the client a token that is valid **at the moment of the
request**: with more than 60 seconds left it returns the stored one, inside that
window it renews first (`grant_type=refresh_token`). Renewals are single-flight,
because a refresh token is spent when it is used and two parallel renewals would
fail the second one.

If a request still comes back `401` (the server refused the token, a clock skew, a
session revoked a second ago), the transport renews once and retries once. A
second `401` is reported as the server's verdict.

### When it expires

Three outcomes, and they are not the same thing:

| What happened | Session | Queue | What the app says |
|---|---|---|---|
| The Auth server refused the renewal (`400`/`401`/`403`: spent, revoked, signed out elsewhere) | cleared | kept | `auth: expired`, and the card says "Your session ended. Sign in again to keep syncing; everything is still saved on this device." |
| The server could not be reached | kept | kept | `auth: ok`, sync state `offline`; the next attempt renews |
| Nobody ever signed in on this device | none | n/a | `auth: signed-out`, the card shows the sign-in fields |

Being offline for an hour does not sign anybody out, and an expired session
deletes nothing: the outbox and the local snapshot stay, and signing in again puts
the queue back to work.

Signing out is `POST /auth/v1/logout` with the session token (best effort: a
failure there does not keep the device signed in) and then the local session is
removed and the client stops.

### The screen

`source/src/screens/SyncAccount.tsx`, mounted in Settings. Three states: set the
project, sign in, signed in (who, what sync is doing, sign out). It is the only
place a device becomes able to sync.

---

### When the server refuses a change

A 401 that survives the one renewal, a 403 from a policy, or a 400 from the write
function is the server's verdict, not a network problem. The drain marks that
operation failed and stops, and `readOutbox('pending')` stops returning it, so no
later pass will send it: the device would otherwise show an empty queue and look
finished while a change sat nowhere. The card says what happened instead. It names
the refused changes as refused, gives the count next to the pending one, and offers
`Send the refused changes again`, which puts every failed operation back in the
queue under its own op id and runs a pass. Nothing is lost when this happens: the
rows stay on the device and only the operations move.

This is the path a first setup walks into. A publishable key that does not belong
to the project, or a project whose Auth server and PostgREST do not share a JWT
secret, both answer 401 to every write.

## 2. Isolation

### What enforces it, table by table

Every synced table has row level security on and one policy, `for all to
authenticated`, `using (user_id = auth.uid()) with check (user_id = auth.uid())`.
That single rule is the whole boundary: a read only sees rows whose `user_id` is
the caller, and a write can only create or leave a row whose `user_id` is the
caller. `authenticated` is the role the Auth server puts in every access token.

| Table | Rule that enforces it | Write path |
|---|---|---|
| `accounts` | `accounts_owner` | none yet (no function); direct writes still policy-checked |
| `workout_sessions` | `workout_sessions_owner` | `apply_session_op` (invoker, so the policy applies) |
| `workout_entries` | `workout_entries_owner` | carried inside `apply_session_op` |
| `workout_sets` | `workout_sets_owner` | carried inside `apply_session_op` |
| `nutrition_entries` | `nutrition_entries_owner` | `apply_food_op` |
| `nutrition_targets` | `nutrition_targets_owner` | `apply_target_op` |
| `saved_meals` | `saved_meals_owner` | none yet |
| `saved_meal_items` | `saved_meal_items_owner` | none yet |
| `op_ids` | `op_ids_owner` | written inside each function, same transaction |

Two things make those policies hold rather than decorate:

- The write functions are `security invoker`, so a function cannot write a row the
  caller's policy would refuse. There is no `security definer` function in the
  schema, and no service key anywhere.
- `anon` has no table grants, and since
  `supabase/migrations/20261211023000_auth_hardening.sql` no `EXECUTE` on the
  functions either. Before that migration Postgres's default `PUBLIC` grant let an
  unauthenticated caller reach the function body (it answered `unauthenticated`)
  and read a transaction id from `pull_watermark()`.

### What was measured

Against the real servers, as account A and account B, through the real gateway:

- **Per table, all nine:** B reads 0 of A's rows; B's `DELETE` of A's rows leaves
  A's rows exactly as they were; B's `INSERT` claiming A's `user_id` is refused
  `403` by the policy; `anon` reads and writes nothing (`401`, permission denied).
- **The pull the client runs:** B's `sync_xid` page over `workout_sessions`,
  `workout_entries`, `workout_sets`, `nutrition_entries`, `nutrition_targets`
  returns 0 rows. A's own pull returns A's row.
- **Through the write functions:** B's update of A's food entry answers
  `conflict_rev` and changes nothing; B's insert reusing A's row id answers
  `conflict_rev` and writes nothing; B's delete of A's session answers `duplicate`
  and A's session stays un-tombstoned; B replaying A's op id lands as B's own
  operation (op ids are per account) and leaves A's row alone.
- **The legitimate paths are unchanged:** A retrying its own insert still gets
  `duplicate`, and a delete of an entry that is already gone answers `duplicate`
  rather than claiming to have done something.
- **The same account on its own rows:** A edits its food entry (`rev 1 → 2`) and
  deletes it (`rev 3`, tombstone); A deletes its own session and B still sees
  nothing; A edits its goal and `target_for_day` returns 2300 kcal at `rev 2`,
  while B's goal for the same day is its own row.
- **Tokens:** a refresh rotates the refresh token; an immediate replay is answered
  with the active session (the server tolerates a client that lost the answer);
  a token two generations back is refused `400 refresh_token_already_used`; an
  expired access token is refused `401 JWT expired` by PostgREST.
- **The shipped client:** `signIn` through the real Auth server; a fresh
  `SyncClient` built from storage only pushes a finished session under A; B's
  client pulls 0 rows; a session signed out on the server and then used reports
  `auth: expired`, keeps 1 pending operation, and clears the dead session.

`tests/db/07_ops_isolation.test.mjs` repeats the function-level half of that at
the SQL layer, so both CI database gates (`npm run db:test` on PGlite and
`npm run db:test:pg` on a real Postgres) keep checking it.

### Two answers that were fixed on this branch

Both were found by this run, in `apply_food_op`, and fixed by
`supabase/migrations/20261211025000_food_op_answers.sql`:

1. **An insert confirmed whether an id existed.** An insert colliding with another
   account's row id answered `duplicate`, because `on conflict (id) do nothing`
   fires on the unique index whatever the policy says about the row underneath. The
   collision is now looked up under the caller's own rows, which the policy already
   scopes: the caller's own row still answers `duplicate`, so a retry stays
   idempotent and the outbox settles it exactly as before, and a collision with a
   row the caller cannot see answers `conflict_rev` and writes nothing.

   That is narrower, and it is not closed. A caller who holds no row with that id
   still learns one bit from the pair `applied` / `conflict_rev`: whether any
   account holds that id. On an insert the code is unambiguous, because there is no
   `baseRev` for `conflict_rev` to be about. What makes it acceptable is the size of
   the space, not the answer. A session's server id is
   `derivedId('session', appId)` (`src/lib/sync/migrate.ts`), the app names the
   session `s-<milliseconds in base36>-<4 base36 characters>` (`src/lib/logic.ts`),
   and the derivation is in this public tree, so an attacker computes the uuid for
   any candidate themselves and only has to guess the id: the millisecond, about 26
   bits over a day, and 36^4, about 21 bits, together roughly 47 bits. An oracle
   that answers one bit per request is not a way to cover 47 bits online. The same
   reasoning is why the session insert keeps its old answer (edge 3 below).
2. **A delete answered `applied` without checking the row count.** It now mirrors
   `apply_session_op`: nothing changed means `duplicate`.

### The seam with the restore path

The floor has a restore that writes the whole snapshot through the same save queue
every other write uses, and a sync pull is a write to that snapshot too. The pull
path is `queue.change` and the restore path is `queue.commit`, so the two tests
`a pull that lands while a restore is writing composes on the restore and is not
lost` and `a restore that lands after a pull keeps the pulled rows and does not
write them back over` (`tests/save-queue.test.ts`) pin the order they run in: a
pull that arrives mid-restore composes on the restored state rather than on what
the device held before, and no write lands the pre-restore snapshot afterwards.

### Edges that remain

1. **The session is in `localStorage`,** so any script running on the page can
   read it. That is the same trade the Supabase client makes by default; the
   alternative (an httpOnly cookie) needs a server that sets it, which a static
   Pages build does not have.
2. **The same-millisecond read order.** On `f43586b` the test `a deleted session
   goes up as a delete, and the other device pulls the tombstone away`
   (`tests/sync-app.test.ts`) failed once in four runs, with the outbox ordered
   `['delete', 'insert']`. The kind rank on `80b36af` fixed the drain but not the
   read the test asserts on: `readOutbox` sorted by `created_at` alone, so two
   operations written in the same millisecond came back in IndexedDB key order.
   Measured on the bare `c7170ea`, with none of this branch's commits: 1 failing
   run in 8. The base now defines the order once, as `orderOps` in
   `src/lib/sync/local.ts`, and both the read and the drain use it. This branch
   adds one case the base's own regression does not cover: two operations that
   both carry a counter, where the counter decides before the kind is consulted.
3. **The same shape is still in `apply_session_op`'s insert branch,** and it stays
   there on purpose. A session id is generated on the device from the app's own id,
   so another account producing the same one is not a path, it is a coincidence that
   would have to be manufactured. Answering `conflict_rev` there would put a new
   stop state on a path the drain treats as final, which trades a real queue stall
   for a leak that cannot be reached. The asymmetry with the food operation is the
   decision, not an oversight: a nutrition entry id can be chosen by hand, a session
   id cannot.
4. **Not covered by any run here:** TLS and CORS against a real project, a hosted
   project's version of these three servers, and Studio, Realtime and the Supabase
   CLI's own config.

---

## Running the stack

Docker is not available here, so `supabase start` cannot run. `supabase/config.toml`
is unchanged and still describes the local stack; what this branch adds is a way
to run the same three components without Docker:

```bash
cd source
npm run test:stack -- --download     # fetch Postgres, the Auth server and PostgREST into .tmp/stack, then run
npm run test:stack                    # once they are there
```

Binaries can be pointed at instead of downloaded:

| Variable | What it points at |
|---|---|
| `LOAD_STACK_PG_BIN` | a directory holding `initdb` and `postgres` (the `@embedded-postgres/linux-x64` package) |
| `LOAD_STACK_AUTH_BIN` | the `supabase/auth` release binary |
| `LOAD_STACK_AUTH_MIGRATIONS` | that release's `migrations/` directory |
| `LOAD_STACK_POSTGREST_BIN` | the `postgrest` release binary |

Exit codes: `0` everything passed, `1` a check failed, `2` the stack is not
available (with a note on what a stub can and cannot prove).

The script starts a throwaway Postgres, lets the real Auth server create the
`auth` schema and its tables, applies `supabase/local/platform-auth-functions.sql`
(the platform's `auth.uid()`, `auth.jwt()`, `auth.role()`, which a hosted project
provides and this repository does not) and then every file in
`supabase/migrations` in filename order, starts PostgREST, and puts a small proxy
in front of both that maps `/auth/v1` and `/rest/v1` the way Kong does, including
the publishable key check Kong does on every request: PostgREST itself never looks
at `apikey`, so a proxy that skipped it would answer a request a real project
refuses. That proxy is the only piece that is not the vendor's own.

### Which events run it

The new CI job (`auth-isolation` in `.github/workflows/ci.yml`) runs on the
workflow's own triggers: pushes to `main`, pull requests, and manual dispatch. A
push to any other branch starts no workflow, so a preview branch cut is not gated
by it.

### What this does not prove

- **Not `supabase start`.** The same three components run, orchestrated by a
  script instead of the CLI. Studio, Realtime and the CLI's own config are not
  exercised.
- **Not a hosted project.** No project exists yet for LOAD. Version drift between
  these pinned releases (Auth 2.199.0, PostgREST 16.8, PostgreSQL 17.12) and a
  hosted project is not covered by this run.
- **A browser, but only against the local stack.** The card was driven in headless
  Chrome through the whole path: signed out, server set, signed in, reloaded with
  the session restored, session ended by the server, signed in again. What that
  does not cover is a browser against a hosted project over TLS.
- **Not the network.** Every server is on `127.0.0.1`, so TLS, proxies and CORS
  between a browser and a project are untested. The app's fetch calls send
  `apikey` and `Authorization` headers and nothing else, which is what a project
  expects.

### The one step that needs a person

A hosted project has to exist, and the device has to be told about it: the project
URL and its publishable (anon) key go into Settings → Sync. That is two public
values. No key of the user's, and no personal account, is involved.
