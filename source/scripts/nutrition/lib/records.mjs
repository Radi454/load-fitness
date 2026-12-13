/* Turning a dataset row into a FoodRevision, and a recipe into one.
 *
 * Everything here follows the frozen contracts in
 * source/src/features/nutrition/contracts/: a missing value is null, every
 * number is on a per-100 g basis or a per-100 ml basis, a portion carries a
 * documented amount and its source, and a revision never changes in place. The
 * nutrient crosswalk is the contract's own table, imported through
 * lib/bridge.ts, never a copy.
 *
 * Volume. A liquid a household measures by the glass is stored per 100 ml, which
 * is a different basis from per 100 g, so its numbers are converted with a
 * density the source documents: the source's own gram weight for a stated volume
 * measure of that same food ("1 fl oz = 30.5 g"). No density is ever assumed,
 * derived from a cup the source did not weigh, or copied between foods; a liquid
 * with no documented volume portion stays per 100 g. */

import { translatePortionLabel } from './dataset.mjs';

/* Which documented measure to trust when a food needs a density. A measure stated
 * in millilitres or litres needs no unit conversion at all, so it wins; a fluid
 * ounce is exact by definition; a cup or a spoon is the source's own household
 * measure and is used last. */
const DENSITY_PRIORITY = [
    'milliliter', 'millilitre', 'ml', 'liter', 'litre', 'l',
    'fl oz', 'fluid ounce', 'cup', 'tablespoon', 'tbsp', 'teaspoon', 'tsp',
];

/* A density outside this band means the source row is not a volume measure of the
 * food (a can including the tin, a serving of powder). The build stops rather
 * than publishing it. */
const DENSITY_BAND = { min: 0.2, max: 1.6 };

const VOLUME_LABELS = {
    milliliter: 'مل', millilitre: 'مل', ml: 'مل', liter: 'لتر', litre: 'لتر', l: 'لتر',
    'fl oz': 'أونصة سائلة', 'fluid ounce': 'أونصة سائلة',
    cup: 'كوب', tablespoon: 'ملعقة كبيرة', tbsp: 'ملعقة كبيرة',
    teaspoon: 'ملعقة صغيرة', tsp: 'ملعقة صغيرة',
};

/** The best documented volume portion of one food, or null when it has none. */
export function pickDensityPortion(portions) {
    const ranked = (portions ?? [])
        .filter((portion) => portion.volume && portion.grams > 0)
        .map((portion) => {
            const rank = DENSITY_PRIORITY.indexOf(portion.volume.unit);
            return { portion, rank: rank === -1 ? DENSITY_PRIORITY.length : rank };
        })
        .sort((a, b) => (a.rank - b.rank)
            || (a.portion.sequence - b.portion.sequence)
            || (a.portion.label < b.portion.label ? -1 : a.portion.label > b.portion.label ? 1 : 0));
    return ranked.length ? ranked[0].portion : null;
}

/** The density a record needs, with the source's own wording for the measure. */
export function densityFrom({ entry, datasets }) {
    const from = entry.densityFrom;
    if (!from) throw new Error(`${entry.en}: basis is per_100_ml but no densityFrom was named`);
    const dataset = datasets.get(from.dataset);
    if (!dataset) throw new Error(`${entry.en}: densityFrom names ${from.dataset}, which is not loaded`);
    const food = dataset.foods.get(String(from.fdcId));
    if (!food) {
        throw new Error(`${entry.en}: densityFrom ${from.dataset} ${from.fdcId} is not in the pinned release`);
    }
    const portion = pickDensityPortion(dataset.portions.get(String(from.fdcId)));
    if (!portion) {
        throw new Error(
            `${entry.en}: ${from.dataset} ${from.fdcId} (${food.description}) documents no volume measure, `
            + 'so it cannot carry a density. Leave the food per 100 g instead of inventing one.',
        );
    }
    const gramsPerMl = portion.grams / portion.volume.ml;
    if (!(gramsPerMl >= DENSITY_BAND.min && gramsPerMl <= DENSITY_BAND.max)) {
        throw new Error(
            `${entry.en}: ${from.fdcId} "${portion.volume.text}" = ${portion.grams} g gives ${gramsPerMl.toFixed(4)} g/ml, `
            + `outside ${DENSITY_BAND.min}-${DENSITY_BAND.max}. That measure is not a volume of the food.`,
        );
    }
    const label = dataset.meta?.label ?? from.dataset;
    return {
        gramsPerMl: Number(gramsPerMl.toFixed(6)),
        source: `${label}, FDC ${from.fdcId} (${food.description}): ${portion.volume.text} = ${portion.grams} g`,
    };
}

