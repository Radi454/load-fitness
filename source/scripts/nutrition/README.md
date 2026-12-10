# Nutrition catalog build

Builds the static food catalog the app fetches at runtime, from pinned USDA
downloads plus the curated Egyptian set in `data/`.

```
node scripts/nutrition/build.mjs              # fetch, import, build, report
node scripts/nutrition/build.mjs --offline    # use the downloads already in .tmp/nutrition/downloads
node scripts/nutrition/build.mjs --check      # rebuild in memory, diff against disk, write nothing
node scripts/nutrition/verify.mjs             # check the built catalog against the contracts
```

`npm test` runs the same checks: `tests/nutrition-catalog.test.ts` is a thin
wrapper over `lib/checks.mjs`, the function `verify.mjs` calls.

Run from `source/`. Nothing here needs a runtime API key: the datasets are
downloaded once at build time from fixed URLs and verified by SHA-256.

## What it produces

```
data/nutrition/manifest.json                     current release, fetched first by the app
data/nutrition/<release>/manifest.json           the same manifest, archived with the data
data/nutrition/<release>/index.json              name index, ~50 KB for 139 foods
data/nutrition/<release>/foods/<shard>.json      food details, 16 shards, fetched per food
data/nutrition/<release>/reports/coverage.json   100-query sample result
data/nutrition/<release>/reports/coverage.md     the same, readable
data/nutrition/<release>/reports/recipes.json    each recipe's ingredients and weights
```

Commit the generated files: GitHub Pages serves them as static files, and the
reader fetches them from `data/nutrition/`.

## The pinned sources

| Provider | Release | Licence | Role |
|---|---|---|---|
| `usda_foundation` | 2026-10-29 (JSON) | CC0-1.0 | staples with a modern lab analysis |
| `usda_sr_legacy` | 2018-04 (CSV) | CC0-1.0 | the long tail of single foods |
| `usda_fndds` | 2024-10-31 (CSV) | CC0-1.0 | prepared foods and documented portion weights |

`sources.mjs` holds the URL, the SHA-256 and the byte size of each archive. The
build verifies the hash before reading a row and stops if upstream changed under
a fixed URL. It never rewrites the pin by itself.

Two format facts the importer has to know, both visible in the files:

- The SR Legacy CSV keys `food_nutrient.nutrient_id` by FDC nutrient id (`1003`),
  the FNDDS CSV keys it by nutrient number (`203`). The contract's crosswalk
  carries both, so each dataset is read with its own key.
- The Foundation CSV download no longer carries `food_nutrient.csv` or
  `food_portion.csv`; the JSON download does. That is why Foundation is pinned as
  JSON and the other two as CSV.

## Determinism

The output is a function of the archives, `data/*.json` and the constants in
`sources.mjs`. There is no clock and no unordered iteration: arrays are sorted
before they are written, `builtAt` is a constant, and `--check` fails if a fresh
build differs from what is on disk. Run it before committing a release.

## The curated files

`data/foods.json` - one entry per USDA food: the `fdcId`, the dataset, the Arabic
name, search aliases, and `preparation` (`raw` / `cooked` / `unspecified`).

- `en` is a short review label; it becomes a search alias. The record's English
  name is the USDA description verbatim, because plan §3 asks for the original
  name next to the Arabic one.
- `ar` translates the USDA description. It is not a claim that the row is a named
  Egyptian dish: `فول مسلوق` is boiled broad beans. The dish is a recipe.
- `preparation` comes from the description. It is what keeps `رز نيء` and
  `رز مطبوخ` apart in search and in the food card.
- An id that the pinned release no longer carries fails the build. That is
  deliberate: a silently dropped food changes what the app can find.

`data/egyptian-recipes.json` - each dish is computed from the USDA foods in
`foods.json`, by weight, and marked `recipe_estimate`. See "Egyptian dishes"
below.

`data/sample-queries.json` - the 100-query sample from plan §3, each with the
food ids that would be a correct answer. An empty list is a known gap.

## Egyptian dishes

There is no reuse permission for the Egyptian NNI tables that FAO indexes, so no
row from them is copied here. Instead each dish is a specific recipe computed
from CC0 ingredients:

- ingredients are the cooked component where the dish uses one (cooked rice,
  cooked lentils, cooked mince), so the per-100 g figure is close to the served
  dish; where a component is listed raw (flour, dry lentils) the mix is weighed
  before cooking and the recipe note says so;
- the basis is the sum of the listed weights, recorded in
  `reports/recipes.json` and in the manifest's `recipeBook.basis`;
- a nutrient no ingredient reports stays `null`; one only some ingredients report
  is a lower bound, and `reports/recipes.json` lists which ones per recipe;
- no cup, loaf or portion weight is invented: recipes have no documented portion,
  so they are grams only.

A dish is added only when every ingredient has a licensed entry. That is why five
stay missing (see below) instead of being approximated from something similar.

They are named `كشري (وصفة محسوبة)` in the app, with plain `كشري` as a search
alias, so the card itself says it is one computed recipe and not every koshari.

## Adding a food or a release

1. Add the entry to `data/foods.json` with its `fdcId`, dataset, Arabic name,
   aliases and preparation.
2. Bump `releaseId` in `sources.mjs` (the reader's cache key follows it) and
   `catalogVersion` if the shape changed.
3. `node scripts/nutrition/build.mjs && node scripts/nutrition/verify.mjs`, then
   read the coverage table and the manifest diff.

For a new dataset release: change the version, URL, `sha256` and `bytes` in
`sources.mjs`, rebuild, and review which nutrients became absent. The build
refuses a mapped nutrient whose number or FDC id means something else.

## What this release does not do

- **No Egyptian NNI rows.** No documented reuse permission, so the local set is
  computed recipes from CC0 ingredients instead.
- **No branded products, no Open Food Facts.** Plan §3 defers both until 100
  Egyptian barcodes are measured; the ODbL share-alike question is unresolved.
- **No `energy_kcal` for most Foundation rows.** The 2026-10-29 Foundation
  release publishes energy as Atwater factors (FDC nutrient ids 2047/2048) and
  carries the direct kcal value (1008) for only 95 of 424 foods. The contract's
  crosswalk has 1008 only, so those rows store `energy_kcal: null` and path B's
  documented 4/4/9 estimate applies. Storing Atwater energy under `energy_kcal`
  would be a different quantity under the same name; that is a contract decision,
  not an importer one.
- **`folate_dfe` is absent from the Foundation release** (no FDC id 1190). The
  manifest lists it per source; those rows store `null`.
- **Five dishes are still missing**: جبنة رومي (aged Egyptian cheese, no documented
  composition in a licensed source), لبن رايب (fermented milk, same), سحلب (the
  sahlab powder itself has no entry), فسيخ (salted fermented mullet, no documented
  process) and كنافة (kunafa threads are not phyllo dough, so substituting phyllo
  would misstate the dish). Each stays a miss in the coverage report rather than a
  guessed row.
- **`sugar_g` is named differently** in SR Legacy ("Sugars, Total") and FNDDS
  ("Total Sugars") than in the contract ("Sugars, total including NLEA"). Same
  number 269, same meaning; the manifest records the rename rather than hiding it.
