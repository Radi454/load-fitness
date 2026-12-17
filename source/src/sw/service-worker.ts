/* The LOAD service worker.
 *
 * What it does, in the order the code below does it:
 *   1. install: read index.html, keep the page and the two hashed files it names
 *      in a cache named after that build; then keep the nutrition catalog.
 *   2. activate: drop every earlier build's cache and take over the open pages.
 *   3. fetch: answer the app shell, the catalog and the app's own files from the
 *      cache when the network is gone, and step out of the way of everything
 *      else. Account requests and API calls are never intercepted, so they are
 *      never stored: see src/lib/sw/policy.ts, which owns that rule.
 *
 * The page never waits on this file: without a worker the app runs exactly as it
 * did before. The worker only adds the offline case, and a way to land a new
 * build: a new worker installs beside the running one and waits, the app shows a
 * banner, and the user's tap swaps it in (LOAD_SKIP_WAITING) and reloads.
 *
 * Built by scripts/build.mjs into ../sw.js. Edit this file, not that one.
 */

import {
    buildIdOf,
    catalogFiles,
    catalogRelease,
    classifyRequest,
    mayStore,
    parseShellAssets,
    type CacheRole,
    type RequestFacts,
} from '../lib/sw/policy';

/* Bump only when the caching rules themselves change; the build id in the cache
 * name already changes whenever the app's files do. */
const RULES = 'v1';

/* How long a navigation may wait for the network before the cache answers. A
 * phone in a gym basement has a connection that does not refuse: it hangs. */
const NAVIGATION_TIMEOUT_MS = 5000;

/** A window the worker can talk to: its id, and a message port to ask it a
 *  question on. */
type WindowClientLike = {
    id: string;
    postMessage(message: unknown, transfer?: Transferable[]): void;
};

type ServiceWorkerLike = {
    addEventListener(type: string, listener: (event: any) => void): void;
    skipWaiting(): Promise<void>;
    clients: {
        claim(): Promise<void>;
        matchAll(options?: { type?: string; includeUncontrolled?: boolean }): Promise<WindowClientLike[]>;
    };
    registration: { scope: string; active: unknown };
};

const sw = self as unknown as ServiceWorkerLike;

/* Everything below is relative to the scope the worker was registered with, not
   to the root of the domain: the published site is served from
   /load-fitness/ and the preview from /load-fitness-preview/, and neither is
   the origin root. `new URL(path, SCOPE)` is the only way a path is built here. */
const SCOPE = new URL(sw.registration.scope);
const INDEX_URL = new URL('index.html', SCOPE).href;

/* The scope is part of every cache name. Two registrations can share one origin
   (root and a subpath), and one must never delete the other's cache when it
   activates. */
const SCOPE_KEY = SCOPE.pathname.replace(/[^a-z0-9]+/gi, '-').replace(/^-+|-+$/g, '') || 'root';
const SHELL_PREFIX = `load-shell-${RULES}-${SCOPE_KEY}-`;
const RUNTIME_CACHE = `load-runtime-${SCOPE_KEY}`;
const CATALOG_CACHE = `load-catalog-${SCOPE_KEY}`;

/* The cache this build precached into, known from install onwards. A worker that
 * was restarted by the browser remembers nothing, so `currentBuildId` falls back
 * to what the cache names say. */
let shellCache: string | null = null;
let buildId: string | null = null;

/* This file's own build, written in by scripts/build.mjs: a hash over the
   index.html the build shipped and the catalog release that page reads. The
   browser installs a new worker only when sw.js itself changes, so this constant
   is what makes a release a release: ship different code, or a different
   catalog, and the worker's bytes change with it. It is a constant and not a
   reading of the caches, so a worker can never answer with the build an older
   one left behind. Only an unbundled tree still carries the placeholder. */
const BUILD = '__BUILD_FINGERPRINT__';
const BUILD_BAKED = !/^__BUILD/.test(BUILD);

/* The files the build emitted beside the bundle: the exercise photos, the brand
 * mark and the Arabic fonts, each named by its own content hash. They used to be
 * base64 inside the bundle and the stylesheet, so precaching those two kept them
 * for offline; now the bundle names them and nothing in the page does, so the
 * build hands the list over as it writes this file. */
const MEDIA = __PRECACHE_ASSETS__;
const MEDIA_CONCURRENCY = 6;

