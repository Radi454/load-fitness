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

## Typed-in foods (`createManualFood`)

`createManualFood(input)` turns a form into a stored `FoodRevision` with
`valueStatus: 'manual'` and `source.provider: 'manual'`, so the rest of the app
can search it, portion it and log it like a catalog food. Two forms:

- a label with a nutrient set: `{ names, brand?, labelAmount?, nutrients: { energy_kcal, protein_g, ... } }`
- calories only: `{ names, caloriesOnly: { energy_kcal } }`

Rules:

- **A label states its numbers for a portion, not per 100 g.** `labelAmount` is
  the portion the person read: `{ amount: 30, unit: 'g' }` for "30 g = 120 kcal".
  Every value it carries is converted to the 100 basis once, before anything is
  stored, so a 30 g label with 120 kcal, 5 g protein, 12 g carb and 4 g fat is
  stored as 400 kcal and 16.67 / 40 / 13.33 per 100 g, and logging 30 g gives the
  numbers printed on the label back. Without `labelAmount` the numbers are read
  as a nutrition table's own per-100 column. A label stated in the other
  dimension than the basis is refused rather than converted: that needs a
  density, and nothing here invents one.
- The label's portion is kept as a documented portion (`label-portion`, source
  `label`), so "one" can be logged later without the arithmetic being redone.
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

### Save and add to the meal (`saveManualFoodAndLog`)

`saveManualFoodAndLog({ food, quantity, date, meal, opId })` is «احفظ وأضف
للوجبة»: the typed food and its log entry in **one transaction** over `foods` and
`entries`.

- A refused write leaves neither behind, so the form can honestly say nothing was
  saved and a retry starts from the state the person saw.
- The entry id is `add-<opId>`, and `opId` belongs to the attempt: the form keeps
  it across a retry, so a second tap or a retry of the same attempt finds the
  entry already there (`logged: 'already'`) instead of logging the portion twice.
  A new attempt is a new `opId`, so a deliberate second portion still logs.
- When the food was already stored by an earlier save (or by «احفظ الصنف بس»),
  the store reports `created: false` and keeps the revision; the adapter's
  `isStored` lets the form word a failure as "the food is saved, the log stopped"
  rather than "nothing was saved".

`quantity` is what was eaten, in the unit it was typed in; `labelAmount` on the
food is what the label's numbers are for. A 40 g label with 20 g eaten is stored
per 100 g and logged as 20 g, so the entry carries half the label's values.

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
  dimension. The amount the person entered has to agree with it as well: an
  entry that says `100 g` on a per-100 ml record is refused even when its
  `resolved` block claims millilitres, which is the shape a hand-edited file
  takes. A portion count is the one case where the two differ, because the
  portion supplies the grams or millilitres.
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

**A refused file says what was refused.** Every record is checked, not just up to
the first bad one, and a refusal carries a path, the record kind, the field and a
plain reason (`ImportRefusal`), with a one-line `detail` built from them
(`1 record was refused: foodEntries[3].quantity.unit says g on a record measured
in ml`). Nothing is written either way. A file that silently becomes "0 entries
added" tells the person nothing they can act on.

**The settings block is the shell's to carry.** `exportBackup()` writes
`data.settings.nutrition`, which is where the import reads the goal back, and
`exportBackupSlice()` returns that block together with `foodEntries`,
`savedMeals` and `foods` in the shape the shell splices into its own `data`. A
shell that carries only the three lists makes a restore on a clean device forget
the calorie target while merge still looks right, because merge keeps the
device's own settings. A file whose settings block has no nutrition key restores
the defaults, and that is correct: the import cannot invent a goal the file does
not carry.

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
