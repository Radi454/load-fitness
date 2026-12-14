/* Every row the catalog authors wrote has to reach the release.
 *
 * The build reads two hand-authored files — the USDA rows in
 * scripts/nutrition/data/foods.json and the computed recipes in
 * egyptian-recipes.json — and writes data/nutrition/<release>/foods/*.json. The
 * importer selects a row by its fdcId (or the recipe id), so a row whose fdcId
 * is not in the pinned download, or whose preparation the importer drops, or
 * whose id collides, disappears from the catalog with no error: the build still
 * says "194 foods" and the food simply is not one of them.
 *
 * That matters most for a batch that only adds rows, which is what the 14 Dec
 * 2026 batch did (seventeen SR Legacy rows). This test is the guard on that: the
 * release must hold exactly the authored rows, each under its own id, with its
 * own revision, its own preparation and at least one number.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';

const sourceDir = process.cwd();
const outRoot = path.resolve(sourceDir, '..', 'data/nutrition');

type AuthoredFood = {
    fdcId: number;
    dataset: string;
    en: string;
    ar: string;
    aliases?: string[];
    preparation?: string;
    revision?: number;
};

type AuthoredRecipe = { id: string; en: string; ar: string; preparation?: string; revision?: number };

type FoodRecord = {
    foodId: string;
    revision: number;
    names: { en: string; ar: string | null };
    preparation: string;
    nutrients: Record<string, number | null>;
};

async function newestRelease(): Promise<Map<string, FoodRecord>> {
    const entries = await readdir(outRoot, { withFileTypes: true });
    const ids = entries
        .filter((entry) => entry.isDirectory() && /^\d{4}\.\d+\.\d+$/.test(entry.name))
        .map((entry) => entry.name)
        .sort((a, b) => {
            const [ya, ma, da] = a.split('.').map(Number);
            const [yb, mb, db] = b.split('.').map(Number);
            return ya - yb || ma - mb || da - db;
        });
    const dir = path.join(outRoot, ids[ids.length - 1]);
    const manifest = JSON.parse(await readFile(path.join(dir, 'manifest.json'), 'utf8'));
    const foods = new Map<string, FoodRecord>();
    for (const file of (manifest.files as { path: string }[]).filter((entry) => entry.path.startsWith('foods/'))) {
        const shard = JSON.parse(await readFile(path.join(dir, file.path), 'utf8'));
        for (const [foodId, record] of Object.entries(shard.foods)) foods.set(foodId, record as FoodRecord);
    }
    return foods;
}

async function authored(): Promise<{ foods: AuthoredFood[]; recipes: AuthoredRecipe[] }> {
    const foodsRaw = JSON.parse(await readFile(path.join(sourceDir, 'scripts/nutrition/data/foods.json'), 'utf8'));
    const recipesRaw = JSON.parse(await readFile(path.join(sourceDir, 'scripts/nutrition/data/egyptian-recipes.json'), 'utf8'));
    const foods: AuthoredFood[] = Array.isArray(foodsRaw) ? foodsRaw : foodsRaw.foods;
    const recipes: AuthoredRecipe[] = Array.isArray(recipesRaw) ? recipesRaw : recipesRaw.recipes;
    return { foods, recipes };
}

const known = (record: FoodRecord): number =>
    Object.values(record.nutrients).filter((value) => value !== null && Number.isFinite(value)).length;

test('every authored USDA row is in the release, under its own id and revision', async () => {
    const release = await newestRelease();
    const { foods } = await authored();
    const problems: string[] = [];
    for (const row of foods) {
        const id = `usda-${row.fdcId}`;
        const record = release.get(id);
        if (!record) { problems.push(`${id} (${row.ar}) never reached the release`); continue; }
        if (record.names.ar !== row.ar) problems.push(`${id}: the release says «${record.names.ar}», the source «${row.ar}»`);
        if (record.revision !== (row.revision ?? 1)) problems.push(`${id}: revision ${record.revision}, source says ${row.revision ?? 1}`);
        if (row.preparation && record.preparation !== row.preparation) {
            problems.push(`${id}: preparation ${record.preparation}, source says ${row.preparation}`);
        }
        if (known(record) === 0) problems.push(`${id} (${row.ar}) carries no numbers at all`);
    }
    assert.deepEqual(problems, [], problems.join('\n'));
});

test('every authored recipe is in the release, under its own id and revision', async () => {
    const release = await newestRelease();
    const { recipes } = await authored();
    const problems: string[] = [];
    for (const recipe of recipes) {
        const record = release.get(recipe.id);
        if (!record) { problems.push(`${recipe.id} (${recipe.ar}) never reached the release`); continue; }
        if (record.names.ar !== recipe.ar) problems.push(`${recipe.id}: the release says «${record.names.ar}», the source «${recipe.ar}»`);
        if (record.revision !== (recipe.revision ?? 1)) problems.push(`${recipe.id}: revision ${record.revision}, source says ${recipe.revision ?? 1}`);
        if (known(record) === 0) problems.push(`${recipe.id} (${recipe.ar}) carries no numbers at all`);
    }
    assert.deepEqual(problems, [], problems.join('\n'));
});

test('the release carries exactly the authored rows, nothing more and nothing twice', async () => {
    const release = await newestRelease();
    const { foods, recipes } = await authored();
    assert.equal(release.size, foods.length + recipes.length,
        `the release has ${release.size} foods, the source authors ${foods.length} rows and ${recipes.length} recipes`);
});