const absolute = (path: string) => new URL(path, SCOPE).href;

/* Two identifiers, two questions, and they are not interchangeable.
 *
 * BUILD is the file's own identity, and its only job is to change when the app
 * changes: the browser installs a new worker only when sw.js differs, so a release
 * that ships new code has to change these bytes. It is a hash of the page and the
 * catalog, twelve hex characters.
 *
 * `buildId` is the shell this worker precached, written by precacheShell from the
 * assets the served page names: `<js hash>-<css hash>`, and it is also the suffix
 * of the shell cache name. Every question about "which shell is this page on" is a
 * shell question and uses this one. Comparing the two would compare a hash against
 * a pair of hashes: never equal, on any build, for any window. */
async function currentBuildId(): Promise<string> {
    /* The build this file belongs to, before anything read back from the caches:
       a worker that answered with a cache name would be reporting the build an
       older release left behind. Only an unbundled tree, which has no constant,
       falls through to what the caches say. */
    if (BUILD_BAKED) return BUILD;
    if (buildId) return buildId;
    const names = (await caches.keys()).filter((name) => name.startsWith(SHELL_PREFIX));
    return names.length ? names[0].slice(SHELL_PREFIX.length) : 'unknown';
}

/** The shell this worker keeps, in the same id space a page answers in. Null after
 *  a restart, before any install or refresh has run in this worker's life: then the
 *  worker cannot compare, and says so instead of guessing.
 *
 *  The identity of a complete shell is `shellCache`, not `buildId`. precacheShell
 *  sets `buildId` from the page it fetched before it fetches that page's assets, so
 *  a refresh that times out leaves `buildId` naming a shell this worker never
 *  finished keeping. The shell deletion is keyed on `shellCache` for that reason,
 *  and nothing that deletes reads `buildId`. */
function shellIdentity(): string | null {
    return buildId;
}

/* ---- who is still on an older build ---------------------------------------- */

/** How long a window has to answer which build it is running. */
const CLIENT_ANSWER_MS = 2000;

/** The shell this window loaded, asked of the window itself. A page knows its
 *  own document; nothing here trusts the worker's answer about a page. */
function buildOfClient(client: WindowClientLike): Promise<string | null> {
    return new Promise((resolve) => {
        const channel = new MessageChannel();
        const timer = setTimeout(() => resolve(null), CLIENT_ANSWER_MS);
        channel.port1.onmessage = (event) => {
            clearTimeout(timer);
            const data = event.data as { buildId?: unknown } | null;
            resolve(data && typeof data.buildId === 'string' ? data.buildId : null);
        };
        try {
            client.postMessage({ type: 'LOAD_WHICH_BUILD' }, [channel.port2]);
        } catch {
            clearTimeout(timer);
            resolve(null);
        }
    });
}

/** Whether any window other than `exceptId` is running a build that is not the
 *  one this worker precached. Such a page has its own copy of the shell in hand,
 *  and the files it goes on to fetch are exactly the ones a cleanup would
 *  delete. A window that does not answer counts as one of them: silence is not
 *  proof that it has moved on, and deleting a file a page still needs is worse
 *  than keeping a cache one release too long. The cost is bounded and known: a tab
 *  that was already open when this shipped runs a build that never asks, so the
 *  first release carrying this change keeps its old shell cache until that tab
 *  reloads. Nothing breaks in the meantime; the disk carries one extra shell. */
async function anyOtherClientOnOldBuild(exceptId?: string): Promise<boolean> {
    /* A worker that has just been restarted by the browser remembers no shell, so it
       has nothing to compare a window's answer against. Keep the caches rather than
       delete files on a guess; the next release's install sets the identity again.
       This is asked before the window count, because "no other windows" is not the
       same answer as "nobody is on an older build" for a worker that cannot tell. */
    const mine = shellIdentity();
    if (!mine) return true;
    const list = await sw.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const others = list.filter((client) => client.id !== exceptId);
    if (!others.length) return false;
    const ids = await Promise.all(others.map(buildOfClient));
    return ids.some((id) => id === null || id !== mine);
}

/* ---- install --------------------------------------------------------------- */

/** How long a background refresh may take before it gives up. The page waits 20s
 *  for an answer, so the worker's own attempt has to end before that, or every
 *  retry would leave another fetch hanging on a network that never answers. */
