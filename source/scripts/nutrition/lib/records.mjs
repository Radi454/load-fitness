/* Turning a dataset row into a FoodRevision, and a recipe into one.
 *
 * Everything here follows the frozen contracts in
 * source/src/features/nutrition/contracts/: a missing value is null, every
 * number is on a per-100 g basis, a portion carries a documented gram weight and
 * its source, and a revision never changes in place. The nutrient crosswalk is
 * the contract's own table, imported through lib/bridge.ts, never a copy. */

import { translatePortionLabel } from './dataset.mjs';

/** The nutrient mapping this dataset actually uses. */
export function mappingFor(nutrients, source) {
    const wanted = source.nutrientKey; // 'fdcId' or 'nutrientNumber'
    const out = [];
    for (const id of Object.keys(nutrients)) {
        const def = nutrients[id];
        const map = def.usda.find((entry) => entry[wanted] !== undefined);
        if (!map) continue;
        out.push({ nutrientId: id, map, def });
    }
    return out;
}

function normaliseUnit(unit) {
    const text = String(unit || '').trim().toLowerCase().replace(/\u03bc/g, '\u00b5');
    if (text === 'kcal' || text === 'kcal.') return 'kcal';
    if (text === 'kj') return 'kJ';
    if (text === '\u00b5g' || text === 'ug' || text === 'mcg') return '\u00b5g';
    return text;
}

/** Reads one nutrient out of a dataset row and puts it in the canonical unit.
 *  A value the source does not carry is null, never zero. */
export function readNutrient(nutrients, source, map, def, cell) {
    if (!cell) return { value: null, note: null };
    const unit = normaliseUnit(cell.unit);
    if (unit === 'kj') return { value: null, note: `${def.id}: source carries only kJ in ${source.provider}` };
    if (unit !== normaliseUnit(def.unit)) {
        return { value: null, note: `${def.id}: ${source.provider} states ${unit}, the contract expects ${def.unit}` };
    }
    return { value: cell.amount, note: null };
}

/** Reconciles the contract crosswalk against one pinned dataset.
 *
 *  A mapped nutrient whose number or FDC id disagrees with the dataset is a
 *  conflict: the import stops. A mapped nutrient the dataset does not carry at
 *  all is recorded as absent: the value stays null and the manifest says so. */