/** Volume portions for a per-100 ml food: the source's measures, in millilitres. */
function volumePortions({ foodId, portions }) {
    const seen = new Set();
    return (portions ?? [])
        .filter((portion) => portion.volume && portion.volume.ml > 0)
        .sort((a, b) => (b.volume.ml - a.volume.ml) || (a.sequence - b.sequence))
        .filter((portion) => {
            const key = portion.volume.ml.toFixed(1);
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
        })
        .slice(0, 4)
        .map((portion, index) => ({
            id: `${foodId}-p${index + 1}`,
            label: { en: portion.volume.text, ar: VOLUME_LABELS[portion.volume.unit] ?? null },
            amount: Number(portion.volume.ml.toFixed(1)),
            unit: 'ml',
            source: 'usda',
        }));
}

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

export function buildUsdaRecord({ entry, source, dataset, datasets, nutrients, reviewedAt }) {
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
    const volume = entry.basis === 'per_100_ml';
    const density = volume ? densityFrom({ entry, datasets }) : undefined;
    for (const id of Object.keys(nutrients)) {
        const def = nutrients[id];
        const map = def.usda.find((m) => m[source.nutrientKey] !== undefined);
        if (!map) { amounts[id] = null; continue; }
        const key = source.nutrientKey === 'fdcId' ? String(map.fdcId) : String(map.nutrientNumber);
        const result = readNutrient(rowNutrients, source, map, def, rowNutrients.get(key));
        /* A per-100 ml record states its numbers per 100 ml, so the source's per-100 g
           value is converted with the documented density. A null stays null. */
        amounts[id] = result.value === null || !density ? result.value : result.value * density.gramsPerMl;
        if (result.note) notes.push(result.note);
    }
    const foodId = `usda-${fdcId}`;
    /* The English name is the provider's own description, verbatim: plan §3 asks
       for the original name next to the Arabic one, and a tidy-up here would make
       the catalog claim more than the row says. The curated short label becomes a
       search alias so a person typing "fava beans" still lands on it. */
    const aliases = [...new Set([...(entry.aliases ?? []), entry.en])]
        .filter((alias) => alias && alias !== food.description);
    const portions = volume
        ? volumePortions({ foodId, portions: dataset.portions.get(fdcId) })
        : (dataset.portions.get(fdcId) ?? []).slice(0, 6).map((portion, index) => ({
            id: `${foodId}-p${index + 1}`,
            label: { en: portion.label, ar: translatePortionLabel(portion.label) },
            amount: portion.grams,
            unit: 'g',
            source: 'usda',
        }));
    return {
        record: {
            foodId,
            /* The revision is the version of this food's numbers, not of the file:
               when a value changes, the entry says so here and a logged entry keeps
               the numbers it froze. */
            revision: entry.revision ?? 1,
            names: { en: food.description, ar: entry.ar ?? null, aliases },
            preparation: entry.preparation,
            source: {
                provider: entry.dataset,
                datasetVersion: source.datasetVersion,
                recordId: fdcId,
                license: source.license,
            },
            valueStatus: entry.dataset === 'usda_fndds' ? 'recipe_estimate' : 'analyzed',
            basis: volume ? { kind: 'per_100_ml' } : { kind: 'per_100_g' },
            nutrients: amounts,
            ...(density ? { density } : {}),
            portions,
            reviewedAt,
        },
        sourceDescription: food.description,
        notes,
    };
}

/** A recipe is the sum of its ingredients over the sum of their weights.
 *  A nutrient no ingredient reports stays null; one only some report is a lower
 *  bound and the caller records which ones.
 *
 *  A recipe is weighed in grams, so an ingredient stored per 100 ml contributes
 *  its per-100 g value, taken through its own documented density. The report
 *  names every ingredient that crossed, so the arithmetic can be audited. */
export function buildRecipeRecord({ recipe, foods, nutrients, recipeBook }) {
    const totals = {};
    const covered = {};
    const crossed = [];
    let weight = 0;
    for (const ingredient of recipe.ingredients) {
        const food = foods.get(ingredient.food);
        if (!food) throw new Error(`recipe ${recipe.id} references ${ingredient.food}, which is not in the catalog`);
        if (!(ingredient.grams > 0)) throw new Error(`recipe ${recipe.id}: ${ingredient.food} has no weight`);
        let per100g = food.nutrients;
        if (food.basis.kind === 'per_100_ml') {
            if (!food.density) throw new Error(`recipe ${recipe.id}: ${ingredient.food} is per 100 ml with no density`);
            crossed.push(ingredient.food);
            per100g = {};
            for (const [id, value] of Object.entries(food.nutrients)) {
                per100g[id] = value === null || value === undefined ? null : value / food.density.gramsPerMl;
            }
        }
        weight += ingredient.grams;
        for (const id of Object.keys(nutrients)) {
            const value = per100g[id];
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
            revision: recipe.revision ?? 1,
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
        crossed,
        ingredients: recipe.ingredients.map((ingredient) => ({
            foodId: ingredient.food,
            grams: ingredient.grams,
            role: ingredient.role ?? null,
        })),
    };
}
