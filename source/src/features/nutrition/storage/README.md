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
| `manual.ts` | the food a person typed in (label or calories only), and every stored revision |
| `validate.ts` | field-by-field validation of every record that is written |
| `backup.ts` | export, parse, preview, restore, merge |
| `index.ts` | `createNutritionStore()` |

## The database

`load-nutrition`, version 2, with four stores:

| Store | Key | Index |
|---|---|---|
| `entries` | `id` | `by_date` on `date` (not unique) |
| `savedMeals` | `id` | none |
| `foods` | `id` (`foodId@revision`) | `by_foodId` on `foodId` (not unique) |
| `meta` | out-of-line | none; holds `nutrition.settings` |

Version 2 added `foods` for typed-in foods. The upgrade only creates what is
missing, so a version 1 database keeps its log, meals and settings (tested).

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

## Typed-in foods (`manual.create`)

`createManualFood(input)` turns a form into a stored `FoodRevision` with
`valueStatus: 'manual'` and `source.provider: 'manual'`, so the rest of the app
can search it, portion it and log it like a catalog food. Two forms:

- a label with a nutrient set: `{ names, brand?, nutrients: { energy_kcal, protein_g, ... } }`
- calories only: `{ names, caloriesOnly: { energy_kcal } }`

Rules:

- **A value the person did not type is `null`, never zero.** A calories-only
  entry has one known nutrient and 25 unknowns, and the UI can say the rest is
  missing instead of drawing a day of zeros.
- The same validation and the same rebuild-from-known-fields rule as everything
  else, plus `portions` and `density` are validated when given.
- **A double tap does not create two revisions.** The id is derived from the
  normalised label, the basis and the brand (`manual-<hash>`), and the content is
  compared inside the write transaction: an identical second call returns the
  revision that exists, and only changed content becomes the next revision. Two
  calls at once also leave one revision.
- A manual food has no `reviewedAt`: a person typed it, nobody reviewed it
  against a source. `source.datasetVersion` is `user`.
- The contract has no nullable `en`, so an Arabic-only label fills `en` with the
  same text rather than inventing a translation.
- `clearNutrition()` clears typed foods too, because they are nutrition data the
  person created on this device.

Typed foods travel in the backup, in `data.foods`, with every revision: a log
entry names the revision it was logged from, so all of them go. Restore replaces
the typed foods of the device, merge adds the ones it does not have and leaves
the device's own alone, and importing the same file twice adds nothing. A log
entry also carries its own snapshot, so an entry still restores when its food is
missing from the file.

The import path is stricter than `validateFoodRevision`: a file may only put back
what the typed-input path could have produced. `validateImportedTypedFood`
requires a manual record, from the manual provider, naming itself as its own
source record, on the `user` dataset, with at least one known value. A file
cannot inject an "analyzed" USDA record, an empty food, a revision the typed path
would never create, or two records with the same `foodId@revision`.

## The brand on an entry

`FoodRevision` and `FoodSummary` carry `brand?: string | null` in the contracts
(commit bb6888c), and storage validates it there.

`EntrySnapshot` does not carry it yet, so a logged snapshot keeps its brand
through `SnapshotWithBrand` in `validate.ts` (a documented extension type; no
contract file changed) and always writes `brand`, `null` when there is none. Use
`snapshotForRevision(food)` (or `store.snapshotForRevision`) rather than the
contracts' `snapshotOf` for any food with a brand, so the brand reaches the log.
When `EntrySnapshot` carries `brand`, delete that extension and keep the rest.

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

`npm test` runs `tests/nutrition-domain.test.ts`,
`tests/nutrition-storage.test.ts` and `tests/nutrition-manual.test.ts`. The
storage tests run this real code against `tests/fake-idb.ts`, a small in-memory
IndexedDB that implements the transaction and abort semantics the plan depends
on: transactions on one database run one at a time, a failed request aborts the
whole transaction, an upgrade keeps existing stores, and a failure can be
injected into one request.
