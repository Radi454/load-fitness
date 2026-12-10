# Nutrition contracts

The frozen interface the three parallel paths build against (plan §4 and §5).
Types and small pure helpers only: no React, no storage, no fetching.

| File | Owns |
|---|---|
| `nutrients.ts` | `NutrientId`, canonical units, the explicit USDA crosswalk, unit conversion, `scaleNutrients` |
| `foods.ts` | `FoodRevision`, `FoodSummary`, basis, value status, portions, provenance |
| `log.ts` | `FoodLogEntry`, `SavedMeal`, `DayTotals`, local date keys |
| `backup.ts` | Restore vs merge: the two operations, the calorie target, and what each does to settings |
| `fixtures.ts` | Small shared fixtures, including the plan's §4 reference numbers |

## Who imports what

- **A (catalog and import)** produces `FoodRevision` records and `FoodSummary` index rows. It owns `scripts/nutrition/` and `features/nutrition/catalog/`. It must reconcile the USDA crosswalk in `nutrients.ts` against the pinned dataset on every import and fail the import on an unmapped or conflicting nutrient number.
- **B (calculation and storage)** implements `calculatePortion` and `summarizeDay` on these types in `features/nutrition/domain/`, and the repositories in `features/nutrition/storage/`. `scaleNutrients` is the scaling primitive: wrap it, do not re-implement it.
- **C (UI)** renders these types in `features/nutrition/ui/`. It never reads the catalog or the store directly.
- **D (review)** checks the contracts against the plan, and checks that no path reached into another path's directory.

## Rules that must not drift

1. A missing value is `null`; a measured zero is `0`.
2. Every amount has a basis (`per_100_g` or `per_100_ml`). A per-serving label is stored per 100 g with the portion recorded, or it is `manual` and its basis is stated.
2b. The quantity keeps the unit it was entered in. `resolved` holds the amount in the food's own basis unit (`g` or `ml`); a per-100 ml drink stays in millilitres. A documented portion carries its own unit, so a 250 ml glass is 250 ml, not 250 g. Crossing `g` and `ml` needs the food's documented `density`; without one it throws.
2c. A saved meal stores the frozen snapshot of every item, so it can be logged again even if the catalog no longer carries that revision.
3. A portion without a documented amount keeps `amount: null` and is refused at resolve time. Never invent a cup weight or a density.
4. A logged entry freezes its snapshot. A catalog update never rewrites an entry.
5. `date` is the local calendar day (`localDateKey`), never a UTC slice.
6. No general IU conversion. Vitamin A is RAE, folate is DFE, and the ids say so.
7. Restore replaces settings and the calorie target (fresh device); merge never touches the settings of the device it runs on. Two operations, two names in the UI, both previewed before they write.
8. Changing a field here is a contract change: update `fixtures.ts`, the tests, and tell A, B and C before merging.

## Tests

`tests/contracts.test.ts` runs with `npm test`. It pins the invariants above and
the plan's reference arithmetic.
