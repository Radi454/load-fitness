import test from 'node:test';
import assert from 'node:assert/strict';
import { createCatalog } from '../src/features/nutrition/catalog/catalog';
import { shardOf } from '../src/features/nutrition/catalog/shard';

/* A cached catalog file is read back only if it still says what it must.
 *
 * The reader caches the manifest, the name index and each shard in localStorage.
 * Only a JSON parse error used to be a miss: a cached file with the right shape and
 * the wrong release threw on every load and was never replaced, so one bad entry
 * made the food log unreachable until the person cleared their storage by hand.
 * These tests put exactly that entry in the cache and require the reader to drop it
 * and fetch the real one.
 */

const RELEASE = '2026.12.8';
const NAMESPACE = 'load.nutrition.catalog.';

const manifest = {
    schemaVersion: 1,
    releaseId: RELEASE,
    catalogVersion: 1,
    builtAt: '2026-12-11T00:00:00.000Z',
    builder: { name: 'test', node: '22', command: 'test' },
    sources: [{
        provider: 'usda_sr_legacy', title: 'test', datasetVersion: '2018-04', releasedAt: '2018-04-01',
        url: 'https://example.test/a.zip', downloadFile: 'a.zip', format: 'csv', sha256: 'a'.repeat(64), bytes: 1,
        license: 'CC0-1.0', licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/', attribution: 'test',
        nutrientFields: [], foodCount: 1, reviewedAt: '2026-12-11', reconciliation: { absent: [], renamed: [] },
    }],
    recipeBook: { id: 'eg-recipes', version: '3', reviewedAt: '2026-12-11', license: 'CC0-1.0', basis: 'test', count: 0 },
    densities: [],
    counts: { foods: 1, byProvider: {}, byPreparation: {}, byValueStatus: {}, byBasis: {}, withDensity: 0, withPortionWeight: 0, gramsOnly: 1 },
    reconciliation: { checked: 0, absent: [], conflicts: [], renamed: [] },
    coverage: { sampleSize: 0, top5HitRate: 0, anyHitRate: 0, missing: [] },
    files: [],
};

const index = {
    releaseId: RELEASE,
    count: 1,
    foods: [{ foodId: 'usda-1', revision: 1, name: { en: 'Rice', ar: 'رز' }, preparation: 'cooked', valueStatus: 'analyzed', aliases: [], searchText: 'rice رز' }],
};

const record = {
    foodId: 'usda-1',
    revision: 1,
    names: { en: 'Rice', ar: 'رز', aliases: [] },
    preparation: 'cooked',
    valueStatus: 'analyzed',
    basis: { kind: 'per_100_g' },
    nutrients: { energyKcal: 130 },
    portions: [],
    source: { provider: 'usda_sr_legacy', recordId: '1', license: 'CC0-1.0', title: 'test', url: 'https://example.test', datasetVersion: '2018-04' },
    reviewedAt: '2026-12-11',
};

const shard = { releaseId: RELEASE, foods: { 'usda-1': record } };

function fakeStorage(seed: Record<string, unknown> = {}) {
    const cache = new Map<string, string>();
    for (const [key, value] of Object.entries(seed)) cache.set(key, JSON.stringify(value));
    return {
        cache,
        getItem: (key: string) => (cache.has(key) ? (cache.get(key) as string) : null),
        setItem: (key: string, value: string) => { cache.set(key, value); },
        removeItem: (key: string) => { cache.delete(key); },
        key: (i: number) => [...cache.keys()][i] ?? null,
        get length() { return cache.size; },
    };
}

function fakeFetch() {
    const asked: string[] = [];
    const fetchImpl = async (url: string) => {
        asked.push(url);
        const value = url.endsWith('manifest.json') ? manifest
            : url.endsWith('index.json') ? index
                : shard;
        return { ok: true, status: 200, json: async () => value };
    };
    return { fetchImpl, asked };
}

test('a cached index from another release is dropped and fetched again', async () => {
    const storage = fakeStorage({
        [`${NAMESPACE}${RELEASE}.index.json`]: { releaseId: '2026.12.1', count: 1, foods: index.foods },
    });
    const { fetchImpl, asked } = fakeFetch();
    const catalog = createCatalog({ baseUrl: 'data/nutrition/', fetchImpl, storage });

    const rows = await catalog.index();
    assert.equal(rows.length, 1, 'the index is usable');
    assert.ok(asked.some((url) => url.endsWith('index.json')), 'the wrong entry was replaced by a fetch');
    assert.equal(
        JSON.parse(storage.cache.get(`${NAMESPACE}${RELEASE}.index.json`) as string).releaseId,
        RELEASE,
        'the cache now holds the release the manifest names',
    );
});

test('a cached shard from another release is dropped and fetched again', async () => {
    const storage = fakeStorage({
        [`${NAMESPACE}${RELEASE}.foods/${shardOf('usda-1')}.json`]: { releaseId: '2026.12.1', foods: { 'usda-1': { ...record, nutrients: { energyKcal: 999 } } } },
    });
    const { fetchImpl, asked } = fakeFetch();
    const catalog = createCatalog({ baseUrl: 'data/nutrition/', fetchImpl, storage });

    const food = await catalog.get('usda-1');
    assert.equal(food?.nutrients.energyKcal, 130, 'the values served are the release\'s own, not the stale cache');
    assert.ok(asked.some((url) => url.includes('/foods/')), 'the wrong entry was replaced by a fetch');
});

test('a cached manifest that is not a manifest is dropped and fetched again', async () => {
    const storage = fakeStorage({ [`${NAMESPACE}manifest.manifest.json`]: { releaseId: 42 } });
    const { fetchImpl, asked } = fakeFetch();
    const catalog = createCatalog({ baseUrl: 'data/nutrition/', fetchImpl, storage });

    assert.equal(await catalog.release(), RELEASE);
    assert.ok(asked.some((url) => url.endsWith('manifest.json')), 'the malformed entry was replaced by a fetch');
});

test('a good cached entry is still used without a fetch', async () => {
    const storage = fakeStorage({
        [`${NAMESPACE}manifest.manifest.json`]: manifest,
        [`${NAMESPACE}${RELEASE}.index.json`]: index,
        [`${NAMESPACE}${RELEASE}.foods/${shardOf('usda-1')}.json`]: shard,
    });
    const { fetchImpl, asked } = fakeFetch();
    const catalog = createCatalog({ baseUrl: 'data/nutrition/', fetchImpl, storage });

    assert.equal((await catalog.index()).length, 1);
    assert.equal((await catalog.get('usda-1'))?.revision, 1);
    assert.deepEqual(asked, [], 'nothing was fetched: the cache answered');
});
