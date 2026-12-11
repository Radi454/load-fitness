# Offline: what the cache holds, and what it never holds

The app has to open with the network off, from a phone that closed every tab:
the shell it was built from and the nutrition catalog come from the device.
Account requests and API calls never do.

`source/src/lib/sw/policy.ts` is the rule, `source/src/sw/service-worker.ts` is
the worker that applies it, `source/src/lib/sw/client.ts` starts it and handles
updates. The worker is built to `sw.js` at the repository root, so its scope is
the whole app.

## What may be cached

| What | Where it lives | How it is served |
|---|---|---|
| `index.html` | `load-shell-v1-<js hash>-<css hash>` | network first, cache when the network fails or is slower than 5s |
| `assets/app.<hash>.js`, `assets/app.<hash>.css` | same shell cache | cache first (the names are content hashes) |
| `data/nutrition/manifest.json` | `load-catalog` | network first, cache when offline (its name does not change when its contents do) |
| `data/nutrition/<release>/index.json`, `.../foods/<shard>.json` | `load-catalog` | cache first (the path carries the release) |
| any later asset a new build asks for | `load-runtime` | cache first |

The catalog files are found at install: the worker reads the manifest, takes its
`releaseId`, reads that release's index, and keeps the shards its food ids map
to (`shardOf`, the same FNV-1a the catalog build and reader use). A build with
no catalog yet, or a catalog that will not answer, is not an error: the shell is
what offline has to have. One release is kept at a time.

## What is never cached

* **Another origin.** The Supabase project is not ours to store. Nothing
  cross-origin is intercepted at all.
* **`/auth/v1`, `/rest/v1`, `/rpc`, `/functions/v1`, `/realtime/v1`,
  `/storage/v1`, `/graphql/v1`**, even when a project is mounted on the app's own
  origin (a local stack, a proxy).
* **Any request carrying `Authorization`, `apikey` or `x-client-info`.**
* **Any method other than GET.** A cached 200 for a write would tell the app a
  save landed when it did not.
* **Any answer that is not a complete first-party 200**: no errors, no opaque
  responses, and nothing that sets a cookie.

A cached account answer could serve one account's data to another. That is why
the rule is a security boundary and not a performance choice, and why
`npm run check:bundle` fails if the shipped `sw.js` stops naming those paths.

## Where it is served from

The worker never assumes the origin root. `self.registration.scope` is the base
and every path is built with `new URL(path, SCOPE)`: the precache list, the
catalog manifest lookup, the navigation fallback. Registration uses
`new URL('sw.js', document.baseURI)` with `scope: './'`, so a build at
`https://radi454.github.io/load-fitness/` and the preview at
`https://radi454.github.io/load-fitness-preview/` each get their own registration
and their own scope, with no build-time injection to keep in step.

The scope is also part of every cache name (`load-shell-v1-<scope key>-<js
hash>-<css hash>`, `load-runtime-<scope key>`, `load-catalog-<scope key>`).
Two registrations can share one origin, and activating one must not delete the
other's cache; without the scope key, a root build and a subpath build of the
same code would share a cache name and evict each other.

`npm run test:offline` runs every check twice, once from `/` and once from
`/load-fitness-preview/`, so the subpath case is proven rather than assumed. It
also compares the files in the shell cache against the files the build produced,
by name, so a stale precache list cannot pass on a fresh profile and fail on the
user's device.

## How a new build lands

1. The new worker installs and precaches the new build, then takes over at once.
   Nothing waits behind an old worker, so the next opening of the app is already
   the new build.
2. The page that is already open keeps running the code it loaded. It shows a
   banner: *A new version of LOAD is ready. Your training stays saved.* with an
   **Update** button. A set in progress is never interrupted.
3. One tap reloads into the build the worker has already stored. No network is
   needed for that reload.
