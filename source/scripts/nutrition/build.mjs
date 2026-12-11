/* Builds the nutrition catalog from the pinned USDA downloads.
 *
 *   node scripts/nutrition/build.mjs              fetch, import, build, report
 *   node scripts/nutrition/build.mjs --offline    use the downloads already there
 *   node scripts/nutrition/build.mjs --check      rebuild in memory and diff, write nothing
 *
 * Determinism. The output is a function of the pinned archives (verified by
 * SHA-256), the curated files in data/, and the release constants in sources.mjs.
 * No clock, no network beyond the fixed URLs, no Map iteration order: every
 * array is sorted before it is written, so two runs produce identical bytes and
 * `--check` can prove it.
 *
 * Output, under data/nutrition/:
 *   manifest.json                  the current release, for the reader
 *   <release>/manifest.json        the same manifest, archived with the data
 *   <release>/index.json           the small name index the app loads first
 *   <release>/foods/<shard>.json   food details, fetched per food
 *   <release>/reports/coverage.*   the 100-query sample result */

import { createHash } from 'node:crypto';
import { createReadStream, existsSync } from 'node:fs';
import { mkdir, readFile, writeFile, readdir } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { SOURCES, SOURCE_BY_PROVIDER, RELEASE } from './sources.mjs';
import { loadBridge } from './lib/bridge.mjs';
import { loadDataset } from './lib/dataset.mjs';
import { buildRecipeRecord, buildUsdaRecord, reconcileSource } from './lib/records.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const sourceDir = path.resolve(here, '../..');
const repoDir = path.resolve(sourceDir, '..');

const argv = process.argv.slice(2);
const flag = (name) => argv.includes(`--${name}`);
const option = (name, fallback) => {
    const hit = argv.find((a) => a.startsWith(`--${name}=`));
    return hit ? hit.slice(name.length + 3) : fallback;
};

const offline = flag('offline');
const checkOnly = flag('check');
const downloadsDir = path.resolve(option('downloads', path.join(sourceDir, '.tmp/nutrition/downloads')));
const outRoot = path.resolve(option('out', path.join(repoDir, 'data/nutrition')));

const sha256 = (buffer) => createHash('sha256').update(buffer).digest('hex');
const json = (value) => `${JSON.stringify(value, null, 2)}\n`;
const readJson = async (file) => JSON.parse(await readFile(path.join(here, 'data', file), 'utf8'));

async function sha256File(file) {
    return new Promise((resolve, reject) => {
        const hash = createHash('sha256');
        const read = createReadStream(file);
        read.on('data', (chunk) => hash.update(chunk));
        read.on('end', () => resolve(hash.digest('hex')));
        read.on('error', reject);
    });
}

async function ensureDownload(source) {
    const file = path.join(downloadsDir, source.downloadFile);
    if (existsSync(file)) {
        const digest = await sha256File(file);
        if (digest === source.sha256) return file;
        console.log(`  ${source.downloadFile}: checksum differs from the pin, downloading again`);
    }
    if (offline) {
        throw new Error(`${source.downloadFile} is missing or wrong and --offline was given`);
    }
    await mkdir(downloadsDir, { recursive: true });
    console.log(`  downloading ${source.url}`);
    const response = await fetch(source.url);
    if (!response.ok) throw new Error(`${source.url} returned ${response.status}`);
    const buffer = Buffer.from(await response.arrayBuffer());
    const digest = sha256(buffer);
    if (digest !== source.sha256) {
        throw new Error(
            `${source.downloadFile} is ${digest}, the pin says ${source.sha256}. `
            + 'The upstream release changed under a fixed URL: stop and review, do not update the pin silently.',
        );
    }
    await writeFile(file, buffer);
    return file;
}

function extract(source, archive) {
    const target = path.join(downloadsDir, source.datasetVersion);
    if (source.format === 'json') {
        const member = path.join(downloadsDir, source.archiveMember);
        if (!existsSync(member)) {
            const result = spawnSync('unzip', ['-qo', archive, '-d', downloadsDir], { encoding: 'utf8' });
            if (result.status !== 0) throw new Error(`unzip failed: ${result.stderr}`);
        }
        return downloadsDir;
    }
    const dir = path.join(downloadsDir, source.archiveDir);
    if (!existsSync(dir)) {
        const result = spawnSync('unzip', ['-qo', archive, '-d', downloadsDir], { encoding: 'utf8' });
        if (result.status !== 0) throw new Error(`unzip failed: ${result.stderr}`);
    }
    void target;
    return dir;
}