const REFRESH_DEADLINE_MS = 15000;

/** Keep index.html and the two files it names. Throws when the shell cannot be
 *  read, so a worker that would not survive offline never becomes active. */
async function precacheShell(deadlineMs = 0): Promise<string> {
    const signal = deadlineMs ? AbortSignal.timeout(deadlineMs) : undefined;
    const page = await fetch(new Request(SCOPE.href, { cache: 'reload', credentials: 'same-origin', signal }));
    if (!mayStore(page)) throw new Error(`the app shell answered ${page.status}`);
    const html = await page.clone().text();
    const assets = parseShellAssets(html);
    buildId = buildIdOf(assets);
    const cacheName = SHELL_PREFIX + buildId;
    const cache = await caches.open(cacheName);

    await cache.put(INDEX_URL, page.clone());
    /* The directory URL as well: a navigation to the site root asks for the
       scope, not for index.html, and both must find the same page. */
    await cache.put(SCOPE.href, page);

    const files = [assets.js, assets.css].filter((path): path is string => !!path);
    await Promise.all(files.map(async (path) => {
        const url = absolute(path);
        const res = await fetch(new Request(url, { cache: 'reload', credentials: 'same-origin', signal }));
        if (!mayStore(res)) throw new Error(`${path} answered ${res.status}`);
        await cache.put(url, res);
    }));

    /* Then the files that used to live inside those two. An app that has its
       bundle offline but not its images draws empty frames, which is the offline
       case this worker exists to prevent. Six at a time: a first install that
       opened one connection per image would starve the page it is installing
       beside. */
    const queue = [...MEDIA];
    await Promise.all(Array.from({ length: MEDIA_CONCURRENCY }, async () => {
        for (let path = queue.shift(); path !== undefined; path = queue.shift()) {
            const url = absolute(path);
            const res = await fetch(new Request(url, { cache: 'reload', credentials: 'same-origin', signal }));
            if (!mayStore(res)) throw new Error(`${path} answered ${res.status}`);
            await cache.put(url, res);
        }
    }));

    return cacheName;
}

/** Keep the catalog: the manifest, the release index, and the shards the index
 *  names. A build with no catalog yet (or an unreachable one) is not an error:
 *  the shell is what offline has to have. */
async function precacheCatalog(): Promise<number> {
    const manifestUrl = absolute('data/nutrition/manifest.json');
    const manifestRes = await fetch(new Request(manifestUrl, { cache: 'reload', credentials: 'same-origin' }));
    if (!mayStore(manifestRes)) return 0;
    const release = catalogRelease(await manifestRes.clone().json());
    if (!release) return 0;

    const cache = await caches.open(CATALOG_CACHE);
    await cache.put(manifestUrl, manifestRes);

    const indexPath = `data/nutrition/${release}/index.json`;
    const indexRes = await fetch(new Request(absolute(indexPath), { cache: 'reload', credentials: 'same-origin' }));
    if (!mayStore(indexRes)) return 0;
    const index = await indexRes.clone().json();
    await cache.put(absolute(indexPath), indexRes);

    let kept = 1;
    for (const path of catalogFiles(release, index)) {
        if (path === indexPath) continue;
        const res = await fetch(new Request(absolute(path), { cache: 'reload', credentials: 'same-origin' }));
        if (!mayStore(res)) continue;
        await cache.put(absolute(path), res);
        kept += 1;
    }

    /* One release at a time, but not from here: install always runs with a page open
       on the build before it, so a prune at this point would either never run or run
       against a page still reading the older release. It lives in the deferred
       cleanup below, which runs once no window is on an older build. */
    return kept;
}

/** Keep the release the manifest names and drop every other one. */
async function pruneCatalogReleases(): Promise<void> {
    if (!(await caches.has(CATALOG_CACHE))) return;
    const cache = await caches.open(CATALOG_CACHE);
    const manifestUrl = absolute('data/nutrition/manifest.json');
    const stored = await cache.match(manifestUrl);
    if (!stored) return;
    const release = catalogRelease(await stored.clone().json());
    if (!release) return;
    for (const key of await cache.keys()) {
        const path = new URL(key.url).pathname;
        if (path === new URL(manifestUrl).pathname) continue;
        if (!path.includes(`/data/nutrition/${release}/`)) await cache.delete(key);
    }
}

