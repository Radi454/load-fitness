/* What the offline cache may hold, and what it must never hold.
 *
 * The rule the app is built on: the app's own files and the nutrition catalog go
 * in the cache; account requests and API calls stay out of it. A cached account
 * answer could serve one account's data to another, so every branch in
 * `classifyRequest` is a security decision, not a performance one.
 *
 * The worker (src/sw/service-worker.ts) asks this file what to do with a request;
 * the unit tests (tests/sw-policy.test.ts) check the answers. One implementation,
 * so the rule that ships is the rule that is tested.
 */

export type CacheRole =
    /* A navigation: the app shell, served from the cache when the network is gone. */
    | { kind: 'shell' }
    /* data/nutrition/manifest.json: the pointer to the current catalog release. */
    | { kind: 'catalog-manifest' }
    /* A catalog file under a release directory: immutable, cache first. */
    | { kind: 'catalog' }
    /* A same-origin file of the app: content-hashed, cache first. */
    | { kind: 'asset' }
    /* Not ours. The worker does not intercept it, so nothing is ever stored. */
    | { kind: 'pass' };

export const PASS: CacheRole = { kind: 'pass' };

export type RequestFacts = {
    url: string;
    method: string;
    /** 'navigate' for a document load, as Request.mode reports it. */
    mode?: string;
    /** 'document' for a document load, as Request.destination reports it. */
    destination?: string;
    /** True when the request carries an Authorization, apikey or x-client-info header. */
    credentialsHeader?: boolean;
};

/* The paths Supabase answers on. A project is normally another origin, which the
 * origin check below already refuses; these are checked as well so a self-hosted
 * project mounted on the same origin (a local stack, a proxy, a custom domain
 * under the same host) cannot slip an account read or write into the cache. */
const API_MARKERS = [
    '/auth/v1',
    '/rest/v1',
    '/rpc',
    '/functions/v1',
    '/realtime/v1',
    '/storage/v1',
    '/graphql/v1',
];

export function isApiPath(pathname: string): boolean {
    return API_MARKERS.some((marker) => pathname === marker
        || pathname.startsWith(`${marker}/`)
        || pathname.includes(`${marker}/`));
}

/** Whether a request is one the worker may store, and how it is served. */
export function classifyRequest(facts: RequestFacts, scopeUrl: string): CacheRole {
    /* A write is never stored and never answered from a cache: a cached 200 for a
       POST would tell the app a save landed when it did not. */
    if (facts.method.toUpperCase() !== 'GET') return PASS;
    /* An account request carries the session token; it never touches the cache,
       whatever origin it goes to. */
    if (facts.credentialsHeader) return PASS;

    let url: URL;
    let scope: URL;
    try {
        url = new URL(facts.url);
        scope = new URL(scopeUrl);
    } catch {
        return PASS;
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return PASS;
    /* The Supabase project is another origin: nothing from it is ours to store. */
    if (url.origin !== scope.origin) return PASS;
    if (!url.pathname.startsWith(scope.pathname)) return PASS;

    if (isApiPath(url.pathname)) return PASS;

    /* The worker's own script: update checks must read it from the network, so it
       is never cached and never answered offline. */
    const rest = url.pathname.slice(scope.pathname.length);
    if (rest === 'sw.js') return PASS;

    if (facts.mode === 'navigate' || facts.destination === 'document') return { kind: 'shell' };
    if (rest === '' || rest === 'index.html') return { kind: 'shell' };
    if (rest === 'data/nutrition/manifest.json') return { kind: 'catalog-manifest' };
    if (rest.startsWith('data/nutrition/')) return { kind: 'catalog' };
    if (rest.startsWith('assets/')) return { kind: 'asset' };
    /* Anything else same-origin is left to the browser. A file the app does not
       ask for has no business being kept for offline use. */
    return PASS;
}

export type ResponseFacts = {
    ok: boolean;
    type?: string;
    headers: { get(name: string): string | null };
};

/** Whether a response is safe to keep. Asked again at the moment of every write,
 *  so a handler that misclassified a request still cannot store its answer. */
export function mayStore(response: ResponseFacts): boolean {
    if (!response.ok) return false;
    /* 'basic'/'default' are our own origin. An opaque answer hides what it is. */
    if (response.type && response.type !== 'basic' && response.type !== 'default') return false;
    /* A response that sets a cookie carries a session: keeping it would hand the
       next reader of this profile whatever it establishes. */
    if (response.headers.get('set-cookie')) return false;
    return true;
}

/** The files index.html points at, as paths relative to the site root. */
export function parseShellAssets(html: string): { js: string | null; css: string | null } {
    const find = (extension: 'js' | 'css'): string | null => {
        const match = html.match(new RegExp(`(?:src|href)\\s*=\\s*["']\\.?/?([^"']*assets/app\\.[0-9a-f]{6,}\\\.${extension})["']`));
        return match ? match[1] : null;
    };
    return { js: find('js'), css: find('css') };
}

/** The name of the shell cache for one build. The two hashed filenames change on
 *  every build that ships different code, so the name changes with them and an
 *  older shell can be dropped whole instead of being overwritten file by file. */
export function buildIdOf(assets: { js: string | null; css: string | null }): string {
    const name = (path: string | null) => (path ? path.replace(/^.*\/app\./, '').replace(/\.(js|css)$/, '') : 'none');
    return `${name(assets.js)}-${name(assets.css)}`;
}

/* ---- the nutrition catalog -------------------------------------------------
 *
 * The layout the catalog lane writes (source/src/features/nutrition/catalog):
 *   data/nutrition/manifest.json                  the current release
 *   data/nutrition/<release>/index.json           one row per food
 *   data/nutrition/<release>/foods/<shard>.json   the food records
 * The reader fetches the manifest, then the index, then only the shards it needs.
 * The worker prefetches the same files at install so a phone that has never
 * opened the food screen still has the catalog with the network off.
 */

export const SHARD_COUNT = 16;

/** FNV-1a over the food id, modulo the shard count, as two hex digits. The same
 *  function the catalog build and reader use, so the worker asks for the files
 *  that exist. */
export function shardOf(foodId: string): string {
    let hash = 0x811c9dc5;
    for (let i = 0; i < foodId.length; i += 1) {
        hash ^= foodId.charCodeAt(i);
        hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return (hash % SHARD_COUNT).toString(16).padStart(2, '0');
}

/** The release id a manifest names, or null when the file is not a manifest. */
export function catalogRelease(manifest: unknown): string | null {
    if (!manifest || typeof manifest !== 'object') return null;
    const releaseId = (manifest as { releaseId?: unknown }).releaseId;
    return typeof releaseId === 'string' && releaseId ? releaseId : null;
}

/** Every catalog file worth keeping for one release: the index and the shards
 *  its food ids map to. A release that names no foods keeps the index alone. */
export function catalogFiles(releaseId: string, index: unknown): string[] {
    const files = [`data/nutrition/${releaseId}/index.json`];
    const foods = index && typeof index === 'object' ? (index as { foods?: unknown }).foods : null;
    if (!Array.isArray(foods)) return files;
    const shards = new Set<string>();
    for (const food of foods) {
        const id = food && typeof food === 'object' ? (food as { foodId?: unknown }).foodId : null;
        if (typeof id === 'string' && id) shards.add(shardOf(id));
    }
    for (const shard of [...shards].sort()) files.push(`data/nutrition/${releaseId}/foods/${shard}.json`);
    return files;
}
