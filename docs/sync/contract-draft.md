# LOAD sync: storage contract (draft, not frozen)

This is the shared contract the three lanes build against. It is a draft: the
open questions at the end have to be answered before anything merges, and the
schema in `supabase/migrations` changes with it.

Scope of the first delivery: one account, sign-in once online, log food and one
workout with the network down, close and reopen offline, reconnect, and see both
records exactly once on a second device. The open session and the timers stay
local. Live session hand-off between two devices is out of scope.

## 1. Identity

- Every record carries a client-generated UUID. The server never invents an id
  for a user record, so an offline device can reference a row that does not exist
  on the server yet.
- Every operation carries an `op_id` (UUID), unique per account. `op_ids` has a
  primary key on `(user_id, op_id)`, and the row is inserted in the same
  transaction as the change it causes. A retry after a lost response, or a second
  tab sending the same operation, returns `duplicate` and changes nothing.

## 2. What is an event and what is a record

| Data | Model | Edit | Delete |
| --- | --- | --- | --- |
| Logged set | event, never edited | not allowed; undo writes a tombstone and the set is re-logged | tombstone (`deleted_at`) |
| Workout session (closed) | record | name/notes only, `rev` checked | tombstone |
| Open session and timers | local only | local | local |
| Food entry | record | quantity, unit, meal slot: `rev` checked | tombstone |
| Saved meal | record | name and items, `rev` checked | tombstone |
| Targets | record per account | `rev` checked | n/a |

A set is an event because the user asked for set undo, not set editing: undoing a
set means it did not happen, and the history should say so.

## 3. Conflict rules

- **Record edit**: the client sends `baseRev`. The server applies it only when
  `baseRev` equals the stored `rev`, then increments. Otherwise it returns
  `conflict_rev`; the client refetches the row and re-applies on the new revision.
  Two devices editing the same quantity is the only real case here, and it is
  last-writer-wins on a revision the user can see.
- **Edit against a delete**: the delete wins. The server returns
  `conflict_deleted` and the entry stays deleted. The client keeps the user's
  edited value in the local outbox result so the UI can offer "log it again",
  instead of silently resurrecting a row the other device removed.
- **Two edits in one tab**: serialised by the tab that owns the outbox lock; the
  second edit is computed on the first edit's revision.
- **Restore from a backup file**: rows keep their file ids. A row whose id is
  already on the server is skipped when identical and reported as a conflict when
  it differs; restore never overwrites a synced row and never duplicates one.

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
still return it. That test runs in CI against `supabase start` (see
`docs/sync/contract-draft.md` §7); the PGlite harness cannot hold two
transactions open.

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

## 6. Migration from the current build

- The current single `load-db` snapshot is read once and converted to records
  with stable ids derived from the existing ids (`sessions[].id`, `cardio[].id`,
  and so on), so a re-run of the migration cannot create a second copy.
- The local snapshot is kept until the migration has been verified against the
  server (row counts per table plus a re-read of every converted record). Nothing
  deletes the old database on the first run.
- Export and import stay, and a restore is tested against a synced account to
  prove it neither duplicates nor overwrites synced records.

## 7. Environments

- Local: `supabase start` (Docker), migrations from `supabase/migrations`, seed
  from `supabase/seed.sql`. Two synthetic accounts.
- Fast gate without Docker: `npm run db:test` applies the same migrations and
  seed to PGlite and runs `source/tests/db`, including RLS isolation.
- CI: the same migrations through the CLI, plus the concurrency test in §4.
- Hosted staging and production are separate Supabase projects, decided later.
  The client only ever holds the publishable key; RLS is the boundary.

## Open questions to settle before freeze

1. Does the open session sync at all in the first delivery, or is it explicitly
   local until the second one? (Current draft: local, and the record is written
   when the session is finished.)
2. When an edit loses to a delete, does the UI offer "log it again" immediately,
   or only in a conflict list?
3. Do targets travel as one row per account (draft) or as dated revisions so a
   historical day keeps the target it had?
4. Restore into a synced account: skip differing rows silently, or show a merge
   report with the conflicts?
