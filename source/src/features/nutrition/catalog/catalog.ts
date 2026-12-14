/* The catalog reader: a small name index first, food details on demand.
 *
 * The app never imports the catalog. It calls createCatalog() with the URL the
 * data files are served from, asks search() for a few names, and asks get() for
 * one food when the person opens it. That keeps the whole catalog out of the
 * main JavaScript bundle (plan §3) and out of the first paint.
 *
 * Cache. Every entry is keyed by the release id from the manifest, so a new
 * release never reads an old file: bump the release, the old keys are pruned on
 * the first load and the new files are fetched once. Storage is any
 * localStorage-shaped object; pass null to keep everything in memory (tests, or
 * a browser that refuses storage). A failed fetch is never cached.
 *
 * Revision. A logged entry freezes its own snapshot (contracts/log.ts), so the
 * catalog only carries the current revision of each food. get(id, revision) for
 * an older revision returns null rather than a record that would be a lie. */

import type { FoodRevision, FoodSummary, Preparation } from '../contracts/foods';
import { CatalogError, assertCatalogManifest } from './manifest';
import type { CatalogManifest } from './manifest';
import { searchIndex } from './search';
import type { ScoredHit } from './search';
import { shardOf } from './shard';

export type FetchLike = (url: string) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

/** The slice of Storage the reader needs. localStorage satisfies it. */
export type CatalogStorage = {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
    removeItem(key: string): void;
    key(index: number): string | null;
    readonly length: number;
};

export type CatalogOptions = {
    /** Where manifest.json and the release folders are served from, with a
     *  trailing slash. e.g. 'data/nutrition/'. */
    baseUrl: string;
    fetchImpl?: FetchLike;
    storage?: CatalogStorage | null;
    /** Optional: refuse a manifest whose releaseId is not this one. */
    releaseId?: string;
};

export type CatalogIndex = { releaseId: string; count: number; foods: FoodSummary[] };

export type Catalog = {
    /** The release this catalog is serving, once the manifest is loaded. */
    release(): Promise<string>;
    manifest(): Promise<CatalogManifest>;
    /** The loaded name index, for the search screen. */
    index(): Promise<FoodSummary[]>;
    search(query: string, limit?: number, preparation?: Preparation | 'any'): Promise<FoodSummary[]>;
    searchWithScores(query: string, limit?: number, preparation?: Preparation | 'any'): Promise<ScoredHit[]>;
    get(foodId: string, revision?: number): Promise<FoodRevision | null>;
    /** Warm the shards for these foods (e.g. a saved meal being reopened). */
    preload(foodIds: readonly string[]): Promise<void>;
    /** Drop every cached file for every release. */
    clear(): Promise<void>;
};

const NAMESPACE = 'load.nutrition.catalog.';

function joinUrl(base: string, path: string): string {
    return `${base.endsWith('/') ? base : `${base}/`}${path}`;
}

function isIndex(value: unknown): value is CatalogIndex {
    if (!value || typeof value !== 'object') return false;
    const index = value as Record<string, unknown>;
    if (typeof index.releaseId !== 'string' || !Array.isArray(index.foods)) return false;
    return index.foods.every((row) => {
        const r = row as Record<string, unknown>;
        return !!r && typeof r.foodId === 'string' && typeof r.searchText === 'string';
    });
}

function isShard(value: unknown): value is { releaseId: string; foods: Record<string, FoodRevision> } {
    if (!value || typeof value !== 'object') return false;
    const shard = value as Record<string, unknown>;
    return typeof shard.releaseId === 'string' && !!shard.foods && typeof shard.foods === 'object';
}

