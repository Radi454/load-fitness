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
data/nutrition/<release>/index.json              name index, ~76 KB for 158 foods (synonyms included)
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

They are named `كشري (وصفة تقديرية)` in the app, with plain `كشري` as a search
alias, so the card itself says it is one estimated recipe and not every koshari.
The marker is the plan's own word (§1) and it is the same one on every estimated
record, dishes and breads alike.

## Egyptian breads

عيش فينو, عيش بلدي and عيش شامي are their own records (`eg-fino`, `eg-baladi`,
`eg-shami`), computed from CC0 ingredients like the dishes, and named with the
same `(وصفة تقديرية)` marker. They are not the USDA pita row and they are not an
alias of it:

- the pita rows keep their ids (`usda-174916`, `usda-172816`) so an entry logged
  against them still renders, and they carry neither `فينو` nor `عيش بلدي` any
  more: those words were the bug the plan starts from;
- `عيش`, `خبز` and `pita` stay on the pita rows, so the general bread search still
  returns several suitable results;
- each bread record answers to the words a person types (`فينو`, `عيش فينو`,
  `رغيف فينو`, `خبز فينو`, `fino bread`), and no bread record claims another's.

A bread is weighed as dough, which is the one place its numbers are not the served
item: baking drives water off, so a baked loaf is lighter than the same dough and
its per-100 g figures run higher than the record's. The recipe note says so, the
marker says the record is an estimate, and the record is grams only, because no
source here documents a loaf weight for these breads. A packaged loaf with a label
(the plan names Rich Bake's fino) gets its own record with the label's per-100 g
numbers and its own piece weight; that label is not in hand yet.

حلاوة طحينية سادة is the one Egyptian sweet this release can stand behind: it is
SR Legacy's `Candies, halavah, plain` (FDC 167996, analysed, CC0), so its numbers
are measured rather than computed, and its one documented portion (1 oz = 28.35 g)
comes from the same row. حلاوة with nuts, البوادي's pack and جبنة رومي stay out
until a label or a licensed reference exists, and each is a named miss in the
coverage report instead of a guessed row.

Search words never cross between these foods: `طحينة` reaches the sesame paste
(FDC 170189) and the tahini salad, never the halawa; `حلاوة طحينية` reaches the
halawa and not the plain paste; a brand-and-flavour query that no record carries
returns nothing rather than the plain version of the same food.

## Volume foods and densities

A liquid a household measures by the glass is stored per 100 ml, not per 100 g.
21 of the 158 foods are per 100 ml: milk (whole, 2%, skim), buttermilk, olive oil
(both rows), sunflower and corn oil, orange, apple and lemon juice, apricot, mango
and guava nectar, cola, brewed tea, brewed coffee, sugarcane juice, honey,
molasses and vinegar.

USDA states every nutrient per 100 g, so a per-100 ml record is converted with a
density the source itself documents: the source's own gram weight for a stated
volume measure of that same food.

- `data/foods.json` names where the density comes from: `"basis": "per_100_ml"`
  and `"densityFrom": { "dataset", "fdcId" }`. The id is usually the food's own
  row; for whole milk it is SR Legacy `171265`, whose `1 fl oz = 30.5 g` is a
  cleaner measure than the Foundation row's unqualified cup.
- The build reads that row's portions and takes the best volume measure it has:
  millilitres or litres first (no unit conversion at all, e.g. Foundation extra
  virgin olive oil `100 milliliter = 90.7 g`), then fluid ounces (exact by
  definition: 1 US fl oz = 29.5735295625 ml), then the source's cup or spoon.
  A measure that includes ice is refused, because its grams describe the ice too.
- A density outside 0.2-1.6 g/ml fails the build: that measure is not a volume of
  the food.
- The record carries `density: { gramsPerMl, source }`, and the source string
  quotes the measure verbatim (`1 fl oz = 30.5 g`), so the number can be checked
  without re-running anything. The manifest lists every density in the release
  under `densities`.
- Portions on a per-100 ml food are in millilitres, from the same documented
  measures (`1 cup` = 236.6 ml, `1 fl oz` = 29.6 ml).
- A recipe is weighed in grams, so an ingredient stored per 100 ml (olive oil in
  فتة and سلطة طحينة) contributes its per-100 g value through its own density.
  `reports/recipes.json` lists those ingredients under `crossedToGrams`.

No density is invented, copied between foods, or derived from a cup the source
did not weigh. A liquid with no documented volume measure stays per 100 g: yogurt
is spooned, not poured, so both yogurt rows stay per 100 g even though SR Legacy
weighs a cup of it. Rayeb has no entry at all, so it stays a miss.

`npm test` covers this path end to end: for every per-100 ml record it resolves a
250 ml entry and a 250 g entry through the record's own density, checks the
portion resolves, and checks a per-100 g food refuses millilitres.

## Adding a food or a release

1. Add the entry to `data/foods.json` with its `fdcId`, dataset, Arabic name,
   aliases and preparation. For a liquid the household measures by volume, add
   `"basis": "per_100_ml"` and the `densityFrom` row (see above); the build stops
   if that row documents no volume measure.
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
- **The Egyptian set is still incomplete**: جبنة رومي (aged Egyptian cheese, no
  documented composition in a licensed source), لبن رايب (fermented milk, same),
  سحلب (the sahlab powder itself has no entry), فسيخ (salted fermented mullet, no
  documented process) and كنافة (kunafa threads are not phyllo dough, so
  substituting phyllo would misstate the dish). Each stays a miss in the coverage
  report rather than a guessed row.
- **The packaged products the plan names have no label in hand yet**: حلاوة
  البوادي سادة (the Spinneys listing confirms the 600 g pack and nothing about its
  numbers), فينو معبأ محدد (Rich Bake's page confirms the fino exists and lists its
  ingredients, with no nutrition table) and حلاوة طحينية بالمكسرات (no reference
  row). Aggregator numbers for these exist (FatSecret, Open Food Facts mirrors);
  the plan rules them out until a pack label or the company's own data is read, and
  this release does not copy them.
- **A loaf weight is not invented for the three breads.** They are grams only, as
  dough, until a label or a measured batch supplies a finished weight.
- **`sugar_g` is named differently** in SR Legacy ("Sugars, Total") and FNDDS
  ("Total Sugars") than in the contract ("Sugars, total including NLEA"). Same
  number 269, same meaning; the manifest records the rename rather than hiding it.