sw.addEventListener('install', (event) => {
    event.waitUntil((async () => {
        shellCache = await precacheShell();
        await precacheCatalog().catch(() => 0);
        /* Take over at once, first install and update alike. A new build never
           sits waiting behind an old one: its files are in the cache the moment
           it installs, so the next opening is already the new build. The page
           that is open keeps running the code it loaded, and says so with a
           banner; the user's tap is what reloads. Not awaited: this promise
           settles only once the worker is active, and waiting on it here would
           hold up the activation it is asking for. */
        sw.skipWaiting();
    })());
});

/* ---- activate -------------------------------------------------------------- */

/** The build files an older page pulled into the runtime cache after the shell
 *  cache had moved on. The build that is now in place carries its own in its
 *  shell cache, so these are dead weight that would otherwise pile up one deploy
 *  at a time. Only the build's own hashed names go: anything else in there is a
 *  file the shell cache does not carry, and offline may still need it. */
const BUILT_FILE = /\/assets\/app\.[0-9a-f]{6,}\.(?:js|css)$/;

/** Remove every shell cache but the one this worker precached into. */
async function dropOlderShells(): Promise<void> {
    if (!shellCache) return;
    for (const name of await caches.keys()) {
        if (name.startsWith(SHELL_PREFIX) && name !== shellCache) await caches.delete(name);
    }
}

/** Everything a release leaves behind, in one place, and only when no window is
 *  still on an older build: the shells before this one, the build files an older
 *  page pulled into the runtime cache, and the catalog releases before the one the
 *  manifest names.
 *
 *  It has three callers, because the one trigger it cannot rely on is the next
 *  release: activate runs at install, a page asks for a refresh, and a page asks
 *  which build it is. That last one is why the app asks on start (client.ts): with
 *  one tab open and nothing else happening, it is the only trigger in the release. */
async function deferredCleanup(exceptId?: string): Promise<void> {
    if (await anyOtherClientOnOldBuild(exceptId)) return;
    await dropOlderShells();
    await pruneRuntimeCache();
    await pruneCatalogReleases();
}

async function pruneRuntimeCache(): Promise<void> {
    if (!(await caches.has(RUNTIME_CACHE))) return;
    const cache = await caches.open(RUNTIME_CACHE);
    for (const request of await cache.keys()) {
        if (BUILT_FILE.test(new URL(request.url).pathname)) await cache.delete(request);
    }
}

sw.addEventListener('activate', (event) => {
    event.waitUntil((async () => {
        /* Nothing is deleted while a window is still running an older build.
           This worker takes over every page at once, so the page in front of the
           user is running code the shell cache no longer holds; its assets come
           from the runtime cache, which is what the prune below empties. The next
           activate, or the next refresh, finishes the job once every window has
           moved on. */
        await deferredCleanup();
        await sw.clients.claim();
    })());
});

/* ---- fetch ----------------------------------------------------------------- */

function factsOf(request: Request): RequestFacts {
    const headers = request.headers;
    return {
        url: request.url,
        method: request.method,
        mode: request.mode,
        destination: (request as Request & { destination?: string }).destination,
        credentialsHeader: headers.has('authorization') || headers.has('apikey') || headers.has('x-client-info'),
    };
}

async function fetchWithTimeout(url: string, ms: number): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), ms);
    try {
        return await fetch(new Request(url, { cache: 'no-cache', credentials: 'same-origin', signal: controller.signal }));
    } finally {
        clearTimeout(timer);
    }
}

/** The shell: the newest page the network will give, the cached build when it
 *  will give none. The cached copy is never overwritten at runtime, so the page
 *  and its files always come from the same build. */
async function serveShell(request: Request): Promise<Response> {
    const cached = (await caches.match(request)) || (await caches.match(INDEX_URL)) || (await caches.match(SCOPE.href));
    if (request.mode !== 'navigate' && cached) return cached;
    try {
        const fresh = await fetchWithTimeout(SCOPE.href, NAVIGATION_TIMEOUT_MS);
        if (fresh.ok) return fresh;
    } catch {
        /* offline, or slower than the wait: the cache answers below */
    }
    if (!cached) return Response.error();
    /* A navigation answered from the cache is a saved copy, and the page says so
       out loud: a slow network or a deploy in flight must never look like a
       current build. The marker rides in the document itself, so it survives a
       worker restart and needs no message that could arrive before the page can
       hear it. */
    return request.mode === 'navigate' ? markCached(cached) : cached;
}