async function main() {
    const bridge = await loadBridge();
    const { NUTRIENTS, NUTRIENT_IDS, buildSearchText, searchIndex, shardOf, allShards } = bridge;

    const curated = await readJson('foods.json');
    const recipeFile = await readJson('egyptian-recipes.json');
    const sample = await readJson('sample-queries.json');

    console.log(`nutrition catalog ${RELEASE.releaseId}: ${curated.foods.length} curated foods, ${recipeFile.recipes.length} recipes`);

    /* 1. Downloads, verified against the pin. */
    console.log('downloads');
    const archives = new Map();
    for (const source of SOURCES) archives.set(source.provider, await ensureDownload(source));

    /* 2. Which foods we need from each dataset, then read only those rows.
       A per-100 ml food also needs the row that documents its density, which may
       sit in another dataset, so that id is selected too. */
    const selection = new Map(SOURCES.map((source) => [source.provider, new Set()]));
    for (const entry of curated.foods) {
        if (!SOURCE_BY_PROVIDER[entry.dataset]) throw new Error(`${entry.en}: unknown dataset ${entry.dataset}`);
        selection.get(entry.dataset).add(String(entry.fdcId));
        if (entry.basis === 'per_100_ml') {
            const from = entry.densityFrom;
            if (!from || !selection.has(from.dataset)) {
                throw new Error(`${entry.en}: a per_100_ml food must name a densityFrom dataset and fdcId`);
            }
            selection.get(from.dataset).add(String(from.fdcId));
        } else if (entry.densityFrom) {
            throw new Error(`${entry.en}: names a density but is not per_100_ml`);
        }
    }
    console.log('reading datasets');
    const datasets = new Map();
    const sourceMeta = [];
    for (const source of SOURCES) {
        const dir = extract(source, archives.get(source.provider));
        const dataset = await loadDataset(source, dir, selection.get(source.provider));
        dataset.meta = { label: `${source.title} ${source.datasetVersion}` };
        datasets.set(source.provider, dataset);
        const reconciliation = reconcileSource(NUTRIENTS, source, dataset);
        if (reconciliation.conflicts.length) {
            throw new Error(`crosswalk conflict with ${source.provider}:\n  ${reconciliation.conflicts.join('\n  ')}`);
        }
        sourceMeta.push({ source, dataset, reconciliation });
        console.log(
            `  ${source.provider}: ${dataset.foods.size} selected of the release, `
            + `${reconciliation.absent.length} mapped nutrients absent, ${reconciliation.renamed.length} renamed`,
        );
    }

    /* 3. Records: the curated USDA foods, then the recipes computed from them. */
    const records = [];
    const sourceDescriptions = new Map();
    for (const entry of curated.foods) {
        const meta = sourceMeta.find((item) => item.source.provider === entry.dataset);
        const built = buildUsdaRecord({
            entry,
            source: meta.source,
            dataset: meta.dataset,
            datasets,
            nutrients: NUTRIENTS,
            /* An entry added after the curated set was last reviewed carries its
               own date, so the record says when that row was looked at. */
            reviewedAt: entry.reviewedAt ?? curated.reviewedAt,
        });
        records.push(built.record);
        sourceDescriptions.set(built.record.foodId, built.sourceDescription);
        if (built.notes.length) {
            console.log(`  note ${built.record.foodId}: ${built.notes.join('; ')}`);
        }
    }
    const byId = new Map(records.map((record) => [record.foodId, record]));
    const recipeReports = [];
    for (const recipe of recipeFile.recipes) {
        const built = buildRecipeRecord({
            recipe,
            foods: byId,
            nutrients: NUTRIENTS,
            recipeBook: RELEASE.recipeBook,
        });
        records.push(built.record);
        byId.set(built.record.foodId, built.record);
        recipeReports.push({
            foodId: built.record.foodId,
            totalWeightGrams: built.totalWeight,
            servings: recipe.servings ?? null,
            ingredients: built.ingredients,
            crossedToGrams: built.crossed,
            nutrientsLowerBound: built.partial,
            note: recipe.note ?? null,
        });
    }
    records.sort((a, b) => (a.foodId < b.foodId ? -1 : a.foodId > b.foodId ? 1 : 0));

    /* 4. The name index: what the app loads before anything else. */
    const indexRows = records.map((record) => ({
        foodId: record.foodId,
        revision: record.revision,
        name: { en: record.names.en, ar: record.names.ar },
        preparation: record.preparation,
        valueStatus: record.valueStatus,
        /* The approved synonyms travel with the row so the ranking can tell an
           exact synonym from a word that only sits inside a longer name. */
        aliases: record.names.aliases,
        searchText: buildSearchText(record.names),
    }));

    /* 5. Coverage over the agreed sample, run through the app's own ranking. */
    const missing = [];
    let top5 = 0;
    let anyHit = 0;
    for (const item of sample.queries) {
        const hits = searchIndex(indexRows, item.q, 5);
        if (hits.length) anyHit += 1;
        const expected = new Set(item.expect ?? []);
        const found = hits.some((hit) => expected.has(hit.row.foodId));
        if (found) top5 += 1;
        else missing.push({ query: item.q, expected: [...expected], got: hits.map((hit) => hit.row.foodId) });
    }
    const coverage = {
        sampleSize: sample.queries.length,
        top5Hits: top5,
        top5HitRate: Number((top5 / sample.queries.length).toFixed(4)),
        anyHits: anyHit,
        anyHitRate: Number((anyHit / sample.queries.length).toFixed(4)),
        missing,
    };

    /* 6. Counts, for the delivery report. */
    const counts = {
        foods: records.length,
        byProvider: {},
        byPreparation: {},
        byValueStatus: {},
        byBasis: {},
        withDensity: 0,
        withPortionWeight: 0,
        gramsOnly: 0,
    };
    for (const record of records) {
        counts.byProvider[record.source.provider] = (counts.byProvider[record.source.provider] ?? 0) + 1;
        counts.byPreparation[record.preparation] = (counts.byPreparation[record.preparation] ?? 0) + 1;
        counts.byValueStatus[record.valueStatus] = (counts.byValueStatus[record.valueStatus] ?? 0) + 1;
        counts.byBasis[record.basis.kind] = (counts.byBasis[record.basis.kind] ?? 0) + 1;
        if (record.density) counts.withDensity += 1;
        if (record.portions.some((portion) => typeof portion.amount === 'number' && portion.amount > 0)) counts.withPortionWeight += 1;
        else counts.gramsOnly += 1;
    }

    /* 7. Shards and files. */
    const shards = new Map(allShards().map((shard) => [shard, []]));
    for (const record of records) shards.get(shardOf(record.foodId)).push(record);

    const files = new Map();
    files.set('index.json', json({ releaseId: RELEASE.releaseId, count: indexRows.length, foods: indexRows }));
    for (const [shard, list] of [...shards.entries()].sort()) {
        if (!list.length) continue;
        const foods = {};
        for (const record of list) foods[record.foodId] = record;
        files.set(`foods/${shard}.json`, json({ releaseId: RELEASE.releaseId, foods }));
    }
    files.set('reports/coverage.json', json({ releaseId: RELEASE.releaseId, ...coverage }));
    files.set('reports/coverage.md', coverageMarkdown(coverage, sample.queries.length));
    files.set('reports/recipes.json', json({ releaseId: RELEASE.releaseId, basis: RELEASE.recipeBook.basis, recipes: recipeReports }));

    const manifest = {
        schemaVersion: 1,
        releaseId: RELEASE.releaseId,
        catalogVersion: RELEASE.catalogVersion,
        builtAt: RELEASE.builtAt,
        builder: {
            name: 'scripts/nutrition/build.mjs',
            node: process.versions.node,
            command: 'node scripts/nutrition/build.mjs',
        },
        sources: sourceMeta.map(({ source, dataset, reconciliation }) => ({
            provider: source.provider,
            title: source.title,
            datasetVersion: source.datasetVersion,
            releasedAt: source.releasedAt,
            url: source.url,
            downloadFile: source.downloadFile,
            format: source.format,
            sha256: source.sha256,
            bytes: source.bytes,
            license: source.license,
            licenseUrl: source.licenseUrl,
            attribution: source.attribution,
            nutrientFields: NUTRIENT_IDS.map((id) => {
                const def = NUTRIENTS[id];
                const map = def.usda.find((entry) => entry[source.nutrientKey] !== undefined);
                const dict = map ? dataset.nutrientDict.get(String(map.fdcId)) : null;
                const key = map && source.nutrientKey === 'fdcId' ? String(map.fdcId) : map?.nutrientNumber;
                return {
                    nutrientId: id,
                    usdaNumber: map?.nutrientNumber ?? '',
                    usdaFdcId: map?.fdcId ?? 0,
                    usdaName: dict?.name ?? map?.name ?? '',
                    unit: dict?.unit ?? def.unit,
                    present: Boolean(key && dataset.seenKeys.has(String(key))),
                };
            }),
            foodCount: dataset.foods.size,
            reviewedAt: source.reviewedAt,
            reconciliation: {
                absent: reconciliation.absent.map((item) => item.nutrientId),
                renamed: reconciliation.renamed,
            },
        })),
        recipeBook: { ...RELEASE.recipeBook, count: recipeFile.recipes.length },
        /* Every density in the release, with the source row it came from: this is
           the list a reviewer checks without re-running the build. */
        densities: records
            .filter((record) => record.density)
            .map((record) => ({
                foodId: record.foodId,
                gramsPerMl: record.density.gramsPerMl,
                source: record.density.source,
            })),
        counts,
        reconciliation: {
            checked: SOURCES.length * NUTRIENT_IDS.length,
            absent: sourceMeta.flatMap(({ source, reconciliation }) => reconciliation.absent.map((item) => ({ ...item, provider: source.provider }))),
            conflicts: [],
            renamed: sourceMeta.flatMap(({ reconciliation }) => reconciliation.renamed),
        },
        coverage: {
            sampleSize: coverage.sampleSize,
            top5HitRate: coverage.top5HitRate,
            anyHitRate: coverage.anyHitRate,
            missing: coverage.missing.map((item) => item.query),
        },
        files: [...files.entries()]
            .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
            .map(([file, content]) => ({ path: file, sha256: sha256(content), bytes: Buffer.byteLength(content) })),
    };

    const manifestText = json(manifest);
    const releaseDir = path.join(outRoot, RELEASE.releaseId);

    /* 8. Write, or diff when --check. */
    const outputs = new Map();
    for (const [file, content] of files) outputs.set(path.join(releaseDir, file), content);
    outputs.set(path.join(releaseDir, 'manifest.json'), manifestText);
    outputs.set(path.join(outRoot, 'manifest.json'), manifestText);

    let differences = 0;
    for (const [file, content] of outputs) {
        const existing = existsSync(file) ? await readFile(file, 'utf8') : null;
        if (existing === content) continue;
        differences += 1;
        if (checkOnly) {
            console.log(`  differs: ${path.relative(repoDir, file)}`);
        } else {
            await mkdir(path.dirname(file), { recursive: true });
            await writeFile(file, content);
        }
    }
    if (checkOnly) {
        console.log(differences ? `${differences} file(s) would change` : 'up to date: every file matches a fresh build');
        process.exitCode = differences ? 1 : 0;
        return;
    }
    /* Old release folders stay until a human removes them: a cached client may
       still ask for the previous release after the pointer moves. */
    const stale = (await readdir(outRoot)).filter((name) => /^\d{4}\.\d{1,2}\.\d+$/.test(name) && name !== RELEASE.releaseId);
    if (stale.length) console.log(`  note: older releases still on disk: ${stale.join(', ')}`);

    console.log(`wrote ${outputs.size} files under ${path.relative(repoDir, outRoot)}/${RELEASE.releaseId}`);
    console.log(`coverage: top-5 ${(coverage.top5HitRate * 100).toFixed(1)}% of ${coverage.sampleSize}, any hit ${(coverage.anyHitRate * 100).toFixed(1)}%`);
    if (coverage.missing.length) {
        console.log(`missing (${coverage.missing.length}): ${coverage.missing.map((item) => item.query).join(' | ')}`);
    }
    console.log(`foods: ${counts.foods} (${Object.entries(counts.byProvider).map(([k, v]) => `${k} ${v}`).join(', ')})`);
    console.log(`basis: ${Object.entries(counts.byBasis).map(([k, v]) => `${k} ${v}`).join(', ')}; ${counts.withDensity} with a documented density`);
}

