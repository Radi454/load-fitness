# Nutrition domain (path B)

The arithmetic for the food log. No React, no IndexedDB, no fetching: the module
works on the frozen contracts in `../contracts` and nothing else.

| File | Owns |
|---|---|
| `calculate.ts` | `calculatePortion(food, quantity)`, the 4/4/9 estimate, the macro energy share |
| `summarize.ts` | `summarizeDay(entries, { date? })` |
| `quantity.ts` | parsing what a person typed, and validating a `Quantity` |

## The rules this layer enforces

1. **The quantity keeps its own unit.** Grams stay grams, millilitres stay
   millilitres, and a portion count stays a portion count. The arithmetic uses
   `resolved`, which is the amount in the food's own basis unit: a per-100 ml
   drink stays in millilitres.
2. **g and ml cross only through a documented density.** There is no default
   density. `calculatePortion` refuses a gram amount for a per-100 ml food with
   no `density` by throwing the contract's `UnitError`, and it refuses a portion
   whose amount the source never documented. It never invents a cup weight.
3. **Calories come from the source after the portion adjustment.** The 4/4/9 sum
   is used only when the source has no kcal and the three macros are all known
   on the same basis; then `energy.estimatedFromMacros` is true and the UI has to
   label it as an estimate. `macroKcal` is always available separately when the
   macros are complete.
4. **The macro share is a share of macro energy.** `macroEnergyShare` is a
   percentage of the 4/4/9 energy, so the UI labels it «من طاقة الماكروز». It is
   null when any macro is missing or the 4/4/9 total is zero. Rounding to one
   decimal happens once, at the edge.
5. **Nothing else is rounded.** The plan's reference item at 150 g keeps 412.5
   kcal and 7.5 mg iron; rounding is the UI's decision.
6. **Micronutrients keep their own unit and expression.** mg and µg are separate
   nutrients, vitamin A is RAE, folate is DFE, and no total adds two nutrients
   together. IU is never converted by a general factor: `toCanonical` in the
   contracts refuses it.
7. **A missing value is not a zero.** In `summarizeDay`, a `null` adds nothing
   and increments that nutrient's `missingEntries`; a measured `0` counts as
   known. That is what lets the UI write "7.5 مجم، ناقص في 2 من 5 أطعمة".
8. **One local day.** `summarizeDay` totals a single date. Entries from two
   dates throw `mixed_dates`; naming the date checks the list rather than
   filtering it, so a UTC slice can never merge two local days.
9. **The log is read from the snapshot.** `summarizeDay` reads each entry's
   frozen `snapshot`, never the catalog, so a catalog update cannot change
   yesterday.

## DayTotals, filled in

`summarizeDay` returns `DayTotals` plus `energyBreakdown`:

- `nutrients` carries every `NutrientId`. A nutrient nobody recorded has
  `total: 0, knownEntries: 0, missingEntries: entries`; the UI shows it only when
  `knownEntries > 0`.
- `nutrients.energy_kcal` is the sum of the sources' kcal only.
- `energy.kcal` is the day's energy: source kcal where the source has it, the
  4/4/9 estimate where it does not, and `null` when some entry has neither (with
  `energyBreakdown.unknown > 0` saying how many). `estimatedFromMacros` is true
  when any part of the number is an estimate.
- An empty day is `entries: 0`, all totals zero, `energy.kcal: 0`.

## Input

`parseAmountInput` accepts Arabic-Indic and Persian digits, `٫` (U+066B), a
decimal comma when the group after it is not three digits, and thousands
separators; it strips bidi marks. It refuses signs, exponents, letters, `NaN`,
`Infinity`, zero and negative amounts, and anything above `MAX_AMOUNT` (a
tonne).
