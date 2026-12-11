# Nutrition UI (branch `feat/nutrition-ui`)

Everything in this directory is presentation only. It reads the fixed contracts
through the ports in `ports.ts` and renders; it never computes nutrition,
never parses a quantity, and never touches storage. No nutrition arithmetic or
search happens in JSX.

## Wiring it into the shell (main engineer)

1. Styles: add one line to `source/src/style.css`:

   ```css
   @import './features/nutrition/ui/nutrition.css';
   ```

   `nutrition.css` is self-contained: it uses the existing `--ld-*` tokens,
   logical properties only (RTL comes for free), and its own `.ld-nt-*` and
   `.ld-nt-*` prefixed classes, so it cannot leak into the workout UI.

2. Three mount points:

   | Where | Component | Props |
   | --- | --- | --- |
   | Day screen, under the workout card | `NutritionCard` | `lang`, `ports`, `onOpen`, `onAdd` |
   | The full log screen (route) | `NutritionPage` | `lang`, `ports`, `initialDate?`, `openAddOnMount?` |
   | Settings, nutrition row | `NutritionSettingsRow` | `lang`, `ports` |

   `NutritionCard` renders nothing when the user hid it in settings, and shows
   the storage failure itself, so the day screen never has to guard for it.

3. Implement `NutritionPorts` (`ports.ts`) once, in the app, over path B:

   | Port | Path B |
   | --- | --- |
   | `settings.get / setTarget / setShowCard` | `createNutritionStore().getSettings / saveSettings` |
   | `log.day(date)` | `listByDate(date)` + `summarizeDay(entries)` |
   | `log.add / update / remove` | `addEntry / updateEntry / deleteEntry` |
   | `log.restore(entry)` | `addEntry(entry)` again with the same id (undo) |
   | `log.repeat(...)` | `replayMeal` / `entriesFromMeal` |
   | `saved.*` | `saveMeal`, `listSavedMeals`, `getSavedMeal`, `replaySavedMeal`, `deleteSavedMeal` |
   | `portion.calculate(food, quantity)` | `calculatePortion` |
   | `portion.scaleFromSnapshot(row, quantity)` | rescale from the entry's frozen snapshot (used when the catalog revision is gone) |
   | `parseAmount(raw)` | `parseAmountInput` |
   | `parseValue(raw)` | `parseNutrientInput`: a zero the label states is a value |
   | `search(query, limit)` | path A's reader (`FoodSummary` -> `FoodRow`) |
   | `backup.export()` | `store.exportBackup()` or `exportBackupSlice()`, stringified, plus the filename it should be saved under |
   | `backup.wipe()` | `store.clearNutrition()`: entries, saved meals, typed foods and the nutrition settings, in one transaction |
   | `manual.saveOnly / saveAndLog / preview / isStored` | `createManualFood`, `saveManualFoodAndLog`, the revision builder + `calculatePortion`, `getManualFood` |
   | `now()` | `new Date()` (injected so the preview and tests can move it) |

   The UI treats `energy.kcal === null` as "unknown", never as zero, and it
   reads `energyBreakdown` for the estimate and unknown labels. It shows the
   label value from `energy.kcal` only; an estimate is never presented as a
   label value.

## Export and erase

The settings row exports a file and erases the nutrition data. The UI never
names a database or a store: `backup.export()` returns the text and the
filename, `backup.wipe()` resolves only once the store has confirmed the
deletion, and a rejection is shown as a failure rather than a success. The
erase sheet names what it removes (food log, saved meals, calorie target) and
what it keeps (workouts and training history), and its confirm button repeats
that scope instead of saying "erase everything".

## What is stubbed

- **Search/catalog**: `ports.search` is the only door. The preview harness
  answers it from `dev/sample-foods.ts`; the app must pass path A's reader.
- **Storage**: `dev/ports-fixture.ts` is a test double with its own day totals
  and portion math. Delete it from the build; it is only imported by
  `dev/preview.tsx`.
- **`manual`**: `saveOnly` is path B's `createManualFood`; `saveAndLog` is its
  one-transaction `saveManualFoodAndLog`, keyed by the attempt id the form keeps
  across a retry; `preview` runs path B's own builder and portion arithmetic so
  the form shows the number that will be logged; `isStored` lets a failure say
  whether the food was kept and only the log stopped.

## Contract gaps found while building (not edited, reported instead)

1. `FoodSummary` and `FoodRevision` carry no `brand`, but §2.3 asks for the
   brand next to the name on a search result. The UI renders `FoodRow.brand`
   (nullable, supplied by the adapter) and never invents one. Either the
   contracts grow a brand field or the adapter has to merge it in.
2. ~~`manual.create` has no counterpart in path B~~: path B added `createManualFood` and `saveManualFoodAndLog`, and the port is `saveOnly` / `saveAndLog`.
3. There is no restore-by-id helper; undo is `addEntry` with the same id.
4. Two energy numbers exist on purpose: `nutrients.energy_kcal` (source kcal
   sum only) and `energy.kcal` (day energy including estimates, `null` when an
   entry has neither). The UI shows `energy.kcal` and, when
   `energyBreakdown.fromMacros > 0` or `.unknown > 0`, says so in words under
   the number.

## Strings

`i18n.ts` holds every word the nutrition screens show, English and Arabic.
`nt()` falls back to the key itself, so a missing or misspelled key ships as
`setTarget` on a button instead of a sentence. `check-strings.mjs` also fails on
a row whose two languages are swapped, or whose slot holds the other language,
judged by counting Arabic against Latin letters (so a bilingual hint like
«Try «عيش», «فول», «rice»» is allowed). Two checks exist for that:

```bash
node src/features/nutrition/ui/dev/check-strings.mjs         # every key used is defined, both languages filled
node src/features/nutrition/ui/dev/shots.mjs --audit         # walks every state in ar and en, fails on a bare key
                                                            # (also opens the portion unit and audits that branch)
node src/features/nutrition/ui/dev/shots.mjs --audit --only settings
```

## Preview and screenshots

```bash
node src/features/nutrition/ui/dev/shots.mjs            # all shots -> /downloads/nutrition-shots
node src/features/nutrition/ui/dev/shots.mjs --only 05  # one shot
node src/features/nutrition/ui/dev/shots.mjs --check    # drives the quantity stepper, prints the amounts
```

`dev/preview.tsx` takes `?screen=`, `&lang=ar|en`, `&theme=light|dark`,
`&fail=search|write|storage`. Screens: `card`, `card-empty`, `card-notarget`,
`log`, `log-empty`, `add`, `settings`, `settings-notarget`, and the `sheet-*`
screens.
