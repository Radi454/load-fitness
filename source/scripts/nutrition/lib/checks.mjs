/* The catalog checks, as a function, so both verify.mjs and the unit tests run
 * exactly these and nothing else.
 *
 * runChecks({ outRoot, bridge }) returns a list of failure strings (empty when
 * everything passes). It never prints and never exits: the caller decides. */

import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';

const sha256 = (text) => createHash('sha256').update(text).digest('hex');
const close = (a, b, epsilon = 1e-9) => Math.abs(a - b) <= epsilon * Math.max(1, Math.abs(a), Math.abs(b));

async function readJson(file) {
    return JSON.parse(await readFile(file, 'utf8'));
}

export async function runChecks({ outRoot, bridge }) {
    const failures = [];
    const check = (condition, message) => { if (!condition) failures.push(message); };

    const { NUTRIENTS, NUTRIENT_IDS, assertCatalogManifest, normalizeText, searchIndex, shardOf, createCatalog,
        scaleNutrients, resolveQuantity, buildSearchText } = bridge;

    const manifestPath = path.join(outRoot, 'manifest.json');
    if (!existsSync(manifestPath)) return [`no manifest at ${manifestPath}: run build.mjs first`];
    const rawManifest = await readJson(manifestPath);
    let manifest;
    try {
        manifest = assertCatalogManifest(rawManifest);
    } catch (error) {
        return [`manifest invalid: ${error.message}`];
    }
    const releaseDir = path.join(outRoot, manifest.releaseId);

    /* 1. Every listed file is present and unchanged. */
    for (const file of manifest.files) {
        const full = path.join(releaseDir, file.path);
        if (!existsSync(full)) { failures.push(`missing file ${file.path}`); continue; }
        const text = await readFile(full, 'utf8');
        check(sha256(text) === file.sha256, `${file.path}: sha256 differs from the manifest`);
        check(Buffer.byteLength(text) === file.bytes, `${file.path}: size differs from the manifest`);
    }

    /* 2. The index and the shards agree. */
    const index = await readJson(path.join(releaseDir, 'index.json'));
    check(index.releaseId === manifest.releaseId, 'index.json is from another release');
    check(index.count === index.foods.length, 'index count does not match its rows');
    check(index.foods.length === manifest.counts.foods, `index has ${index.foods.length} rows, manifest says ${manifest.counts.foods}`);

    const records = new Map();
    const shardFiles = manifest.files.filter((file) => file.path.startsWith('foods/'));
    for (const file of shardFiles) {
        const shard = await readJson(path.join(releaseDir, file.path));
        check(shard.releaseId === manifest.releaseId, `${file.path} is from another release`);
        const expectedShard = path.basename(file.path, '.json');
        for (const [foodId, record] of Object.entries(shard.foods)) {
            check(record.foodId === foodId, `${foodId}: record key and foodId disagree`);
            check(shardOf(foodId) === expectedShard, `${foodId} sits in shard ${expectedShard}, hashes to ${shardOf(foodId)}`);
            records.set(foodId, record);
        }
    }
    for (const row of index.foods) {
        check(records.has(row.foodId), `${row.foodId} is in the index but in no shard`);
        const record = records.get(row.foodId);
        if (!record) continue;
        check(record.revision === row.revision, `${row.foodId}: index revision differs from the record`);
        check(record.preparation === row.preparation, `${row.foodId}: index preparation differs`);
        check(record.valueStatus === row.valueStatus, `${row.foodId}: index value status differs`);
        /* The ranking scores an approved synonym as a name, so the index row has
           to carry the record's synonyms. A build that drops them silently makes
           «بلدي» land on the salad again. */
        check(
            JSON.stringify(row.aliases ?? []) === JSON.stringify(record.names.aliases ?? []),
            `${row.foodId}: the index does not carry the record's synonyms`,
        );
    }
    check(records.size === index.foods.length, `${records.size} records for ${index.foods.length} index rows`);

    /* 3. Contract invariants, per record. */
    for (const record of records.values()) {
        const where = record.foodId;
        check(record.basis && ['per_100_g', 'per_100_ml'].includes(record.basis.kind), `${where}: bad basis ${record.basis?.kind}`);
        const per100ml = record.basis?.kind === 'per_100_ml';
        check(typeof record.revision === 'number' && record.revision >= 1, `${where}: bad revision`);
        check(record.names.en.length > 0, `${where}: empty English name`);
        check(record.source && record.source.provider && record.source.recordId, `${where}: source incomplete`);
        check(record.source.license.length > 0, `${where}: no licence`);
        check(['analyzed', 'label', 'recipe_estimate', 'manual'].includes(record.valueStatus), `${where}: bad value status`);
        check(['raw', 'cooked', 'unspecified'].includes(record.preparation), `${where}: bad preparation`);
        for (const [id, value] of Object.entries(record.nutrients)) {
            check(NUTRIENT_IDS.includes(id), `${where}: unknown nutrient ${id}`);
            check(value === null || Number.isFinite(value), `${where}: ${id} is ${value}`);
            check(value === null || value >= 0, `${where}: ${id} is negative`);
        }
        check(
            per100ml
                ? Boolean(record.density) && record.density.gramsPerMl > 0 && typeof record.density.source === 'string' && record.density.source.length > 0
                : record.density === undefined,
            per100ml
                ? `${where}: a per_100_ml record needs a positive density with its own source`
                : `${where}: a density was recorded without a documented source`,
        );
        const seenPortionIds = new Set();
        for (const portion of record.portions) {
            check(typeof portion.amount === 'number' && portion.amount > 0, `${where}: portion ${portion.id} has no documented amount`);
            check(portion.unit === (per100ml ? 'ml' : 'g'), `${where}: portion ${portion.id} is in ${portion.unit}, the basis is ${per100ml ? 'ml' : 'g'}`);
            check(['usda', 'label', 'recipe', 'user'].includes(portion.source), `${where}: portion ${portion.id} has no source`);
            check(!seenPortionIds.has(portion.id), `${where}: duplicate portion id ${portion.id}`);
            seenPortionIds.add(portion.id);
            check(typeof portion.label.en === 'string' && portion.label.en.length > 0, `${where}: portion ${portion.id} has no label`);
        }
        if (per100ml) {
            check(record.portions.length > 0, `${where}: a per_100_ml food needs at least one documented volume portion`);
        }
        if (record.valueStatus === 'recipe_estimate' && record.source.provider === 'recipe_estimate') {
            check(record.reviewedAt, `${where}: a hand-added dish needs a review date`);
            check(record.names.ar, `${where}: a hand-added dish needs an Arabic name`);
        }
    }

    /* 3b. The volume path, on real catalog data. The plan's acceptance case is
       250 ml of a per-100 ml food; it has to work off a shipped record, not a
       fixture, and a gram entry on the same food has to cross through that
       record's own density. A solid food must refuse millilitres. */
    const volumeRecords = [...records.values()].filter((record) => record.basis?.kind === 'per_100_ml');
    check(volumeRecords.length > 0, 'no per_100_ml food in the release: a 250 ml entry cannot be logged from real data');
    for (const record of volumeRecords) {
        const where = record.foodId;
        const resolved = resolveQuantity(record, { amount: 250, unit: 'ml' });
        check(resolved.unit === 'ml' && Math.abs(resolved.amount - 250) < 1e-9, `${where}: 250 ml resolved to ${resolved.amount} ${resolved.unit}`);
        const scaled = scaleNutrients(record.nutrients, 100, resolved.amount);
        for (const id of NUTRIENT_IDS) {
            const base = record.nutrients[id];
            const expected = base === null || base === undefined ? null : base * 2.5;
            if (expected === null) check(scaled[id] === null, `${where}: ${id} should stay unknown at 250 ml`);
            else check(scaled[id] !== null && close(scaled[id], expected, 1e-9), `${where}: ${id} at 250 ml is ${scaled[id]}, expected ${expected}`);
        }
        const byGram = resolveQuantity(record, { amount: 250, unit: 'g' });
        check(
            byGram.unit === 'ml' && close(byGram.amount, 250 / record.density.gramsPerMl, 1e-9),
            `${where}: 250 g resolved to ${byGram.amount} ml, expected ${250 / record.density.gramsPerMl}`,
        );
        const portion = record.portions[0];
        const byPortion = resolveQuantity(record, { amount: 1, unit: 'portion', portionId: portion.id });
        check(close(byPortion.amount, portion.amount, 1e-9), `${where}: portion ${portion.id} resolved to ${byPortion.amount} ml, expected ${portion.amount}`);
    }
    const solidRecord = records.get('usda-168878');
    if (solidRecord) {
        let threw = false;
        try { resolveQuantity(solidRecord, { amount: 250, unit: 'ml' }); } catch { threw = true; }
        check(threw, 'a per_100_g food accepted 250 ml without a density');
    }
    const densityRows = manifest.densities ?? [];
    check(densityRows.length === volumeRecords.length, `${densityRows.length} densities in the manifest for ${volumeRecords.length} per_100_ml records`);
    for (const row of densityRows) {
        const record = records.get(row.foodId);
        check(Boolean(record?.density), `${row.foodId}: manifest lists a density the record does not carry`);
        if (record?.density) {
            check(record.density.gramsPerMl === row.gramsPerMl, `${row.foodId}: manifest density differs from the record`);
            check(record.density.source === row.source, `${row.foodId}: manifest density source differs from the record`);
        }
    }
    check(
        (manifest.counts.byBasis?.per_100_ml ?? 0) === volumeRecords.length,
        `manifest says ${manifest.counts.byBasis?.per_100_ml} per_100_ml foods, the shards hold ${volumeRecords.length}`,
    );

    /* 4. Every recipe recomputes from its ingredients. */
    const recipeReportPath = path.join(releaseDir, 'reports/recipes.json');
    if (existsSync(recipeReportPath)) {
        const report = await readJson(recipeReportPath);
        for (const recipe of report.recipes) {
            const record = records.get(recipe.foodId);
            if (!record) { failures.push(`recipe ${recipe.foodId} has no record`); continue; }
            const totals = {};
            let weight = 0;
            for (const ingredient of recipe.ingredients) {
                const food = records.get(ingredient.foodId);
                if (!food) { failures.push(`${recipe.foodId}: ingredient ${ingredient.foodId} is not in the catalog`); continue; }
                weight += ingredient.grams;
                /* A recipe is weighed in grams, so a per-100 ml ingredient contributes
                   its per-100 g value through its own density. */
                const scale = food.basis?.kind === 'per_100_ml'
                    ? (food.density ? 1 / food.density.gramsPerMl : null)
                    : 1;
                if (scale === null) { failures.push(`${recipe.foodId}: ingredient ${ingredient.foodId} is per 100 ml with no density`); continue; }
                for (const id of NUTRIENT_IDS) {
                    const value = food.nutrients[id];
                    if (value === null || value === undefined) continue;
                    totals[id] = (totals[id] ?? 0) + (value * scale * ingredient.grams) / 100;
                }
            }
            check(Math.abs(weight - recipe.totalWeightGrams) < 1e-9, `${recipe.foodId}: ingredient weights do not add up`);
            for (const id of NUTRIENT_IDS) {
                const expected = totals[id] === undefined ? null : (totals[id] / weight) * 100;
                const actual = record.nutrients[id] ?? null;
                if (expected === null) check(actual === null, `${recipe.foodId}: ${id} should be null`);
                else check(actual !== null && close(actual, expected, 1e-9), `${recipe.foodId}: ${id} is ${actual}, recomputes to ${expected}`);
            }
            check(record.portions.length === 0, `${recipe.foodId}: a computed recipe must not claim a documented portion`);
        }
    }

    /* 5. Normalisation and ranking, on the real index. */
    const norm = normalizeText;
    const pairs = [
        ['بَيْض', 'بيض', 'tashkeel'],
        ['بيـــض', 'بيض', 'tatweel'],
        ['أرز', 'ارز', 'alef hamza'],
        ['إبراهيم', 'ابراهيم', 'alef hamza below'],
        ['آيس كريم', 'ايس كريم', 'alef madda'],
        ['طعميه', 'طعمية', 'teh marbuta'],
        ['شاى', 'شاي', 'alef maqsura'],
        ['١٠٠ جرام', '100 جرام', 'Arabic-Indic digits'],
        ['۱۰۰', '100', 'extended Arabic-Indic digits'],
        ['KOSHHARI', 'koshhari', 'Latin case'],
    ];
    for (const [input, expected, label] of pairs) {
        check(norm(input) === norm(expected), `normalise: ${label} (${input} -> ${norm(input)}, expected ${norm(expected)})`);
    }
    check(norm('رز  أبيض') === 'رز ابيض', 'normalise: repeated spaces');
    check(norm('رز، أبيض!') === 'رز ابيض', 'normalise: punctuation');

    const ranked = (query, limit = 5) => searchIndex(index.foods, query, limit).map((hit) => hit.row);
    const firstId = (query) => ranked(query, 1)[0]?.foodId ?? null;

    const rawRice = 'usda-2512381';
    const cookedRice = 'usda-168878';
    check(ranked('رز نيء').every((row) => row.foodId !== cookedRice), 'search: رز نيء must not return cooked rice');
    check(ranked('رز مطبوخ').every((row) => row.foodId !== rawRice), 'search: رز مطبوخ must not return raw rice');
    check(firstId('رز مطبوخ') === cookedRice, `search: رز مطبوخ should lead with cooked rice, got ${firstId('رز مطبوخ')}`);
    check(firstId('رز نيء') === rawRice, `search: رز نيء should lead with raw rice, got ${firstId('رز نيء')}`);
    check(firstId('كشري') === 'eg-koshari', `search: كشري should lead with the koshari recipe, got ${firstId('كشري')}`);
    check(firstId('عيش') !== null, 'search: عيش returns nothing');
    check(ranked('عيش', 5).some((row) => row.name.ar?.includes('عيش') || row.name.ar?.includes('خبز')), 'search: عيش should reach a bread');
    check(searchIndex(index.foods, 'رز', 3).length === 3, 'search: the limit is not respected');
    check(
        ranked('١٠٠ جرام شوفان', 3).some((row) => row.foodId === 'usda-173904' || row.foodId === 'usda-173905'),
        'search: a typed quantity must not hide the food',
    );
    check(searchIndex(index.foods, '', 5).length === 0, 'search: an empty query returns rows');
    check(searchIndex(index.foods, 'ززززز', 5).length === 0, 'search: a nonsense query returns rows');

    /* 5b. The Egyptian records and the repaired synonyms (plan §1).
        The pita rows keep the ids a logged entry already points at and lose the
        bread words that never belonged to them; each Egyptian item is its own
        record, with its own source, its own review date and, when its numbers are
        an estimate, the marker that says so. */
    const pita = [
        ['usda-174916', 'whole-wheat pita'],
        ['usda-172816', 'white pita'],
    ];
    for (const [id, label] of pita) {
        const record = records.get(id);
        check(Boolean(record), `the ${label} record (${id}) is gone: a logged entry points at it`);
        if (!record) continue;
        const words = buildSearchText(record.names).split(' ');
        for (const word of ['فينو', 'بلدي', 'baladi', 'fino']) {
            check(!words.includes(normalizeText(word)), `${id}: the ${label} still answers to «${word}»`);
        }
    }

    const egyptian = [
        { id: 'usda-167996', status: 'analyzed', provider: 'usda_sr_legacy', word: 'حلاوة', portioned: true },
        { id: 'eg-fino', status: 'recipe_estimate', provider: 'recipe_estimate', word: 'فينو', portioned: false },
        { id: 'eg-baladi', status: 'recipe_estimate', provider: 'recipe_estimate', word: 'بلدي', portioned: false },
        { id: 'eg-shami', status: 'recipe_estimate', provider: 'recipe_estimate', word: 'شامي', portioned: false },
    ];
    for (const want of egyptian) {
        const record = records.get(want.id);
        check(Boolean(record), `${want.id} is missing from the release`);
        if (!record) continue;
        check(record.valueStatus === want.status, `${want.id}: value status is ${record.valueStatus}, expected ${want.status}`);
        check(record.source.provider === want.provider, `${want.id}: provider is ${record.source.provider}, expected ${want.provider}`);
        check(Boolean(record.names.ar && record.names.ar.includes(want.word)), `${want.id}: the Arabic name does not name the food`);
        check(Boolean(record.reviewedAt), `${want.id}: an Egyptian entry needs a review date`);
        if (want.status === 'recipe_estimate') {
            check(record.names.ar.includes('وصفة تقديرية'), `${want.id}: an estimated record must carry the marker in its name`);
            check(record.portions.length === 0, `${want.id}: an estimated bread has no documented portion, so it stays grams only`);
        }
        if (!want.portioned) continue;
        check(record.portions.length > 0, `${want.id}: the source documents a portion, so the record carries it`);
    }

    /* 6. The reader itself, against these files: index first, details on demand,
       and a cache keyed by the release. A fake fetch serves the built folder. */
    const cache = new Map();
    const storage = {
        getItem: (key) => (cache.has(key) ? cache.get(key) : null),
        setItem: (key, value) => { cache.set(key, value); },
        removeItem: (key) => { cache.delete(key); },
        key: (index) => [...cache.keys()][index] ?? null,
        get length() { return cache.size; },
    };
    const fetched = [];
    const fetchImpl = async (url) => {
        fetched.push(url);
        const file = path.join(outRoot, url.replace(/^.*?data\/nutrition\//, ''));
        if (!existsSync(file)) return { ok: false, status: 404, json: async () => null };
        return { ok: true, status: 200, json: async () => JSON.parse(await readFile(file, 'utf8')) };
    };
    const catalog = createCatalog({ baseUrl: 'data/nutrition/', fetchImpl, storage });
    const koshari = await catalog.get('eg-koshari');
    check(koshari !== null && koshari.foodId === 'eg-koshari', 'reader: get() did not return the koshari record');
    check((await catalog.release()) === manifest.releaseId, 'reader: release() disagrees with the manifest');
    const readerHits = await catalog.search('طعمية', 5);
    check(readerHits.length > 0 && readerHits[0].foodId === 'eg-taameya', 'reader: search(طعمية) did not lead with the recipe');
    check((await catalog.get('usda-173753', 99)) === null, 'reader: an unknown revision must return null');
    check((await catalog.get('nope')) === null, 'reader: an unknown food must return null');
    const firstPass = fetched.length;
    await catalog.search('رز', 5);
    check(fetched.length === firstPass, 'reader: the second search re-fetched files it already had');
    check(cache.size > 0, 'reader: nothing was written to the cache');
    await catalog.clear();
    check(cache.size === 0, 'reader: clear() left cache entries behind');

    return failures;
}
