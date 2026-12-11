# Nutrition catalog (path A)

The reader for the static food catalog: a small name index first, food details on
demand, a cache keyed by the release. Pure TypeScript: no React, no IndexedDB, no
app shell. Path C imports from here; path B never does.

```ts
import { createCatalog } from '../catalog';

const catalog = createCatalog({
    baseUrl: 'data/nutrition/',       // where the build wrote its files
    storage: window.localStorage,     // optional; null keeps everything in memory
});

const hits = await catalog.search('كشري', 20);   // FoodSummary[]
const food = await catalog.get('eg-koshari');    // FoodRevision | null
const manifest = await catalog.manifest();       // sources, licences, checksums
```

`search(query, limit, preparation?)` and `get(foodId, revision?)` are the
interface plan §5 gives path A. `search` returns `FoodSummary` rows, so a list
render never needs a detail fetch; `get` fetches only the shard that holds that
food.

## Data layout

```
data/nutrition/manifest.json                 current release + full source manifest
data/nutrition/<release>/index.json          { releaseId, count, foods: FoodSummary[] }
data/nutrition/<release>/foods/<shard>.json  { releaseId, foods: { [foodId]: FoodRevision } }
```

Shard = FNV-1a of the food id modulo 16, two hex digits (`shard.ts`, the same
function the build imports). 167 foods today: one index file of ~81 KB (the synonyms travel with it) and 16
small shard files.

A record states its numbers on `basis`: `per_100_g`, or `per_100_ml` for the 21
liquids a household measures by volume (milk, oils, juices, cola, tea, honey).
A per-100 ml record also carries `density: { gramsPerMl, source }`, which is what
lets `resolveQuantity` accept a gram entry for the same drink; a per-100 g record
has no density and refuses millilitres instead of assuming one. Portions follow
the basis: grams on a solid, millilitres on a liquid.

## Cache

Every cache entry is keyed `load.nutrition.catalog.<releaseId>.<path>`. When the
manifest's release changes, the old keys are pruned on the first load and the new
files are fetched once. A failed fetch is never cached; a corrupt or over-quota
entry is treated as a miss, never as an error. `clear()` drops the namespace.

The manifest is fetched before anything else, so a release can never be half
mixed: `index.json` and every shard carry their `releaseId` and the reader throws
`CatalogError` if one disagrees.

## Search

`normalize.ts` folds tashkeel, tatweel, the alef forms, alef maqsura, the hamza
seats, teh marbuta and Arabic-Indic digits, so `طعميه` and `طعمية`, `شاى` and
`شاي`, `١٠٠` and `100` are the same query. Display always reads the stored text.

`search.ts` ranks by: whole query equals a name or an approved synonym, whole
query is a prefix, every word matches at a word boundary, every word appears
inside a word. A row that does not match every word is not returned. Three rules
came out of the Egyptian coverage review (plan §1) because each one had been
logging a different food from the one the person meant:

- **An approved synonym is a name.** The index row carries the record's `aliases`,
  and a query that equals one scores in the top tier, the same as a query that
  equals the name. Before that, a word sitting inside a longer name won: «بلدي»
  inside «سلطة بلدي» beat the baladi loaf, «لبن» inside «لبن خض (مخيض)» beat whole
  milk, and «طحينة» in English landed on the tahini salad instead of the paste.
- **With no preparation word typed, the cooked record beats the raw one.** People
  log what they ate: «رز أبيض» is the rice on the plate, «ملوخية» is the dish, not
  the raw leaves. The raw row stays reachable and an explicit word still selects
  it («رز نيء»).
- **A word shorter than three letters is a whole word or nothing.** «مش» is the
  aged cheese; it used to match inside «مشوي» and log grilled tilapia. A query
  that only a short word would have matched now falls through to the no-match
  case, which is what the plan asks for.

A preparation word the person typed (`نيء`, `مطبوخ`, `raw`, `cooked`) is a filter:
a row whose name carries it wins outright, a row of that preparation but a
different name still matches, and a row of the other preparation is dropped. That
is what keeps `رز نيء` away from cooked rice.

## Revisions

The catalog carries the current revision of each food. A logged entry freezes its
own snapshot (contracts/log.ts), so `get(foodId, oldRevision)` returns `null`
rather than a record that would misstate what was eaten. When the UI needs an
older revision it reads the entry's snapshot, not the catalog.

## What the app shell has to do

- Serve `data/nutrition/` from the site root, next to `index.html`.
- Pass the base URL to `createCatalog`. Nothing else is needed: the reader builds
  its own URLs from the manifest.
- Keep the catalog out of the main bundle: import this module from the nutrition
  screen, not from the app entry.

## Checks

`node scripts/nutrition/verify.mjs` (from `source/`) and
`tests/nutrition-catalog.test.ts` (through `npm test`) run the same checks from
`scripts/nutrition/lib/checks.mjs`: index and shard agreement, the revision rule,
the cache, and the ranking cases above.
