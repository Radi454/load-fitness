/* The Egyptian acceptance row (plan §1 and §5).
 *
 * The catalog checks in lib/checks.mjs prove the data is well formed: the pita
 * rows kept their ids and lost the wrong synonyms, the Egyptian records exist
 * with a source and a review date. These tests prove the search behaves: a named
 * item leads its own query, a fino query never answers with pita, a brand and
 * flavour that no record carries does not quietly return a generic one, and the
 * sample the coverage number is computed from names records that exist.
 *
 * Every case reads the built catalog, so a data change that is not rebuilt, or a
 * rebuild that is not committed, fails here. */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import type { FoodSummary } from '../src/features/nutrition/contracts/foods';
import { searchIndex, buildSearchText } from '../src/features/nutrition/catalog/search';
import { normalizeText } from '../src/features/nutrition/catalog/normalize';
import { createCatalog } from '../src/features/nutrition/catalog/catalog';

/* `npm test` runs from source/. */
const sourceDir = process.cwd();
const repoDir = path.resolve(sourceDir, '..');
const outRoot = path.join(repoDir, 'data/nutrition');

const PITA = ['usda-174916', 'usda-172816'];
const HALAWA = 'usda-167996';
const TAHINI = 'usda-170189';
const FINO = 'eg-fino';
const BALADI = 'eg-baladi';
const SHAMI = 'eg-shami';

type Catalog = {
    manifest: { releaseId: string; counts: { foods: number } };
    index: { foods: FoodSummary[] };
    records: Map<string, any>;
};

let cached: Catalog | null = null;

async function catalog(): Promise<Catalog> {
    if (cached) return cached;
    const manifest = JSON.parse(await readFile(path.join(outRoot, 'manifest.json'), 'utf8'));
    const releaseDir = path.join(outRoot, manifest.releaseId);
    const index = JSON.parse(await readFile(path.join(releaseDir, 'index.json'), 'utf8'));
    const records = new Map<string, any>();
    for (const file of manifest.files.filter((entry: { path: string }) => entry.path.startsWith('foods/'))) {
        const shard = JSON.parse(await readFile(path.join(releaseDir, file.path), 'utf8'));
        for (const [id, record] of Object.entries(shard.foods)) records.set(id, record);
    }
    cached = { manifest, index, records };
    return cached;
}

const hits = (rows: readonly FoodSummary[], query: string, limit = 20) =>
    searchIndex(rows, query, limit).map((hit) => hit.row.foodId);

test('the pita records keep their ids and answer to neither فينو nor عيش بلدي', async () => {
    const { index, records } = await catalog();
    for (const id of PITA) {
        const record = records.get(id);
        assert.ok(record, `${id} is missing: a logged entry still points at it`);
        assert.equal(record.foodId, id, `${id}: the id must not change`);
        const words = buildSearchText(record.names).split(' ');
        for (const wrong of ['فينو', 'بلدي', 'baladi', 'fino']) {
            assert.ok(!words.includes(normalizeText(wrong)), `${id} still answers to «${wrong}»`);
        }
    }
    /* The repair is in the data, not only in the ranking: a logged pita entry
       renders from its own record, and that record is still the pita. */
    assert.equal(records.get('usda-174916').names.ar, 'خبز بيتا قمح كامل');
    assert.equal(records.get('usda-172816').names.ar, 'خبز بيتا أبيض');
});

test('a named item is the first result for its own query', async () => {
    const { index } = await catalog();
    const cases: Array<[string, string]> = [
        ['فينو', FINO],
        ['عيش فينو', FINO],
        ['رغيف فينو', FINO],
        ['خبز فينو', FINO],
        ['fino bread', FINO],
        ['عيش بلدي', BALADI],
        ['خبز بلدي', BALADI],
        ['عيش شامي', SHAMI],
        ['حلاوة طحينية', HALAWA],
        ['حلاوه طحينيه', HALAWA],
        ['حلاوة', HALAWA],
        ['halawa', HALAWA],
    ];
    for (const [query, expected] of cases) {
        const first = hits(index.foods, query, 1)[0] ?? null;
        assert.equal(first, expected, `«${query}» should lead with ${expected}, got ${first}`);
    }
});

test('a fino query never matches pita', async () => {
    const { index } = await catalog();
    for (const query of ['فينو', 'عيش فينو', 'رغيف فينو', 'خبز فينو', 'فينو سادة', 'fino', 'fino bread']) {
        const found = hits(index.foods, query, 20);
        assert.ok(found.includes(FINO), `«${query}» should reach ${FINO}`);
        for (const pita of PITA) {
            assert.ok(!found.includes(pita), `«${query}» returned ${pita}: pita is not fino`);
        }
    }
    /* عيش بلدي is its own bread too, and the whole-wheat pita is not it. */
    const baladi = hits(index.foods, 'عيش بلدي', 20);
    assert.equal(baladi[0], BALADI);
    for (const pita of PITA) assert.ok(!baladi.includes(pita), `«عيش بلدي» returned ${pita}`);
});