export function reconcileSource(nutrients, source, dataset) {
    const absent = [];
    const conflicts = [];
    const renamed = [];
    for (const id of Object.keys(nutrients)) {
        const def = nutrients[id];
        const map = def.usda.find((entry) => entry[source.nutrientKey] !== undefined);
        if (!map) {
            absent.push({ nutrientId: id, provider: source.provider, usdaNumber: 'unmapped key' });
            continue;
        }
        const dict = dataset.nutrientDict.get(String(map.fdcId));
        if (!dict) {
            absent.push({ nutrientId: id, provider: source.provider, usdaNumber: map.nutrientNumber });
            continue;
        }
        if (String(dict.number) !== String(map.nutrientNumber)) {
            conflicts.push(
                `${source.provider}: ${id} expects nutrient number ${map.nutrientNumber} at FDC id ${map.fdcId}, `
                + `the dataset has number ${dict.number} (${dict.name})`,
            );
            continue;
        }
        const contractName = map.name.toLowerCase().replace(/[^a-z0-9]/g, '');
        const datasetName = String(dict.name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
        if (contractName !== datasetName) {
            renamed.push({ nutrientId: id, provider: source.provider, contract: map.name, dataset: dict.name });
        }
        const key = source.nutrientKey === 'fdcId' ? String(map.fdcId) : String(map.nutrientNumber);
        if (!dataset.seenKeys.has(key)) {
            absent.push({ nutrientId: id, provider: source.provider, usdaNumber: map.nutrientNumber });
        }
    }
    return { absent, conflicts, renamed };
}

export function buildUsdaRecord({ entry, source, dataset, nutrients, reviewedAt }) {
    const fdcId = String(entry.fdcId);
    const food = dataset.foods.get(fdcId);
    if (!food) {
        throw new Error(
            `${entry.dataset} does not carry fdcId ${fdcId} (${entry.en}). `
            + 'A curated id that the pinned release no longer has is a build failure, not a skip.',
        );
    }
    const rowNutrients = dataset.nutrients.get(fdcId) ?? new Map();
    const amounts = {};
    const notes = [];
    for (const id of Object.keys(nutrients)) {
        const def = nutrients[id];
        const map = def.usda.find((m) => m[source.nutrientKey] !== undefined);
        if (!map) { amounts[id] = null; continue; }
        const key = source.nutrientKey === 'fdcId' ? String(map.fdcId) : String(map.nutrientNumber);
        const result = readNutrient(rowNutrients, source, map, def, rowNutrients.get(key));
        amounts[id] = result.value;
        if (result.note) notes.push(result.note);
    }
    const foodId = `usda-${fdcId}`;
    /* The English name is the provider's own description, verbatim: plan §3 asks
       for the original name next to the Arabic one, and a tidy-up here would make
       the catalog claim more than the row says. The curated short label becomes a
       search alias so a person typing "fava beans" still lands on it. */
    const aliases = [...new Set([...(entry.aliases ?? []), entry.en])]
        .filter((alias) => alias && alias !== food.description);
    const portions = (dataset.portions.get(fdcId) ?? []).slice(0, 6).map((portion, index) => ({
        id: `${foodId}-p${index + 1}`,
        label: { en: portion.label, ar: translatePortionLabel(portion.label) },
        amount: portion.grams,
        unit: 'g',
        source: 'usda',
    }));
    return {
        record: {
            foodId,
            revision: 1,
            names: { en: food.description, ar: entry.ar ?? null, aliases },
            preparation: entry.preparation,
            source: {
                provider: entry.dataset,
                datasetVersion: source.datasetVersion,
                recordId: fdcId,
                license: source.license,
            },
            valueStatus: entry.dataset === 'usda_fndds' ? 'recipe_estimate' : 'analyzed',
            basis: { kind: 'per_100_g' },
            nutrients: amounts,
            portions,
            reviewedAt,
        },
        sourceDescription: food.description,
        notes,
    };
}

/** A recipe is the sum of its ingredients over the sum of their weights.
 *  A nutrient no ingredient reports stays null; one only some report is a lower
 *  bound and the caller records which ones. */
export function buildRecipeRecord({ recipe, foods, nutrients, recipeBook }) {
    const totals = {};
    const covered = {};
    let weight = 0;
    for (const ingredient of recipe.ingredients) {
        const food = foods.get(ingredient.food);
        if (!food) throw new Error(`recipe ${recipe.id} references ${ingredient.food}, which is not in the catalog`);
        if (!(ingredient.grams > 0)) throw new Error(`recipe ${recipe.id}: ${ingredient.food} has no weight`);
        weight += ingredient.grams;
        for (const id of Object.keys(nutrients)) {
            const value = food.nutrients[id];
            if (value === null || value === undefined) continue;
            totals[id] = (totals[id] ?? 0) + (value * ingredient.grams) / 100;
            covered[id] = (covered[id] ?? 0) + ingredient.grams;
        }
    }
    if (!(weight > 0)) throw new Error(`recipe ${recipe.id} has no weight`);
    const amounts = {};
    const partial = [];
    for (const id of Object.keys(nutrients)) {
        const total = totals[id];
        if (total === undefined) { amounts[id] = null; continue; }
        amounts[id] = (total / weight) * 100;
        if (covered[id] < weight) partial.push(id);
    }
    const foodId = recipe.id;
    return {
        record: {
            foodId,
            revision: 1,
            names: { en: recipe.en, ar: recipe.ar, aliases: recipe.aliases ?? [] },
            preparation: recipe.preparation,
            source: {
                provider: 'recipe_estimate',
                datasetVersion: `${recipeBook.id}/${recipeBook.version}`,
                recordId: recipe.id,
                license: recipeBook.license,
            },
            valueStatus: 'recipe_estimate',
            basis: { kind: 'per_100_g' },
            nutrients: amounts,
            portions: [],
            reviewedAt: recipeBook.reviewedAt,
        },
        totalWeight: weight,
        partial,
        ingredients: recipe.ingredients.map((ingredient) => ({
            foodId: ingredient.food,
            grams: ingredient.grams,
            role: ingredient.role ?? null,
        })),
    };
}