4. On activate the worker also drops the build files an older page pulled into
   `load-runtime-<scope key>`: the hashed `assets/app.<hash>.js|css` names, which
   the build that is now in place carries in its shell cache instead. Without
   that, every deploy leaves its files on the device until the browser evicts
   them. Only the build's own hashed names go: anything else in that cache is a
   file the shell cache does not carry, so offline may still need it, and it is
   left alone.

**Why not the waiting-worker pattern.** The first cut had the new worker wait,
and the page post `skipWaiting()` on the tap. In the acceptance run Chrome
answered messages from that worker and never promoted it, so the tap did
nothing; the promotion only happened once every tab was closed, which is the one
moment it is useless. The immediate-activation version above has no such
dependency: the new worker takes over on its own, and the page's tap is a plain
reload of what is already stored. If you are tempted to reintroduce a waiting
worker, reproduce the tap first, in the offline run, on the build that ships.

A page that arrives with no worker at all is the first install: the worker takes
over silently and no banner is offered. A page that is left open for a long time
looks for a new build when it comes back to the front, at most every 30 minutes.

Navigations are network first, so a user who never taps Update still gets the
newest page the next time they open the app online.

### When the network is slow, or the host refuses

A navigation waits 5 seconds for the network (`NAVIGATION_TIMEOUT_MS`). Past
that, or when the host answers with an error instead of the page, the cache
answers, so the app opens either way. A slow network must never be the reason the
app does not open, and the fast path is unchanged: when the network answers, the
page is the one the network sent.

A page that came out of the cache is a saved copy, and it says so. The worker
marks the document it hands back (`data-load-shell="cache"` on the `<html>`
element), the page reads that mark before it renders, and the first thing on the
screen above the app is a line:

> You are on the saved copy of LOAD. Looking for the new version.  [Check now]

That is a line on the screen, not a console message and not a hidden attribute,
and nothing about the app is blocked while it is up. It is the same banner the
update note uses, in the same place, so the page never claims to be current when
it is not.

Behind it the page asks the worker for the deployed shell, which is fetched
without the navigation wait. When that build differs from the one on the screen,
the page reloads into it and the line goes with it. When it turns out to be the
same build, the line clears without a reload, because the page is not stale after
all. While the network is really gone the line stays up and the page keeps
asking, every 5 seconds for a minute; after that it asks again when the user taps
**Check now** or the next time the app is opened.

A normal load never shows it: the mark is added only when the cache answered.
`npm run test:offline` asserts that too, so the fix cannot pass by marking every
page stale.

## Verifying it

```bash
cd source
npm run build
npm run test:offline     # every tab closed, the server stopped, the app opens
```

The run covers: the shell and the catalog stored on a first visit; account reads,
RPC writes and a sign-in answering and never being stored; the app opening from
the cache with every tab closed and the server stopped; the catalog answering
from the cache; the account calls failing instead of being served from it; a page
that loaded online not being marked; a new build installing behind the open page
and being offered, not forced; one tap reloading into it; the new build's
scope-keyed cache being the only one that holds, with the old build's cache gone;
a document that takes 6.5 seconds and a document that answers 503 each opening
the app from the cache with the saved-copy line on screen, the document retried
in the background and the page reloading into the deployed build; and a normal
fast load showing no line at all.

It serves the fixture in `source/tests/fixtures/nutrition-catalog`, which has the
same layout as `data/nutrition`. To run the same checks against a real catalog:

```bash
CATALOG_DIR=/path/to/data/nutrition npm run test:offline
```

Screenshots of each stage land in `$SHOT_DIR` (default `/tmp/load-shots`).

One limit worth stating, because it is the difference between what the run proves
and what it does not: `source/scripts/serve.mjs` answers with
`cache-control: no-store` on every response, while Pages sends long-lived caching
for the hashed assets and a short one for the document. The run therefore takes
the browser's own HTTP cache out of the picture. It proves that when the worker
answers a navigation from its cache the page runs the cached build and says so on
screen; it does not prove that the page always opens on the current build, which
is a property of the worker's fetch rules and of how Pages caches, not of this
suite.