function coverageMarkdown(coverage, sampleSize) {
    const lines = [];
    lines.push(`# Coverage report - release ${RELEASE.releaseId}`);
    lines.push('');
    lines.push(`Sample: ${sampleSize} queries from plan §3 (data/sample-queries.json).`);
    lines.push('');
    lines.push(`- answer in the first 5 results: **${coverage.top5Hits}/${sampleSize} (${(coverage.top5HitRate * 100).toFixed(1)}%)**`);
    lines.push(`- any result at all: ${coverage.anyHits}/${sampleSize} (${(coverage.anyHitRate * 100).toFixed(1)}%)`);
    lines.push(`- missing: ${coverage.missing.length}`);
    lines.push('');
    if (coverage.missing.length) {
        lines.push('| query | expected | got |');
        lines.push('| --- | --- | --- |');
        for (const item of coverage.missing) {
            lines.push(`| ${item.query} | ${item.expected.join(', ') || '(no food in this release)'} | ${item.got.join(', ') || '-'} |`);
        }
        lines.push('');
    }
    lines.push('The sample was written by the catalog path, not collected from testers. Plan §3 replaces it');
    lines.push('with real queries from 5-8 beta users; until then this number is a floor, not a market result.');
    return `${lines.join('\n')}\n`;
}

main().catch((error) => {
    console.error(`\nbuild failed: ${error.message}`);
    process.exitCode = 1;
});
