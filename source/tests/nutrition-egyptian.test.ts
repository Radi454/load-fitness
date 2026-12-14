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

/* The ten wrong results the coverage review found (plan §1, 11 Dec 2026).
 * Each one returned a different food from the one a person meant, which is the
 * worst failure a food log can have: the entry looks right and holds the wrong
 * numbers. The fix is in the ranking (an approved synonym is a name, a cooked
 * dish beats the raw ingredient, a two-letter word is a whole word) plus the
 * rows that were genuinely missing (crisps, fried potatoes). */

const first = async (query: string) => {
    const { index } = await catalog();
    return hits(index.foods, query, 1)[0] ?? null;
};

const ranked = async (query: string, limit = 5) => {
    const { index } = await catalog();
    return hits(index.foods, query, limit);
};

test('رغيف بلدي is the baladi loaf, not the baladi salad', async () => {
    /* «رغيف» is dropped as a quantity word, so the query is «بلدي»: the loaf
       carries it as an approved synonym and that has to beat a word inside
       «سلطة بلدي». */
    assert.equal(await first('رغيف بلدي'), BALADI);
    assert.equal(await first('بلدي'), BALADI);
});

test('فلافل leads with taameya, the fava falafel an Egyptian means', async () => {
    assert.equal(await first('فلافل'), 'eg-taameya');
    /* The chickpea falafel is still reachable, it just does not own the word. */
    assert.ok((await ranked('فلافل')).includes('usda-172455'), 'chickpea falafel should still be reachable');
    assert.equal(await first('فلافل بالحمص'), 'usda-172455');
});

test('ورق عنب leads with the stuffed dish, not the raw leaves', async () => {
    assert.equal(await first('ورق عنب'), 'eg-mahshi-waraq-enab');
    assert.ok((await ranked('ورق عنب')).includes('usda-168575'), 'raw leaves should still be reachable');
});

test('ملوخية leads with the dish, not the raw jute leaves', async () => {
    assert.equal(await first('ملوخية'), 'eg-molokhia');
    assert.ok((await ranked('ملوخية')).includes('usda-168419'), 'raw jute leaves should still be reachable');
    assert.equal(await first('ملوخية ورق نيء'), 'usda-168419');
});

test('رز أبيض is the cooked rice on the plate, not the bag', async () => {
    assert.equal(await first('رز أبيض'), 'usda-168878');
    assert.ok((await ranked('رز أبيض')).includes('usda-2512381'), 'raw rice should still be reachable');
    assert.equal(await first('رز نيء'), 'usda-2512381');
});

test('فاصوليا بيضاء leads with the stew, not the dry beans', async () => {
    assert.equal(await first('فاصوليا بيضاء'), 'eg-fasolia-beda');
    assert.ok((await ranked('فاصوليا بيضاء')).includes('usda-175202'), 'dry beans should still be reachable');
});

test('بطاطس مقلية is fried potatoes, not a bag of frozen fries', async () => {
    assert.equal(await first('بطاطس مقلية'), 'usda-169264');
    assert.notEqual(await first('بطاطس مقلية'), 'usda-168442');
});

test('لبن is whole milk, not buttermilk', async () => {
    assert.equal(await first('لبن'), 'usda-746782');
    assert.notEqual(await first('لبن'), 'usda-170874');
});

test('شيبسي is crisps, not frozen fries', async () => {
    assert.equal(await first('شيبسي'), 'usda-169677');
    assert.notEqual(await first('شيبسي'), 'usda-168442');
});

test('مش matches nothing, and never inside مشوي', async () => {
    /* «مش» is the aged cheese and there is no licensed row for it yet, so the
       honest answer is the no-match case. What must never happen is the fish:
       the old ranking found «مش» inside «مشوي» and logged grilled tilapia. */
    assert.deepEqual(await ranked('مش', 10), []);
    assert.ok(!(await ranked('مش', 20)).includes('usda-175177'), 'مش must never return grilled fish');
    /* A longer query that carries the word as a whole word must not reach the
       fish either: there is no mesh row to find yet. */
    assert.ok(!(await ranked('مش بلدي', 20)).includes('usda-175177'));
});

/* Batch two: the rows that were one licensed USDA row away (plan §1, group by
 * group). Each test does two things: the new item leads its own query, and the
 * neighbour it could have captured still leads its own. A row that fixes a miss
 * by stealing another food's query would be a new wrong result. */