export function createCatalog(options: CatalogOptions): Catalog {
    const baseUrl = options.baseUrl;
    const storage = options.storage === undefined ? null : options.storage;
    const fetchImpl: FetchLike = options.fetchImpl ?? ((url) => fetch(url));

    const memory = new Map<string, unknown>();
    let manifestPromise: Promise<CatalogManifest> | null = null;
    let indexPromise: Promise<FoodSummary[]> | null = null;
    const shardPromises = new Map<string, Promise<Record<string, FoodRevision>>>();
    let pruned = false;

    function cacheKey(release: string, path: string): string {
        return `${NAMESPACE}${release}.${path}`;
    }

    function readCache<T>(key: string): T | null {
        if (memory.has(key)) return memory.get(key) as T;
        if (!storage) return null;
        try {
            const raw = storage.getItem(key);
            if (!raw) return null;
            const parsed = JSON.parse(raw) as T;
            memory.set(key, parsed);
            return parsed;
        } catch {
            return null; // a corrupt or over-quota entry is a cache miss, not an error
        }
    }

    /** Drops one entry from memory and from storage. A cached file that is not what
     *  it claims to be is not evidence of anything: keeping it means every later load
     *  reads the same wrong bytes. */
    function forget(key: string): void {
        memory.delete(key);
        if (!storage) return;
        try {
            storage.removeItem(key);
        } catch {
            /* ignore: a storage that refuses the removal still loses the memory copy */
        }
    }

    /**
     * Reads a cached file only if it still says what it must. A cached copy that is
     * malformed, or that belongs to a release other than the one the manifest names,
     * is dropped and read as a miss, so the next load fetches it again.
     *
     * Before this, only a JSON parse error was a miss: a cached file with the right
     * shape and the wrong release threw on every load and was never replaced, which
     * is a cache that cannot recover without the person clearing their storage.
     */
    function readVerified<T>(key: string, accept: (value: unknown) => boolean): T | null {
        const cached = readCache<unknown>(key);
        if (cached === null || cached === undefined) return null;
        if (accept(cached)) return cached as T;
        forget(key);
        return null;
    }

    function writeCache(key: string, value: unknown): void {
        memory.set(key, value);
        if (!storage) return;
        try {
            storage.setItem(key, JSON.stringify(value));
        } catch {
            /* Quota or private mode: the memory copy still serves this session. */
        }
    }

    /** Remove every entry from another release, once per session. */
    function pruneOtherReleases(release: string): void {
        if (pruned || !storage) return;
        pruned = true;
        const keep = `${NAMESPACE}${release}.`;
        const stale: string[] = [];
        for (let i = 0; i < storage.length; i += 1) {
            const key = storage.key(i);
            if (key && key.startsWith(NAMESPACE) && !key.startsWith(keep)) stale.push(key);
        }
        for (const key of stale) {
            try {
                storage.removeItem(key);
            } catch {
                /* ignore */
            }
        }
    }

    async function fetchJson(url: string): Promise<unknown> {
        let response;
        try {
            response = await fetchImpl(url);
        } catch (error) {
            throw new CatalogError(`catalog: could not reach ${url}: ${(error as Error).message}`);
        }
        if (!response.ok) throw new CatalogError(`catalog: ${url} returned ${response.status}`);
        return response.json();
    }

    async function loadManifest(): Promise<CatalogManifest> {
        if (!manifestPromise) {
            manifestPromise = (async () => {
                const url = joinUrl(baseUrl, 'manifest.json');
                const cached = readVerified<CatalogManifest>(cacheKey('manifest', 'manifest.json'), (value) => {
                    try {
                        assertCatalogManifest(value);
                        return true;
                    } catch {
                        return false;
                    }
                });
                const raw = cached ?? (await fetchJson(url));
                const manifest = assertCatalogManifest(raw);
                if (options.releaseId && manifest.releaseId !== options.releaseId) {
                    throw new CatalogError(`catalog: serving release ${manifest.releaseId}, expected ${options.releaseId}`);
                }
                if (!cached) writeCache(cacheKey(manifest.releaseId, 'manifest.json'), manifest);
                pruneOtherReleases(manifest.releaseId);
                return manifest;
            })().catch((error) => {
                manifestPromise = null; // let the next call retry
                throw error;
            });
        }
        return manifestPromise;
    }

    async function loadIndex(): Promise<FoodSummary[]> {
        if (!indexPromise) {
            indexPromise = (async () => {
                const manifest = await loadManifest();
                const path = `${manifest.releaseId}/index.json`;
                const cached = readVerified<CatalogIndex>(
                    cacheKey(manifest.releaseId, 'index.json'),
                    (value) => isIndex(value) && value.releaseId === manifest.releaseId,
                );
                const raw = cached ?? (await fetchJson(joinUrl(baseUrl, path)));
                if (!isIndex(raw)) throw new CatalogError(`catalog: ${path} is not a name index`);
                if (raw.releaseId !== manifest.releaseId) {
                    throw new CatalogError(`catalog: ${path} is from release ${raw.releaseId}, manifest says ${manifest.releaseId}`);
                }
                if (!cached) writeCache(cacheKey(manifest.releaseId, 'index.json'), raw);
                return raw.foods;
            })().catch((error) => {
                indexPromise = null;
                throw error;
            });
        }
        return indexPromise;
    }

    async function loadShard(foodId: string): Promise<Record<string, FoodRevision>> {
        const manifest = await loadManifest();
        const shard = shardOf(foodId);
        const existing = shardPromises.get(shard);
        if (existing) return existing;
        const path = `${manifest.releaseId}/foods/${shard}.json`;
        const promise = (async () => {
            const cached = readVerified<{ releaseId: string; foods: Record<string, FoodRevision> }>(
                cacheKey(manifest.releaseId, `foods/${shard}.json`),
                (value) => isShard(value) && value.releaseId === manifest.releaseId,
            );
            const raw = cached ?? (await fetchJson(joinUrl(baseUrl, path)));
            if (!isShard(raw)) throw new CatalogError(`catalog: ${path} is not a detail shard`);
            if (raw.releaseId !== manifest.releaseId) {
                throw new CatalogError(`catalog: ${path} is from release ${raw.releaseId}, manifest says ${manifest.releaseId}`);
            }
            if (!cached) writeCache(cacheKey(manifest.releaseId, `foods/${shard}.json`), raw);
            return raw.foods;
        })().catch((error) => {
            shardPromises.delete(shard);
            throw error;
        });
        shardPromises.set(shard, promise);
        return promise;
    }

    return {
        async release() {
            return (await loadManifest()).releaseId;
        },
        manifest: loadManifest,
        index: loadIndex,
        async searchWithScores(query, limit = 20, preparation = 'any') {
            const rows = await loadIndex();
            return searchIndex(rows, query, limit, { preparation });
        },
        async search(query, limit = 20, preparation = 'any') {
            const hits = await this.searchWithScores(query, limit, preparation);
            return hits.map((hit) => hit.row);
        },
        async get(foodId, revision) {
            if (!foodId) return null;
            const foods = await loadShard(foodId);
            const record = foods[foodId];
            if (!record) return null;
            if (revision !== undefined && record.revision !== revision) return null;
            return record;
        },
        async preload(foodIds) {
            const seen = new Set<string>();
            await Promise.all(foodIds.map(async (id) => {
                const shard = shardOf(id);
                if (seen.has(shard)) return;
                seen.add(shard);
                await loadShard(id);
            }));
        },
        async clear() {
            memory.clear();
            shardPromises.clear();
            manifestPromise = null;
            indexPromise = null;
            pruned = false;
            if (!storage) return;
            const stale: string[] = [];
            for (let i = 0; i < storage.length; i += 1) {
                const key = storage.key(i);
                if (key && key.startsWith(NAMESPACE)) stale.push(key);
            }
            for (const key of stale) {
                try {
                    storage.removeItem(key);
                } catch {
                    /* ignore */
                }
            }
        },
    };
}
