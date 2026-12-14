# LOAD sync: storage contract (frozen 10 December 2026)

This is the shared contract the three lanes build against. Ibrahim settled the
four open questions on 10 December 2026, so this file is no longer a draft: the
first delivery builds to it, and changing it takes a new decision from him. The
file keeps its `-draft` name because the branches and the lanes already point at
it.

Scope of the first delivery: one account, sign-in once online, log food and one
workout with the network down, close and reopen offline, reconnect, and see both
records exactly once on a second device. The open session and the timers stay
local: a set logged during a session goes up with the session, once the session is
finished (decided 10 Dec 2026). The first acceptance test therefore saves a set
offline and completes the session before it expects the result to arrive. Live
session hand-off between two devices is out of scope.

## 1. Identity

- Every record carries a client-generated UUID. The server never invents an id
  for a user record, so an offline device can reference a row that does not exist
  on the server yet.
- Every operation carries an `op_id` (UUID), unique per account. `op_ids` has a
  primary key on `(user_id, op_id)`, and the row is inserted in the same
  transaction as the change it causes. The answer the operation gave is written to
  that row before the transaction commits, and a retry is told it again: a refusal
  (`conflict_rev`, `conflict_deleted`) is replayed word for word, so a lost answer
  cannot turn a refusal into a success the client settles, and an operation that
  landed answers `duplicate`, which is the true statement about the second call.
  The revision the operation left its row at is written there too, and
  `op_revision(op_id)` hands it back: the one fact a device cannot compute, and what
  the undo of a delete needs (a delete is not revision-checked, so its tombstone's
  revision is the server's to tell).

Both halves of that sentence are tested with two connections open, in
`source/tests/db-pg/02_op_atomicity.test.mjs`: a rollback takes the op id with
the change, so a retry applies instead of being swallowed as `duplicate`, and two
tabs sending one operation apply it once.

## 2. What is an event and what is a record

| Data | Model | Edit | Delete |
| --- | --- | --- | --- |
| Logged set | event, never edited | not allowed; undo writes a tombstone and the set is re-logged | tombstone (`deleted_at`) |
| Workout session (closed) | record | name/notes only, `rev` checked | tombstone |
| Open session and timers | local only; its sets sync with the session once it is finished | local | local |
| Food entry | record | quantity, unit, meal slot: `rev` checked | tombstone |
| Saved meal | record | name and items, `rev` checked | tombstone |
| Calorie goal | record per account per effective day (§3) | `rev` checked | n/a; changing it is an edit to the day's goal |

A set is an event because the user asked for set undo, not set editing: undoing a
set means it did not happen, and the history should say so.

## 3. Conflict rules

- **Record edit**: the client sends `baseRev`. The server applies it only when
  `baseRev` equals the stored `rev`, then increments. Otherwise it returns
  `conflict_rev`; the client refetches the row and re-applies on the new revision.
  Two devices editing the same quantity is the only real case here, and it is
  last-writer-wins on a revision the user can see. For a calorie goal,
  `conflict_rev` also covers a day that already has a goal: there is no revision to
  re-apply, so the client answers it the same way, by refetching and editing that
  day's goal instead of adding a second one.
- **Edit against a delete**: the delete wins. The server returns
  `conflict_deleted` and the entry stays deleted. The client keeps the user's
  edited value in the local outbox result so the UI can offer "log it again",
  instead of silently resurrecting a row the other device removed.
- **A delete is a tombstone, and only the operation path writes one**: the tables
  grant no DELETE policy, so a row cannot be removed straight out of a table. A row
  that vanished instead of being tombstoned is invisible to every other device,
  which is the one failure the pull cannot repair.
- **Log it again** is the user's explicit choice, never an automatic repair: it
  creates a new record with a new id, shows the deleted entry's values so they can
  be reviewed before it is logged, and never touches the tombstone (decided 10 Dec
  2026).
- **Deleting a finished session** is an operation like the upload, not a local
  removal. It carries the session's row id and the server stamps `deleted_at`,
  leaving the entries and sets where they are; the row is never removed. A device
  that pulls the tombstone drops its own copy, so a workout deleted on one device
  disappears on the other, and the tombstone never travels back as a session. A
  replay, or a delete for a session the server does not have, answers `duplicate`
  and changes nothing; another account's delete answers `duplicate` too. Logging
  the workout again is a new session with a new id, and the tombstone stays
  (decision 2, the same policy one level down: a record that was deleted is not
  revived). Changed: `supabase/migrations/20261210220000_session_delete.sql`,
  `deleteUnit` and `SyncClient.deleteSession` in `source/src/lib/sync/app.ts`,
  `mergePulled`'s removal, `tests/db/06_session_delete.test.mjs` for the server
  rules, `tests/sync-app.test.ts` for the operation and the merge, and the second
  check in `tests/sync-two-device.spec.ts` for the two devices.
- **Calorie goal**: one goal per account per effective day, keyed to the local log
  day, and a day keeps the goal that was in effect then. A second goal for a day
  the account already has answers `conflict_rev`, so the client edits that day's
  goal instead of adding a second one. An edit from two devices on the same day is
  decided by the row: the second update finds a revision it did not base on and is
  told `conflict_rev` (decided 10 Dec 2026).
- **Two edits in one tab**: serialised by the tab that owns the outbox lock; the
  second edit is computed on the first edit's revision.
- **Restore from a backup file**: the file keeps its ids. Restore into a synced
  account shows a preview with the counts and the conflicts before anything is
  written, keeps the records that are already there by default, and adds only the
  new ones under their file ids. It never overwrites a synced row and never
  duplicates one; the server's insert is `on conflict (id) do nothing`, so even a
  file that reaches it twice cannot duplicate a row, and it answers `duplicate`
  rather than claiming a write it did not make (decided 10 Dec 2026).

## 4. Pull cursor

Each synced row stores `sync_xid`, stamped by a trigger from
`pg_current_xact_id()`, the transaction that last wrote it. A pull reads

```sql
select ... from <table> where sync_xid >= :cursor and sync_xid < public.pull_watermark()
```

and the next cursor is `pull_watermark()`, which is
`pg_snapshot_xmin(pg_current_snapshot())`, the oldest transaction still in flight.

Why this cannot skip a row: a transaction that takes a number early and commits
late is still in flight when a pull happens, so its `sync_xid` is at or above the
watermark and the pull excludes it. Its number stays above the cursor, so the
next pull includes it. `updated_at` cannot give that guarantee: two writes can
commit out of timestamp order and the later timestamp wins the cursor while the
earlier row is still uncommitted.

Consequences:

- A row may be returned more than once. Every pull result is applied as an upsert
  keyed by id, so repeats are harmless.
- Deletes travel as tombstones, so a device that was offline for a month still
  learns about them and cannot resurrect the row.
- The cursor is per account and per environment, stored next to the local
  database, and never shared between accounts.

The no-skip property needs two real connections to test: one transaction takes a
number, a second commits and pulls, then the first commits and a second pull must
still return it. `source/tests/db-pg/01_pull_cursor.test.mjs` runs that
interleaving through `npm run db:test:pg` against a plain Postgres (§7), and it
also runs the failure the design rules out: with a watermark of the newest
assigned number instead of the oldest transaction in flight, the same pull hands
out the later row and moves the cursor past the earlier one, which then never
reaches that device. The PGlite harness cannot hold two transactions open, so it
keeps the single-connection checks.

## 5. Local storage

- One IndexedDB database per account and per environment, for example
  `load-<env>-<accountId>`, with the outbox in the same database and the same
  transaction boundary as the local write.
- Local write and outbox append happen together: either both land or neither
  does. The screen shows `saved on this device` only after both.
- Four visible states: saved locally, waiting to sync, synced, failed with retry.
  A failed operation keeps its `op_id`, so a retry cannot duplicate it.
- Switching accounts with operations still pending is allowed and tested: the
  outbox is per account, so a pending operation for one account is never sent
  under another.

What exists so far: `source/src/lib/sync/local.ts` opens
`load-<env>-<accountId>`, writes the rows and the operations in one transaction,
drops an operation and records the server's revision when it lands, and keeps a
failed operation's op id so a retry cannot apply twice. `tests/sync-local.test.ts`
proves that a write which fails takes the operation with it in both directions,
that a pending operation is invisible from another account's database, and that
the same operation queued twice is one record.

The four visible states are derived from those facts, not stored as a fifth:
a row with no operation is saved on this device, a pending operation makes it
waiting to sync, a failed operation makes it failed with retry, and a settled row
carries `synced_at`.

## 6. Migration from the current build

- The current single `load-db` snapshot is read once and converted to records
  with stable ids derived from the existing ids (`sessions[].id`, `cardio[].id`,
  and so on), so a re-run of the migration cannot create a second copy.
- The local snapshot is kept until the migration has been verified against the
  server (row counts per table plus a re-read of every converted record). Nothing
  deletes the old database on the first run.
- Export and import stay, and a restore is tested against a synced account to
  prove it neither duplicates nor overwrites synced records.

What exists so far: `source/src/lib/sync/migrate.ts` converts the snapshot to
`workout_sessions`, `workout_entries` and `workout_sets` rows with ids derived
from what identifies each thing (session id, exercise, the moment a set was
logged), never from its position, so adding or removing one set does not
renumber the others and a re-run derives the same ids. `tests/sync-migrate.test.ts`
holds that, plus the row shapes matching the table columns.

What it does not convert, and reports in `skipped` instead: the open session, a
set that was planned but never logged, and a session with no end time. The open
session stays local by decision (10 Dec 2026): its sets go up with the session
when it is finished. Cardio, body entries and check-ins have no table in the
schema yet, so they stay local in the first delivery.

The calorie goal is the one setting that becomes a record. The current build keeps
a single number, `settings.nutrition.targetKcal`, with no date on it. The migration
writes it as one effective-dated goal: effective from the earliest logged day in
the snapshot, or from today's local day when the log is empty, so no logged day
changes the goal it was logged against. Macros stay null, because the app has only
ever stored calories. `goalRow` in `source/src/lib/sync/migrate.ts` is that rule
and `tests/sync-migrate.test.ts` holds it.

### Session ids are a stored format

The app names its own sessions (`s-<time>-<random>`) and the schema keys them by
uuid, so `sessionRowId` derives one: an id that is already a uuid is used as it
is, anything else becomes `derivedId('session', appId)`. Entries derive from
`(session.id, exId, ordinal)`. The derivation is FNV-1a 64 over the joined parts
plus a second FNV-1a 64 over a salted copy, shaped into a uuid, so the same
session keeps the same server id on every device and a re-run derives it again.

Treat the derivation as part of the stored format, not an implementation detail:
the parts, the salt and the hash are what every existing row's id depends on.
Changing any of them is a migration that re-keys rows, never an edit. A collision
would merge two sessions on the server, which is why the output is 128 bits and
the parts include the app's own id.

## 7. Environments

- Local: `supabase start` (Docker), migrations from `supabase/migrations`, seed
  from `supabase/seed.sql`. Two synthetic accounts. This is the developer path.
- Fast gate without Docker: `npm run db:test` applies the same migrations and
  seed to PGlite and runs `source/tests/db`, including RLS isolation.
- Two-connection gate without Docker: `npm run db:test:pg` applies the same files
  to a plain Postgres and runs `source/tests/db-pg` (§1, §4). It takes the
  connection string in `LOAD_SYNC_TEST_DATABASE_URL`, wipes that database and
  refuses one whose name does not contain `test`.
- CI: the fast gate, then the two-connection gate against the runner's own
  Postgres. Neither needs Docker or the Supabase CLI on the runner.
- Hosted staging and production are separate Supabase projects, decided later.
  The client only ever holds the publishable key; RLS is the boundary.

## Decisions settled 10 December 2026

Final for the first delivery. Each one names what it changed.

1. **The open session and its timer stay local.** A set syncs with its session,
   once the session is finished. The first acceptance test saves a set offline and
   completes the session before it expects the result to arrive. Changed: the
   scope paragraph, §2's open-session row, and the migration, which reports the
   open session as skipped instead of converting it.
2. **Delete stays a tombstone, and "log it again" is a new record.** A new id, the
   deleted entry's values shown for review, and the tombstone untouched. Changed:
   §3, plus `tests/db/04_relog_and_restore.test.mjs`, which proves the new record
   is separate and that an edit aimed at the deleted row still answers
   `conflict_deleted`.
3. **Calorie goals are effective-dated**, one per account per effective day, keyed
   to the local log day, with older days keeping the goal in effect then. Changed:
   the schema (`supabase/migrations/20261210213000_targets_dated.sql`: an
   `effective_date` in the key, `target_for_day(day)`, and `apply_target_op`), §2,
   §3, §6's goal migration, `tests/db/03_targets_dated.test.mjs` for the rules and
   `tests/db-pg/03_targets_same_day.test.mjs` for the same-day race between two
   devices.
4. **Restore into a synced account previews before it writes**: counts and
   conflicts first, existing records kept by default, only the new ones added under
   their file ids. Changed: §3 and §6, plus the second check in
   `tests/db/04_relog_and_restore.test.mjs`, where a second restore adds no copy
   and the stored row keeps its own values.
