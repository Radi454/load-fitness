# Nutrition contracts

The frozen interface the three parallel paths build against (plan §4 and §5).
Types and small pure helpers only: no React, no storage, no fetching.

| File | Owns |
|---|---|
| `nutrients.ts` | `NutrientId`, canonical units, the explicit USDA crosswalk, unit conversion, `scaleNutrients` |
| `foods.ts` | `FoodRevision`, `FoodSummary`, basis, value status, portions, provenance |
| `log.ts` | `FoodLogEntry`, `SavedMeal`, `DayTotals`, local date keys |
| `fixtures.ts` | Small shared fixtures, including the plan's §4 reference numbers |

## Who imports what

- **A (catalog and import)** produces `FoodRevision` records and `FoodSummary` index rows. It owns `scripts/nutrition/` and `features/nutrition/catalog/`. It must reconcile the USDA crosswalk in `nutrients.ts` against the pinned dataset on every import and fail the import on an unmapped or conflicting nutrient number.
- **B (calculation and storage)** implements `calculatePortion` and `summarizeDay` on these types in `features/nutrition/domain/`, and the repositories in `features/nutrition/storage/`. `scaleNutrients` is the scaling primitive: wrap it, do not re-implement it.
- **C (UI)** renders these types in `features/nutrition/ui/`. It never reads the catalog or the store directly.
- **D (review)** checks the contracts against the plan, and checks that no path reached into another path's directory.

## Rules that must not drift

1. A missing value is `null`; a measured zero is `0`.
2. Every amount has a basis (`per_100_g` or `per_100_ml`). A per-serving label is stored per 100 g with the portion recorded, or it is `manual` and its basis is stated.
3. A portion without documented grams keeps `grams: null`. Never invent a cup weight.
4. A logged entry freezes its snapshot. A catalog update never rewrites an entry.
5. `date` is the local calendar day (`localDateKey`), never a UTC slice.
6. No general IU conversion. Vitamin A is RAE, folate is DFE, and the ids say so.
7. Changing a field here is a contract change: update `fixtures.ts`, the tests, and tell A, B and C before merging.

## Tests

`tests/contracts.test.ts` runs with `npm test`. It pins the invariants above and
the plan's reference arithmetic.
