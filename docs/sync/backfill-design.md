# Backfill design: sessions stranded on a device by the dead upload path

Scope: workout sessions that exist in the device's snapshot but were never queued,
because between `e58dbef` and `22888c7` the close wrote the device and nothing
enqueued. Nutrition is deliberately out of scope until the food lane gives it an
upload path; the shape below takes it later without a rewrite.

Target tree: `f43586b` (feat/sync-two-connection-gate), where the queue stamps
`seq` in `commitUnit` and `drainOutbox` sorts by `created_at`, then `seq`, then
`op_id`.

## 1. Where the pass runs

In `store.tsx`, in the same effect that creates the `SyncClient` today
(`syncClient.current = client`), and only when a sync config exists. Sequence:

1. client created, `syncOnce(client)` runs as it does now (drain, then pull one page);
2. when that first pass reports a pull, the local `records` store holds the account's
   rows, which is the only state the pass needs;
3. run the backfill (below);
4. if it enqueued anything, call `syncOnce(client)` once more so the new ops go up.

Nothing runs when the device has no account configured, so a local-only install is
untouched. Nothing runs on a second or third load: the guard below makes it a
one-time pass, not a startup task.

## 2. Finding a stranded session without pulling a table

No network call is needed and none should be added. `applyPull` already writes every
row the account has into the local `records` store, tombstones included, so the
device already holds the server's answer:

- local session `s` with `s.id` **or** `sessionRowId(s.id)` present in `records` for
  table `workout_sessions` → the server knows it, skip;
- that row present with `data.deleted_at` set → the server has a tombstone, skip and
  leave the local copy to the next pull, which drops it;
- neither present, and no pending outbox op whose `row_id` is either spelling → the
  session is stranded: enqueue it;
- `sessionUnit(s)` returning `null` (no logged set) → nothing to send, skip.

Both spellings are tested symmetrically, and that symmetry is the whole point. A
session this device uploaded comes back from the pull under its server row id
(`sessionRowId(s.id)`), not under `s.id`, so a device that uploaded a workout before
the dead path and then closed it again can hold one spelling locally and the other on
the server. The test above treats either spelling as "the server knows it", so that
session is skipped, not enqueued. If the test were asymmetric, that session would look
stranded, go up a second time, and the account would end up with two copies of a
workout it already had, which is the exact failure this pass exists to prevent. The
same symmetric rule is what `mergePulled` uses for its `known` set, so the pass and the
pull agree on what "already here" means.

The comparison is a scan of the device's own two stores (`sessions` in the snapshot,
`workout_sessions` in `records`), both already in memory or in IndexedDB. Cost is one
local read, no request, no full table pull, and it is idempotent by construction:
after the pass every local session either has a record row or a queued op.

## 3. Not enqueueing the same session twice across two tabs

The guard is a flag in the `meta` store, `backfill_sessions_v1`, and it is written in
the **same readwrite transaction** that puts the ops:

```
tx = db.transaction([outbox, meta], 'readwrite')
meta.get(BACKFILL_KEY)            → if present, abort with no writes
for each stranded session: outbox.put({ ...unit.op, seq: next++ })
meta.put(true, BACKFILL_KEY); meta.put(next, SEQ_KEY)
```

IndexedDB serializes readwrite transactions over the same stores across tabs, so the
second tab's transaction starts after the first commits, reads the flag and does
nothing.

The flag is not what makes a second run safe, and it must not be treated as one. A
device whose meta store predates the flag reads it as absent and runs the pass; that
is correct and harmless because the pass is idempotent by construction: after it runs,
every stranded session has a queued op, and the "no pending op under either spelling"
condition excludes it on the next run. What makes that true under concurrency is that
the pending-op check reads the outbox inside the same readwrite transaction that
writes the ops, so a second tab's transaction, serialized after the first, sees those
ops and enqueues nothing. The flag only saves the scan on later loads; the correctness
comes from the condition plus the transaction. The counter is written in that same transaction for the same reason
`commitUnit` does it: a crash cannot leave ops written with the flag unset (which
would double-enqueue on the next load) or the flag set with ops missing (which would
lose the backfill permanently).

Enqueue order: oldest session first, `created_at` set to the session's own end time so
two stranded sessions keep their real order; the counter breaks any millisecond tie.

## 4. Never re-uploading a tombstoned session

Three layers, because this one is destructive if it goes wrong:

1. the pass skips any session whose record row carries `deleted_at` (section 2);
2. a tombstone for either id spelling counts, the same rule `mergePulled` already uses;
3. if a queued op still races a tombstone, the server answers it, and the existing
   client handling keeps the refusal visible in the queue rather than silently
   retrying. The pass does not special-case that; it relies on the rule that a delete
   is one operation against the row and an insert cannot undo it.

## 5. What the pass must not do

- not run after a restore in the same session: restore is absolute device state by
  contract, and a backfill after it would turn a restore into an upload. Guard with the
  same `restoredThisSession` fact the restore path already knows, and skip.
- not delete or rewrite anything locally;
- not touch nutrition tables, accounts or the server schema;
- not run twice, ever.

## 6. Tests it needs before it ships

- a device seeded with three local sessions and an empty `records` store enqueues three
  ops, and a second load enqueues none;
- the same with one session already present on the server: two ops, not three;
- a session whose server row is tombstoned: no op, and the next pull drops the local
  copy;
- two tabs opening at once: exactly one set of ops;
- a run interrupted between the flag and the ops cannot happen by construction, and the
  test asserts the flag and the ops are in one transaction by asserting a single
  `oncomplete`.

## 7. Effort

The pass is roughly 60 lines in `local.ts` (a `backfillSessions(db, sessions, rows)`
next to `commitUnit`), a handful in `store.tsx` to call it once after the first pull,
and the five checks above. The tests are the larger half, and the two-device job does
not cover this, so it needs its own spec.