const BUN = 'usda-172796';
const CROISSANT = 'usda-174987';
const CRUMBS = 'usda-174928';
const OMELET = 'usda-172185';
const JAM = 'usda-169641';
const INSTANT_COFFEE = 'usda-171893';
const CHOCOLATE = 'usda-167587';
const POPCORN = 'usda-167959';
const BISCUIT = 'usda-171867';

test('خبز برجر is the bun, and خبز is still a loaf of bread', async () => {
    assert.equal(await first('خبز برجر'), BUN);
    assert.equal(await first('عيش برجر'), BUN);
    assert.notEqual(await first('خبز'), BUN);
    assert.ok((await ranked('خبز')).includes('usda-174916'), 'خبز should still reach the pita');
});

test('كرواسون is the croissant, and فطير مشلتت is still the feteer', async () => {
    assert.equal(await first('كرواسون'), CROISSANT);
    assert.equal(await first('فطير مشلتت'), 'eg-feteer-meshaltet');
    assert.notEqual(await first('فطير مشلتت'), CROISSANT);
});

test('بقسماط is dry bread, and خبز is still the loaf', async () => {
    assert.equal(await first('بقسماط'), CRUMBS);
    assert.notEqual(await first('خبز'), CRUMBS);
});

test('أومليت is the omelette, and بيض مقلي is still the fried egg', async () => {
    assert.equal(await first('أومليت'), OMELET);
    assert.equal(await first('بيض مقلي'), 'usda-173423');
    assert.equal(await first('بيض مسلوق'), 'usda-173424');
});

test('مربى مشمش is jam, and عسل أسود is still the molasses', async () => {
    assert.equal(await first('مربى مشمش'), JAM);
    assert.equal(await first('مربى'), JAM);
    assert.equal(await first('عسل أسود'), 'usda-168820');
});

test('نسكافيه is instant coffee, and قهوة is still the brewed cup', async () => {
    assert.equal(await first('نسكافيه'), INSTANT_COFFEE);
    assert.equal(await first('قهوة'), 'usda-171890');
});

test('شوكولاتة is milk chocolate, and حلاوة طحينية is still the halawa', async () => {
    assert.equal(await first('شوكولاتة'), CHOCOLATE);
    assert.equal(await first('حلاوة طحينية'), HALAWA);
    assert.notEqual(await first('حلاوة طحينية'), CHOCOLATE);
});

test('فشار is popcorn, and شيبسي is still the crisps', async () => {
    assert.equal(await first('فشار'), POPCORN);
    assert.equal(await first('شيبسي'), 'usda-169677');
    assert.notEqual(await first('شيبسي'), POPCORN);
});

test('بسكويت is the Marie biscuit, and عيش سن is still the toast', async () => {
    assert.equal(await first('بسكويت'), BISCUIT);
    assert.equal(await first('عيش سن'), 'usda-174924');
    assert.notEqual(await first('عيش سن'), BISCUIT);
});

test('عيش سن, زبادي بلدي and فول بزيت reach their own records', async () => {
    /* Three names the coverage review called «common name not covered»: the
       record existed, the word a person types did not reach it. */
    assert.equal(await first('عيش سن'), 'usda-174924');
    assert.equal(await first('زبادي بلدي'), 'usda-171284');
    assert.equal(await first('فول بزيت'), 'eg-ful-medames');
    assert.equal(await first('فول بالزيت الحار'), 'eg-ful-medames');
    /* and the plain words still lead with their own records */
    assert.equal(await first('توست أبيض'), 'usda-174924');
    assert.equal(await first('زبادي'), 'usda-171284');
    assert.equal(await first('فول مدمس'), 'eg-ful-medames');
});

/* Batch three: the dishes that no licensed reference carries, computed from CC0
 * ingredients (plan §1, «أكل البيت والمطاعم»). Every one is an estimated recipe,
 * named with the marker, grams only: no plate weight is invented for a dish, so
 * the portion stays recorded as missing rather than guessed. Each test also holds
 * the neighbour it could have captured. */

const RICE_VERMICELLI = 'eg-rice-vermicelli';
const SAYADIYA = 'eg-sayadiya';
const HAMAM = 'eg-hamam-mahshi';
const OM_ALI = 'eg-om-ali';
const QATAYEF = 'eg-qatayef';
const LUQMET = 'eg-luqmet-el-qadi';
const FETEER_MEAT = 'eg-feteer-meat';
const MAHSHI_MIXED = 'eg-mahshi-mixed';

