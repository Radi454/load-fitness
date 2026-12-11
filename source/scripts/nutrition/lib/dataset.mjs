/* Reading the pinned USDA downloads into plain maps.
 *
 * Each dataset is read in one pass and filtered to the foods the curated list
 * asks for, so memory stays flat: the SR Legacy nutrient table has ~1.2 million
 * rows and only the selected foods are kept.
 *
 * What each loader returns, per dataset:
 *   foods        fdcId -> description (and category where the file has one)
 *   nutrients    fdcId -> Map(key -> { amount, unit, number })
 *                key is the FDC nutrient id for SR Legacy and Foundation, and the
 *                nutrient number for FNDDS: the two CSVs disagree, and pretending
 *                otherwise is how a catalog ends up with protein in the wrong row.
 *   portions     fdcId -> [{ label, grams, sequence, volume }]
 *                volume is { amount, unit, ml, text } when the measure is a
 *                volume (cup, fl oz, tbsp, ml, liter), else null
 *   nutrientDict fdcId -> { number, name, unit }  (the dataset's own nutrient table)
 *   seenKeys     every nutrient key that appears anywhere in the dataset
 */

import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { readCsv, readCsvObjects } from './csv.mjs';

/* Millilitres in one unit of each measure the sources use.
 *
 * These are definitions of the units, not assumptions about a food: the US fluid
 * ounce is 29.5735295625 ml, a cup is 8 fl oz, a tablespoon is 1/2 fl oz and a
 * teaspoon is 1/6 fl oz. A density computed from a portion is only as good as the
 * source's gram weight for that measure, which is why the record keeps the
 * portion text verbatim next to the number. */
export const ML_PER_VOLUME = {
    'fl oz': 29.5735295625,
    'fluid ounce': 29.5735295625,
    cup: 236.5882365,
    tablespoon: 14.78676478125,
    tbsp: 14.78676478125,
    teaspoon: 4.92892159375,
    tsp: 4.92892159375,
    milliliter: 1,
    millilitre: 1,
    ml: 1,
    liter: 1000,
    litre: 1000,
    l: 1000,
};

/** Reads the volume out of a portion's own measure text, e.g. "1 fl oz",
 *  "1 cup (8 fl oz)", "2 tbsp", "100 milliliter".
 *
 *  A measure that includes ice is refused: the grams then describe the ice as
 *  well as the drink, so the ratio is not a density. */
export function volumeMeasure(text) {
    if (!text) return null;
    const clean = String(text).trim();
    if (!clean || /with ice|quantity not specified/i.test(clean)) return null;
    const candidates = [];
    const head = clean.match(/^(\d+(?:\.\d+)?)\s*([a-zA-Z]+(?:\s+[a-zA-Z]+)?)/);
    if (head) candidates.push([head[1], head[2]]);
    const inner = clean.match(/\((\d+(?:\.\d+)?)\s*([a-zA-Z]+(?:\s+[a-zA-Z]+)?)\)/);
    if (inner) candidates.push([inner[1], inner[2]]);
    for (const [amountText, unitText] of candidates) {
        const unit = unitText.trim().toLowerCase();
        const factor = ML_PER_VOLUME[unit];
        const amount = Number(amountText);
        if (factor && amount > 0) return { amount, unit, ml: amount * factor, text: clean };
    }
    return null;
}

function emptyDataset() {
    return { foods: new Map(), nutrients: new Map(), portions: new Map(), nutrientDict: new Map(), seenKeys: new Set() };
}

function numberOrNull(value) {
    if (value === undefined || value === null || value === '') return null;
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
}

/** "1 cup", "2 tbsp", "1 patty" and nothing else get an Arabic label.
 *  Anything with extra words keeps `null`: a half-translated portion label is
 *  worse than an English one the person can still read. */
const PORTION_WORDS = {
    cup: 'كوب',
    tablespoon: 'ملعقة كبيرة',
    tbsp: 'ملعقة كبيرة',
    teaspoon: 'ملعقة صغيرة',
    tsp: 'ملعقة صغيرة',
    ounce: 'أونصة',
    oz: 'أونصة',
    slice: 'شريحة',
    piece: 'قطعة',
    serving: 'حصة',
    patty: 'قرص',
    glass: 'كوب',
    can: 'علبة',
    package: 'عبوة',
    fillet: 'فيليه',
    whole: 'واحد كامل',
    large: 'كبيرة',
    medium: 'وسط',
    small: 'صغيرة',
    loaf: 'رغيف',
    loafs: 'أرغفة',
    egg: 'بيضة',
};

export function translatePortionLabel(label) {
    if (!label) return null;
    const match = label.trim().match(/^([\d.]+)\s+([a-zA-Z]+)$/);
    if (!match) return null;
    const arabic = PORTION_WORDS[match[2].toLowerCase()];
    if (!arabic) return null;
    return `${match[1]} ${arabic}`;
}

function portionLabel(row, unitName) {
    let text = (row.portion_description || '').trim();
    if (!text) {
        const amount = (row.amount || '').trim();
        const modifier = (row.modifier || '').trim();
        const unit = modifier && !/^\d+$/.test(modifier) ? modifier : unitName || '';
        text = [amount, unit].filter(Boolean).join(' ').trim();
    }
    if (!text) return null;
    const modifier = (row.modifier || '').trim();
    if (modifier && !/^\d+$/.test(modifier) && !text.toLowerCase().includes(modifier.toLowerCase())) {
        text += `, ${modifier}`;
    }
    return text;
}

