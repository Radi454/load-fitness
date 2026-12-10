/* Checks the built catalog against the contracts, without trusting the build.
 *
 *   node scripts/nutrition/verify.mjs            checks data/nutrition
 *   node scripts/nutrition/verify.mjs --dir=...  checks another output folder
 *
 * What it proves:
 *   - the manifest validates against the reader's own validator;
 *   - every file the manifest lists exists with the recorded SHA-256 and size;
 *   - the name index and the detail shards agree, food for food, and each food
 *     really is in the shard its id hashes to;
 *   - every record obeys the contract's invariants (per-100 g basis, null vs
 *     zero, portions with a documented weight, no density invented);
 *   - every recipe's numbers are the sum of its ingredients, recomputed here;
 *   - the Arabic normalisation and the ranking behave as plan §3 asks.
 *
 * It exits non-zero on the first failing group and lists every failure in it. */

import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadBridge } from './lib/bridge.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const sourceDir = path.resolve(here, '../..');
const repoDir = path.resolve(sourceDir, '..');
const dirOption = process.argv.find((a) => a.startsWith('--dir='));
const outRoot = path.resolve(dirOption ? dirOption.slice(6) : path.join(repoDir, 'data/nutrition'));

const failures = [];
const check = (condition, message) => { if (!condition) failures.push(message); };
const sha256 = (text) => createHash('sha256').update(text).digest('hex');
const close = (a, b, epsilon = 1e-9) => Math.abs(a - b) <= epsilon * Math.max(1, Math.abs(a), Math.abs(b));

async function readJson(file) {
    return JSON.parse(await readFile(file, 'utf8'));
}

async function main() {
    const bridge = await loadBridge();
    const { NUTRIENTS, NUTRIENT_IDS, assertCatalogManifest, normalizeText, searchIndex, shardOf, createCatalog } = bridge;

    const manifestPath = path.join(outRoot, 'manifest.json');
    if (!existsSync(manifestPath)) throw new Error(`no manifest at ${manifestPath}: run build.mjs first`);
    const rawManifest = await readJson(manifestPath);
    let manifest;
    try {
        manifest = assertCatalogManifest(rawManifest);
    } catch (error) {
        console.error(`manifest invalid: ${error.message}`);
        process.exit(1);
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
    }
    check(records.size === index.foods.length, `${records.size} records for ${index.foods.length} index rows`);

    /* 3. Contract invariants, per record. */
    for (const record of records.values()) {
        const where = record.foodId;
        check(record.basis && record.basis.kind === 'per_100_g', `${where}: basis must be per_100_g`);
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
        check(record.density === undefined, `${where}: a density was recorded without a documented source`);
        const seenPortionIds = new Set();
        for (const portion of record.portions) {
            check(typeof portion.amount === 'number' && portion.amount > 0, `${where}: portion ${portion.id} has no documented weight`);
            check(portion.unit === 'g', `${where}: portion ${portion.id} is not in grams`);
            check(['usda', 'label', 'recipe', 'user'].includes(portion.source), `${where}: portion ${portion.id} has no source`);
            check(!seenPortionIds.has(portion.id), `${where}: duplicate portion id ${portion.id}`);
            seenPortionIds.add(portion.id);
            check(typeof portion.label.en === 'string' && portion.label.en.length > 0, `${where}: portion ${portion.id} has no label`);
        }
        if (record.valueStatus === 'recipe_estimate' && record.source.provider === 'recipe_estimate') {
            check(record.reviewedAt, `${where}: a hand-added dish needs a review date`);
            check(record.names.ar, `${where}: a hand-added dish needs an Arabic name`);
        }
    }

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
                for (const id of NUTRIENT_IDS) {
                    const value = food.nutrients[id];
                    if (value === null || value === undefined) continue;
                    totals[id] = (totals[id] ?? 0) + (value * ingredient.grams) / 100;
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

    /* 7. Report. */
    console.log(`verified ${records.size} foods, ${index.foods.length} index rows, ${manifest.files.length} files, release ${manifest.releaseId}`);
    console.log(`sources: ${manifest.sources.map((s) => `${s.provider} ${s.datasetVersion} (${s.license}, ${s.sha256.slice(0, 12)}...)`).join(', ')}`);
    console.log(`coverage: top-5 ${(manifest.coverage.top5HitRate * 100).toFixed(1)}% of ${manifest.coverage.sampleSize}`);
    if (failures.length) {
        console.error(`\n${failures.length} failure(s):`);
        for (const failure of failures) console.error(`  - ${failure}`);
        process.exit(1);
    }
    console.log('all checks passed');
}

main().catch((error) => {
    console.error(`verify failed: ${error.message}`);
    process.exit(1);
});
