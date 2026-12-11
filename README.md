# LOAD

LOAD is a strength training app that runs in the browser. English and Arabic (right-to-left), light and dark themes, built for a phone screen.

## What it does

- Exercise library: 87 exercises (78 resistance, 9 cardio), searchable in Arabic and English, including common Arabic gym names. Resistance exercises show a two-frame illustration that alternates between the start and end position.
- Two built-in programs (3 days and 4 days a week) and a workout builder: pick muscle groups and it generates exercises, with sets, reps, weight and rest you can edit.
- Sessions: a set timer and rest timer, and set logging.
- Cardio entries.
- Progress dashboard with session, set and muscle-group counts.
- Data is stored in the browser on your device (IndexedDB). There is no server and no account. The app shows a "Not saved" banner if the browser blocks storage. It has versioned export and import for backups.

## Files

- `index.html`: the app's page. It loads the two files in `assets/`.
- `assets/app.js`: the built app bundle. The Arabic font and the exercise images are inlined in it, so it makes no other network requests.
- `assets/app.css`: the built stylesheet.
- `source/src/`: the React and TypeScript source files the app was built from.

## Building it

The source lives in `source/`. Node is pinned in `source/.nvmrc` and in
`engines` (Node 22), and `source/package-lock.json` pins every dependency.

```bash
cd source
npm ci                 # exact install from the lockfile
npm run typecheck      # tsc --noEmit, strict
npm test               # unit tests (node:test), including the nutrition contracts
npm run build          # writes ../index.html and ../assets/app.<hash>.{js,css}
npm run check:bundle   # fails if the shipped bundle carries dev-only code
npm run serve          # serves the repo root on http://127.0.0.1:8080/
```

`npm run build:dev` writes an unminified build with `__DEV__` on to
`source/.tmp/devdist`. It is for local work only; the development URL parameters
exist there and are absent from a production build.

The build inlines the exercise images and the Arabic font into the two asset
files, so the page makes no other network requests. `index.html` is generated
from `source/index.template.html` and points at the current hashed filenames.

## Tests

| Command | What it runs |
|---|---|
| `npm test` | Unit tests: nutrition contracts, invariants, the plan's reference arithmetic |
| `npm run test:e2e` | P0 acceptance and workout-session regression in Playwright, against `LOAD_BASE_URL` (default: the published site) |
| `npm run test:e2e:nodeps` | The same gates plus the dev-build negative control, in plain headless Chrome with no extra packages |
| `npm run check:bundle` | Greps the built assets for development-only code, and checks `sw.js` still refuses account paths |
| `npm run test:offline` | Every tab closed and the server stopped: the shell and the catalog open from the cache, account calls do not |

Against a local build:

```bash
npm run build && npm run serve &
LOAD_BASE_URL=http://127.0.0.1:8080/ npm run test:e2e
```

The Playwright suite is the independent reviewer's: `tests/p0-dev-params.spec.ts`
(a link must never erase or inject a log, skip setup, or change a stored setting)
and `tests/session-regression.spec.ts` (a session survives closing and reopening).
`node scripts/e2e.mjs --dev-control` builds the same source with `__DEV__` on and
asserts the same URLs *do* wipe it, which is what proves the passing checks can
see a wipe at all.

CI (`.github/workflows/ci.yml`) runs typecheck, unit tests, build, the bundle
gate and both e2e suites on every push to `main`.

## Deploying

GitHub Pages serves this repository's `main` branch from the root: `index.html`
and `assets/`.

```bash
cd source
npm run verify                 # typecheck, tests, build, bundle gate
cd ..
git add -A && git commit -m "LOAD: <what changed>"
git push origin main
```

Pages picks the push up in about a minute. Confirm the live page loads the bundle
you just built:

```bash
curl -s https://radi454.github.io/load-fitness/ | grep -o 'app\.[0-9a-f]*\.js'
ls assets/ | grep 'app\..*\.js'
```

Then run the acceptance suite against the deployed build:

```bash
cd source && LOAD_BASE_URL=https://radi454.github.io/load-fitness/ npm run test:e2e
```

Rollback: the tag `live-2026-12-10` marks the last build the user reviewed before
this work; `git checkout <tag> -- index.html assets` restores it. Keep the tag
current on each deploy that the user has accepted.

## Offline

A first visit stores the app shell and the nutrition catalog on the device, so
the app opens with the network off, even after every tab was closed. The rule:
**app files and the catalog may be cached; account requests and API calls never
may** (a cached account answer could serve one account's data to another).

- `sw.js` (built from `source/src/sw/service-worker.ts`) is the worker;
  `source/src/lib/sw/policy.ts` is the rule it applies.
- A new build installs, takes over at once and is offered to the open page as a
  one-tap **Update** banner. Nothing waits behind an old build, and the page that
  is open keeps working until the tap.
- `npm run test:offline` closes every tab, stops the server and checks the app
  still opens, the catalog still answers, and the account calls are refused
  rather than served from the cache.

`docs/offline/cache-policy.md` lists exactly what is cached, what is never
cached, and how a new build lands.

## Nutrition (in progress)

`source/src/features/nutrition/contracts/` holds the frozen data contracts from
the LOAD Nutrition plan §4 (`NutrientId` with the USDA crosswalk, `FoodRevision`,
`FoodLogEntry`, `SavedMeal`, `DayTotals`) and the small shared fixtures the three
parallel paths build against. Its `README.md` states who owns what and the rules
that must not drift.

## Known issues

- `--ds-font-text` is referenced in `source/src/style.css` but never defined, so
  Latin text falls back to the browser's serif. This is present in the published
  build too and was left alone here: fixing it changes the app's typography, so it
  is a design decision, not a build fix.
- Import validation and the storage-failure path are the plan's P1 items and are
  not addressed here.

## Credits

Exercise illustrations are from Everkinetic (everkinetic.com), licensed CC BY-SA 4.0, and were adapted: cropped, converted to WebP and recoloured. The Arabic font is Noto Sans Arabic.

This is general training information, not medical advice.
