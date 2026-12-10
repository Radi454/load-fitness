# Nutrition storage (path B)

The day log, saved meals, settings and the numbered backup, over IndexedDB. The
UI calls `createNutritionStore()` and never opens a database itself; the app
shell owns wiring and passes the few facts only it knows.

| File | Owns |
|---|---|
| `db.ts` | the database, the schema, the transaction helper, the injectable environment |
| `entries.ts` | one record per log entry, indexed by date |
| `meals.ts` | saved meals and replaying one |
| `settings.ts` | the calorie target and the Today card flag |
| `validate.ts` | field-by-field validation of every record that is written |
| `backup.ts` | export, parse, preview, restore, merge |
| `index.ts` | `createNutritionStore()` |

## The database

`load-nutrition`, version 1, with three stores:

| Store | Key | Index |
|---|---|---|
| `entries` | `id` | `by_date` on `date` (not unique) |
| `savedMeals` | `id` | none |
| `meta` | out-of-line | none; holds `nutrition.settings` |

It is a database of its own so this path never has to change the schema version
of the workout database in `src/lib/storage.ts`.

**Entries are records, not a snapshot.** Adding, editing or deleting one entry
writes one record. The day view is an index lookup on `by_date`, and a range of
days is one key-range read. Nothing rewrites the log to save one entry, which is
what the plan asks for.

## Transactions

`runTransaction` resolves only after the transaction reports `complete`, and
rejects on `error` or `abort`. That gives the plan's two guarantees:

- **A saved meal replays in one transaction.** Every entry of the replay is added
  in the same transaction, so a failure on the second item writes nothing at all.
- **An import is all or nothing.** Restore clears and rewrites the log, the meals
  and the settings inside one transaction; merge adds inside one transaction.

A failed request aborts its transaction, so a constraint violation (an id that
already exists) rolls the whole change back rather than half-applying it.

There is no preview store and no in-memory fallback. If IndexedDB is missing the
store rejects with `no_indexeddb` and the UI has to say so; the plan's P1 finding
was a fallback that reported a save that never happened.

## What is stored, exactly

Validation rebuilds every record from known fields:

- `snapshot.name` is `{ en, ar }`. The catalog's `aliases` are not part of a log
  entry.
- `snapshot.nutrients` lists every `NutrientId`, with `null` where the source had
  no value. A measured zero stays `0`. Nothing downstream has to tell "absent"
  from "unknown".
- An entry's `resolved.unit` must match its snapshot's basis: `g` for per 100 g,
  `ml` for per 100 ml. A mismatch is refused, because it would scale the wrong
  dimension.
- Unknown nutrient ids, negative or non-finite values, impossible dates, strings
  over their ceilings and amounts above `LIMITS.maxAmount` are refused.
- A file that repeats an id is refused, so a corrupt file cannot half-write.

## Export, restore and merge

`exportBackup()` returns the app's own `BackupEnvelope` shape with
`settings.nutrition`, `foodEntries` and `savedMeals` filled in, plus
`nutritionVersion`. The main engineer splices it into the file the app already
writes, or uses it as is.

Two numbers:

- `version` is the app envelope version (2 today, `MAX_SUPPORTED_BACKUP_VERSION`,
  tracking `BACKUP_VERSION` in `src/lib/storage.ts`). The shell can pass its own
  with `importBackup(..., { maxVersion })` and `exportBackup({ version })`.
- `nutritionVersion` (1) numbers the nutrition payload itself.

Import refuses a file whose `version` or `nutritionVersion` is newer than this
build reads (`version_newer`, `nutrition_version_newer`) instead of half-reading
it, and it refuses a file that is not a LOAD backup (`app`).

The two operations are the contract's, not a flag on one operation:

| | `restore` | `merge` |
|---|---|---|
| Settings and calorie target | replaced by the file's | the device's own, untouched |
| Log and meals | replaced | added; ids already on the device are skipped |
| Allowed when | the device is fresh (`isFreshDevice`) | always |
| Importing the same file twice | same result | nothing added the second time |

`previewImport(text, mode, device)` returns what the operation would do (counts,
date range, resulting settings, warnings, and `blocked` when a restore would land
on existing history) and writes nothing. `importBackup` re-parses the same text
and applies it.

`device` is `{ sessions, onboarded }`: the two facts the nutrition database
cannot know. It passes them so `isFreshDevice` and `assertModeAllowed` can decide
whether a restore is allowed. A restore over existing history rejects with
`restore_over_history` and leaves the device as it was.

## Tests

`npm test` runs `tests/nutrition-domain.test.ts` and
`tests/nutrition-storage.test.ts`. The storage tests run this real code against
`tests/fake-idb.ts`, a small in-memory IndexedDB that implements the transaction
and abort semantics the plan depends on, and can inject a failure into one
request.