/** The Foundation download is one JSON file: parse it whole (9 MB). */
export async function loadFoundation(source, dir, selection) {
    const dataset = emptyDataset();
    const raw = JSON.parse(await readFile(path.join(dir, source.archiveMember), 'utf8'));
    for (const food of raw.FoundationFoods) {
        const id = String(food.fdcId);
        if (!selection.has(id)) continue;
        dataset.foods.set(id, { description: food.description, category: food.foodCategory?.description ?? null });
        const amounts = new Map();
        for (const entry of food.foodNutrients ?? []) {
            const key = String(entry.nutrient.id);
            dataset.seenKeys.add(key);
            if (!dataset.nutrientDict.has(key)) {
                dataset.nutrientDict.set(key, {
                    number: String(entry.nutrient.number),
                    name: entry.nutrient.name,
                    unit: entry.nutrient.unitName,
                });
            }
            if (entry.amount === undefined || entry.amount === null) continue;
            amounts.set(key, { amount: entry.amount, unit: entry.nutrient.unitName, number: String(entry.nutrient.number) });
        }
        dataset.nutrients.set(id, amounts);
        const portions = [];
        for (const portion of food.foodPortions ?? []) {
            const grams = numberOrNull(portion.gramWeight);
            if (!grams || grams <= 0) continue;
            const amount = portion.amount ?? 1;
            const unit = portion.measureUnit?.name ?? '';
            const label = portionLabel(
                { portion_description: '', amount: String(amount), modifier: portion.modifier ?? '' },
                unit,
            );
            if (!label) continue;
            portions.push({
                label,
                grams,
                sequence: portion.sequenceNumber ?? portions.length + 1,
                volume: volumeMeasure(`${amount} ${unit}`.trim()),
            });
        }
        if (portions.length) dataset.portions.set(id, portions);
    }
    return dataset;
}

/** The two CSV datasets: food.csv, nutrient.csv, food_nutrient.csv, food_portion.csv. */
export async function loadCsvDataset(source, dir, selection) {
    const dataset = emptyDataset();
    const foodRows = await readCsvObjects(path.join(dir, 'food.csv'));
    for (const row of foodRows) {
        const id = String(row.fdc_id);
        if (!selection.has(id)) continue;
        dataset.foods.set(id, { description: row.description, category: row.food_category_id ?? null });
    }
    /* The nutrient table is keyed by FDC id, but the FNDDS rows key their values
       by nutrient number. Keep both views so each dataset's rows find their unit. */
    const dictByNumber = new Map();
    for (const row of await readCsvObjects(path.join(dir, 'nutrient.csv'))) {
        const entry = { number: String(row.nutrient_nbr), name: row.name, unit: row.unit_name };
        dataset.nutrientDict.set(String(row.id), entry);
        dictByNumber.set(String(row.nutrient_nbr), entry);
    }
    const units = new Map();
    for (const row of await readCsvObjects(path.join(dir, 'measure_unit.csv'))) units.set(String(row.id), row.name);

    for await (const row of readCsv(path.join(dir, 'food_nutrient.csv'))) {
        if (row.length < 4) continue;
        const [id, fdcId, key, amount] = row;
        if (id === 'id') continue;
        dataset.seenKeys.add(String(key));
        if (!selection.has(String(fdcId))) continue;
        const value = numberOrNull(amount);
        if (value === null) continue;
        const dict = source.nutrientKey === 'nutrientNumber'
            ? dictByNumber.get(String(key))
            : dataset.nutrientDict.get(String(key));
        if (!dataset.nutrients.has(String(fdcId))) dataset.nutrients.set(String(fdcId), new Map());
        dataset.nutrients.get(String(fdcId)).set(String(key), {
            amount: value,
            unit: dict?.unit ?? '',
            number: dict?.number ?? String(key),
        });
    }

    for await (const row of readCsv(path.join(dir, 'food_portion.csv'))) {
        if (row.length < 8) continue;
        const [id, fdcId, seqNum, amount, measureUnitId, portionDescription, modifier, gramWeight] = row;
        if (id === 'id') continue;
        if (!selection.has(String(fdcId))) continue;
        const grams = numberOrNull(gramWeight);
        if (!grams || grams <= 0) continue;
        const label = portionLabel(
            { portion_description: portionDescription, amount, modifier },
            units.get(String(measureUnitId)) ?? '',
        );
        if (!label || /^quantity not specified$/i.test(label)) continue;
        const measureText = (portionDescription || '').trim()
            || `${(amount || '').trim()} ${(modifier || '').trim()}`.trim();
        if (!dataset.portions.has(String(fdcId))) dataset.portions.set(String(fdcId), []);
        dataset.portions.get(String(fdcId)).push({
            label,
            grams,
            sequence: numberOrNull(seqNum) ?? 0,
            volume: volumeMeasure(measureText),
        });
    }

    /* Portion order is the source's sequence number, then the label, so the same
       download always produces the same array. */
    for (const [id, list] of dataset.portions) {
        list.sort((a, b) => (a.sequence - b.sequence) || (a.label < b.label ? -1 : a.label > b.label ? 1 : 0));
        dataset.portions.set(id, list);
    }
    return dataset;
}

export async function loadDataset(source, dir, selection) {
    return source.format === 'json'
        ? loadFoundation(source, dir, selection)
        : loadCsvDataset(source, dir, selection);
}