async function markCached(response: Response): Promise<Response> {
    const html = await response.text();
    const marked = html.includes('<html') ? html.replace('<html', '<html data-load-shell="cache"') : html;
    return new Response(marked, {
        status: 200,
        statusText: 'OK',
        headers: { 'content-type': 'text/html; charset=utf-8' },
    });
}

/** Read through the cache first, then the network; store what is safe to store. */
async function serveFromCacheFirst(request: Request, cacheName: string): Promise<Response> {
    const hit = await caches.match(request);
    if (hit) return hit;
    const res = await fetch(new Request(request.url, { credentials: 'same-origin' }));
    if (mayStore(res)) {
        const cache = await caches.open(cacheName);
        await cache.put(request.url, res.clone());
    }
    return res;
}

/** The network first, the cache when it fails: used for the one catalog file
 *  whose name does not change when its contents do. */
async function serveFromNetworkFirst(request: Request, cacheName: string): Promise<Response> {
    try {
        const res = await fetch(new Request(request.url, { cache: 'no-cache', credentials: 'same-origin' }));
        if (mayStore(res)) {
            const cache = await caches.open(cacheName);
            await cache.put(request.url, res.clone());
            return res;
        }
    } catch {
        /* offline: the cached manifest answers below */
    }
    const hit = await caches.match(request);
    return hit || Response.error();
}

async function respond(role: CacheRole, request: Request): Promise<Response> {
    switch (role.kind) {
        case 'shell': return serveShell(request);
        case 'catalog-manifest': return serveFromNetworkFirst(request, CATALOG_CACHE);
        case 'catalog': return serveFromCacheFirst(request, CATALOG_CACHE);
        case 'asset': return serveFromCacheFirst(request, RUNTIME_CACHE);
        default: return fetch(request);
    }
}

sw.addEventListener('fetch', (event) => {
    const request = event.request as Request;
    const role = classifyRequest(factsOf(request), sw.registration.scope);
    /* Not intercepted: the browser answers it and nothing is stored. This is the
       branch every Supabase read and write leaves through. */
    if (role.kind === 'pass') return;
    event.respondWith(respond(role, request).catch(() => Response.error()));
});

/* ---- messages from the page ------------------------------------------------ */

/** Look at the network now, without the navigation wait: keep what is deployed
 *  and report whether it is a different build from the one in hand. */
async function refreshShell(requesterId?: string): Promise<{ buildId: string; changed: boolean }> {
    const before = (await caches.keys()).filter((name) => name.startsWith(SHELL_PREFIX));
    const cacheName = await precacheShell(REFRESH_DEADLINE_MS);
    shellCache = cacheName;
    /* The second deletion path, and the one activate never sees: a page asked
       for this. It deletes the older shell once no other window is still on it.
       The window that asked is excluded because it reloads into the new build
       as soon as the answer arrives. */
    await deferredCleanup(requesterId);
    return { buildId: buildId || 'unknown', changed: !before.includes(cacheName) };
}

sw.addEventListener('message', (event) => {
    const data = event.data as { type?: unknown } | null;
    if (!data || typeof data !== 'object') return;
    const reply = (message: unknown) => {
        const port = event.ports && event.ports[0];
        if (port) port.postMessage(message);
        else if (event.source) event.source.postMessage(message);
    };
    if (data.type === 'LOAD_REFRESH_SHELL') {
        const source = event.source as WindowClientLike | null;
        event.waitUntil(refreshShell(source && typeof source.id === 'string' ? source.id : undefined)
            .then((answer) => reply({ type: 'LOAD_REFRESH_SHELL', ...answer }))
            .catch((error) => reply({ type: 'LOAD_REFRESH_SHELL', error: String((error && error.message) || error) })));
        return;
    }
    if (data.type === 'LOAD_BUILD') {
        event.waitUntil((async () => {
            reply({ type: 'LOAD_BUILD', buildId: await currentBuildId(), rules: RULES, shellCache });
            /* A page asking which build it is has just loaded one. If it is this
               one and no other window is still on an older build, the cleanup
               that activate deferred can run now. */
            const asking = event.source as WindowClientLike | null;
            await deferredCleanup(asking && typeof asking.id === 'string' ? asking.id : undefined);
        })());
    }
});