test('رز بالشعرية is the rice with vermicelli, and رز أبيض is still plain rice', async () => {
    assert.equal(await first('رز بالشعرية'), RICE_VERMICELLI);
    assert.equal(await first('رز أبيض'), 'usda-168878');
    assert.notEqual(await first('رز'), RICE_VERMICELLI);
});

test('صيادية is the rice with fish, and سمك بلطي is still the fish', async () => {
    assert.equal(await first('صيادية'), SAYADIYA);
    assert.equal(await first('سمك بلطي'), 'usda-175177');
});

test('حمام محشي is the stuffed pigeon, and حمام is still the meat', async () => {
    assert.equal(await first('حمام محشي'), HAMAM);
    assert.equal(await first('حمام'), 'usda-171079');
});

test('أم علي is the pudding, and رز بلبن is still the rice pudding', async () => {
    assert.equal(await first('أم علي'), OM_ALI);
    assert.equal(await first('رز بلبن'), 'eg-roz-bel-laban');
});

test('قطايف is the qatayef, and بسبوسة is still the basbousa', async () => {
    assert.equal(await first('قطايف'), QATAYEF);
    assert.equal(await first('بسبوسة'), 'eg-basbousa');
});

test('لقمة القاضي is the fried dough sweet, and قطايف is still the qatayef', async () => {
    assert.equal(await first('لقمة القاضي'), LUQMET);
    assert.equal(await first('قطايف'), QATAYEF);
});

test('فطيرة باللحمة is the meat feteer, and فطير مشلتت is still the plain feteer', async () => {
    assert.equal(await first('فطيرة باللحمة'), FETEER_MEAT);
    assert.equal(await first('فطير مشلتت'), 'eg-feteer-meshaltet');
});

test('محشي is the mixed plate, and محشي كوسة and ورق عنب keep their own records', async () => {
    assert.equal(await first('محشي'), MAHSHI_MIXED);
    assert.equal(await first('محشي كوسة'), 'eg-mahshi-kousa');
    assert.equal(await first('ورق عنب'), 'eg-mahshi-waraq-enab');
});

test('the eight new dishes are estimates, carry the marker, and claim no portion', async () => {
    const { records } = await catalog();
    for (const id of [RICE_VERMICELLI, SAYADIYA, HAMAM, OM_ALI, QATAYEF, LUQMET, FETEER_MEAT, MAHSHI_MIXED]) {
        const record = records.get(id);
        assert.ok(record, `${id} is missing from the release`);
        assert.equal(record.valueStatus, 'recipe_estimate', `${id} must be marked as an estimate`);
        assert.equal(record.source.provider, 'recipe_estimate', `${id} must say where its numbers come from`);
        assert.ok(record.names.ar.includes('وصفة تقديرية'), `${id}: the marker must be in the name`);
        assert.deepEqual(record.portions, [], `${id}: no plate weight is invented, so no portion`);
        assert.ok(record.reviewedAt, `${id}: a hand-added dish needs a review date`);
        /* grams only: the numbers are per 100 g of this recipe, nothing else */
        assert.equal(record.basis.kind, 'per_100_g');
    }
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

/* «بيض» is eggs, and only eggs. The word «أبيض»/«بيضاء» (white) carries «بيض»
   inside it, so the substring tier and the three-letter prefix tier both used to
   answer the egg query with white rice, white beans and white pita: the person
   searched for eggs and the list offered bread and rice under the egg. A query
   word may now reach a longer field word only through an inflection and only
   from four letters up (see MIN_PARTIAL_WORD in catalog/search.ts). */
test('بيض returns eggs and nothing white, bread or rice', async () => {
    const { index, records } = await catalog();
    const egg = 'usda-173424';
    assert.equal(await first('بيض مسلوق'), egg, 'بيض مسلوق must lead with the boiled egg');
    for (const query of ['بيض', 'بيضة']) {
        const found = hits(index.foods, query, 20);
        assert.ok(found.includes('usda-171287') || found.includes(egg), `«${query}» should reach an egg record`);
        for (const id of found) {
            const record = records.get(id);
            const words = buildSearchText(record.names).split(' ');
            assert.ok(
                words.some((word: string) => word === 'بيض' || word === 'بيضه'),
                `«${query}» returned ${id} (${record.names.ar}): it carries no egg word`,
            );
        }
    }
    assert.ok(hits(index.foods, 'رز أبيض', 5).includes('usda-168878'), 'رز أبيض still reaches the white rice');
    assert.ok(hits(index.foods, 'عيش أبيض', 5).includes('usda-172816'), 'عيش أبيض still reaches the white pita');
});