test('a brand and flavour no record carries returns no generic answer', async () => {
    const { index } = await catalog();
    /* These products exist in Egypt; this release has no label for them, so the
       honest answer is "no matching food" plus the add button, not the plain
       version of the same food wearing the brand's name. */
    for (const query of ['حلاوة البوادي سادة', 'فينو ريتش بيك', 'حلاوة طحينية بالمكسرات']) {
        assert.deepEqual(hits(index.foods, query, 10), [], `«${query}» should match nothing`);
    }
    /* The plain words still find the plain foods, so the miss is about the
       product, not about the food being absent. */
    assert.equal(hits(index.foods, 'حلاوة', 1)[0], HALAWA);
    assert.equal(hits(index.foods, 'فينو', 1)[0], FINO);
});

test('طحينة is the sesame paste and حلاوة is the sweet', async () => {
    const { index } = await catalog();
    assert.equal(hits(index.foods, 'طحينة', 1)[0], TAHINI, 'طحينة must lead with sesame paste');
    assert.equal(hits(index.foods, 'tahini', 3).includes(TAHINI), true, 'tahini must reach sesame paste');
    assert.equal(hits(index.foods, 'حلاوة', 1)[0], HALAWA, 'حلاوة must lead with the halawa');
    const tahina = hits(index.foods, 'طحينة', 20);
    assert.ok(tahina.indexOf(HALAWA) === -1 || tahina.indexOf(HALAWA) > tahina.indexOf(TAHINI),
        'the halawa must not outrank the sesame paste for طحينة');
    const halawa = hits(index.foods, 'حلاوة طحينية', 20);
    assert.ok(halawa.indexOf(TAHINI) === -1, 'حلاوة طحينية must not return plain tahini as a match');
});

test('the coverage sample names records that exist, and the named items all hit', async () => {
    const { index } = await catalog();
    const sample = JSON.parse(await readFile(path.join(sourceDir, 'scripts/nutrition/data/sample-queries.json'), 'utf8'));
    const known = new Set(index.foods.map((row) => row.foodId));

    for (const item of sample.queries) {
        for (const id of item.expect ?? []) {
            assert.ok(known.has(id), `sample query «${item.q}» expects ${id}, which is not in the release`);
        }
        /* The reference answer for a bread word is never a pita row. */
        const words = (item.q ?? '').split(/\s+/);
        const breadWord = words.some((word: string) => ['فينو', 'بلدي', 'fino', 'baladi'].includes(normalizeText(word)));
        if (breadWord) {
            for (const pita of PITA) {
                assert.ok(!(item.expect ?? []).includes(pita), `sample query «${item.q}» still accepts ${pita}`);
            }
        }
    }

    let answerable = 0;
    let found = 0;
    for (const item of sample.queries) {
        const expected = new Set(item.expect ?? []);
        if (!expected.size) continue;
        answerable += 1;
        const got = hits(index.foods, item.q, 5);
        if (got.some((id) => expected.has(id))) found += 1;
        else assert.fail(`sample query «${item.q}» found none of ${[...expected].join(', ')}`);
    }
    assert.ok(answerable > 0, 'the sample has no answerable query');
    assert.equal(found, answerable, `${found}/${answerable} answerable sample queries hit`);
});

test('a search after the first load makes no network call', async () => {
    const { manifest } = await catalog();
    const cache = new Map<string, string>();
    const storage = {
        getItem: (key: string) => (cache.has(key) ? cache.get(key)! : null),
        setItem: (key: string, value: string) => { cache.set(key, value); },
        removeItem: (key: string) => { cache.delete(key); },
        key: (index: number) => [...cache.keys()][index] ?? null,
        get length() { return cache.size; },
    };
    const fetched: string[] = [];
    const fetchImpl = async (url: string) => {
        fetched.push(url);
        const file = path.join(outRoot, url.replace(/^.*?data\/nutrition\//, ''));
        return { ok: true, status: 200, json: async () => JSON.parse(await readFile(file, 'utf8')) };
    };
    const reader = createCatalog({ baseUrl: 'data/nutrition/', fetchImpl, storage });

    assert.equal(await reader.release(), manifest.releaseId);
    const first = await reader.search('فينو', 5);
    assert.equal(first[0]?.foodId, FINO, 'the first search should lead with fino');
    const afterFirst = fetched.length;
    assert.ok(afterFirst > 0, 'the first load should fetch the manifest and the index');

    for (const query of ['حلاوة طحينية', 'عيش بلدي', 'طحينة', 'فينو']) {
        await reader.search(query, 5);
    }
    assert.equal(fetched.length, afterFirst, `searching again fetched ${fetched.slice(afterFirst).join(', ')}`);
    assert.ok(cache.size > 0, 'the release should be cached for the next start');
});
