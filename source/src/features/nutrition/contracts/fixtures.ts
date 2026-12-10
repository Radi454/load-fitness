/* Small shared fixtures for the nutrition contracts.
 *
 * These are the plan's §4 reference numbers plus the awkward cases the contract
 * has to survive. Paths A, B and C test against these, so a change here is a
 * contract change: tell the other paths before you make it. */
import type { FoodRevision, MeasureUnit, Portion } from './foods';
import type { DayTotals, EntrySnapshot, FoodLogEntry, Quantity, ResolvedQuantity, SavedMeal } from './log';
import { resolveQuantity } from './log';

const USDA: FoodRevision['source'] = {
    provider: 'usda_foundation',
    datasetVersion: 'fixture',
    recordId: 'fixture-1',
    license: 'CC0-1.0',
};

const portion = (id: string, en: string, ar: string | null, amount: number | null, unit: MeasureUnit = 'g'): Portion =>
    ({ id, label: { en, ar }, amount, unit, source: 'usda' });

/** The frozen copy an entry or a saved meal carries. */
export function snapshotOf(food: FoodRevision): EntrySnapshot {
    return {
        name: food.names,
        preparation: food.preparation,
        basis: food.basis,
        nutrients: food.nutrients,
        valueStatus: food.valueStatus,
        source: food.source,
    };
}

/** The plan's reference item: per 100 g, 20 g protein, 30 g carbs, 10 g fat,
 *  5 mg iron, 275 kcal from the source. */
export const REFERENCE_FOOD: FoodRevision = {
    foodId: 'fixture-reference',
    revision: 1,
    names: { en: 'Reference food', ar: 'صنف مرجعي', aliases: [] },
    preparation: 'cooked',
    source: USDA,
    valueStatus: 'analyzed',
    basis: { kind: 'per_100_g' },
    nutrients: {
        energy_kcal: 275,
        protein_g: 20,
        carb_g: 30,
        fat_g: 10,
        iron: 5,
        fiber_g: 4,
        sodium: 300,
    },
    portions: [portion('p-ref-1', 'one cup', 'كوب', 150)],
    reviewedAt: '2026-12-10T00:00:00.000Z',
};

/** Same food with iron missing: the day total must say it is incomplete. */
export const REFERENCE_NO_IRON: FoodRevision = {
    ...REFERENCE_FOOD,
    foodId: 'fixture-no-iron',
    revision: 1,
    names: { en: 'Reference food, iron unknown', ar: 'صنف مرجعي بدون حديد', aliases: [] },
    nutrients: { ...REFERENCE_FOOD.nutrients, iron: null },
    portions: [],
};

/** Same food with a measured zero for iron: zero is a value, not a gap. */
export const REFERENCE_ZERO_IRON: FoodRevision = {
    ...REFERENCE_FOOD,
    foodId: 'fixture-zero-iron',
    revision: 1,
    names: { en: 'Reference food, no iron', ar: 'صنف مرجعي بدون حديد (صفر)', aliases: [] },
    nutrients: { ...REFERENCE_FOOD.nutrients, iron: 0 },
    portions: [],
};

/** A drink: basis is per 100 ml, which is not the same thing as per 100 g. */
export const PER_100ML_FOOD: FoodRevision = {
    foodId: 'fixture-drink',
    revision: 1,
    names: { en: 'Reference drink', ar: 'مشروب مرجعي', aliases: [] },
    preparation: 'unspecified',
    source: { ...USDA, provider: 'usda_sr_legacy', recordId: 'fixture-2' },
    valueStatus: 'analyzed',
    basis: { kind: 'per_100_ml' },
    nutrients: { energy_kcal: 40, protein_g: 0, carb_g: 10, fat_g: 0, calcium: 120 },
    portions: [portion('p-drink-1', 'one glass', 'كوب', 250, 'ml')],
};

/** A label that states its numbers per serving, with no documented portion weight. */
export const LABEL_PER_SERVING: FoodRevision = {
    foodId: 'fixture-label',
    revision: 1,
    names: { en: 'Reference bar', ar: 'بار مرجعي', aliases: [] },
    preparation: 'unspecified',
    source: { provider: 'manual', datasetVersion: 'fixture', recordId: 'fixture-3', license: 'n/a' },
    valueStatus: 'label',
    basis: { kind: 'per_100_g' },
    nutrients: { energy_kcal: 400, protein_g: 30, carb_g: 40, fat_g: 12 },
    portions: [portion('p-bar-1', 'one bar', 'بار واحد', null)],
};

/** A local dish computed from its ingredients, with the cooked weight known. */
export const RECIPE_WITH_COOKED_WEIGHT: FoodRevision = {
    foodId: 'fixture-recipe',
    revision: 1,
    names: { en: 'Reference dish (recipe)', ar: 'طبق مرجعي (وصفة)', aliases: ['طبق'] },
    preparation: 'cooked',
    source: { provider: 'recipe_estimate', datasetVersion: 'fixture', recordId: 'fixture-4', license: 'n/a' },
    valueStatus: 'recipe_estimate',
    basis: { kind: 'per_100_g' },
    nutrients: { energy_kcal: 180, protein_g: 8, carb_g: 20, fat_g: 7, iron: 1.5 },
    portions: [portion('p-recipe-1', 'one serving (1/4 of the pot)', 'حصة (ربع الطبق)', 250)],
};

const entry = (id: string, food: FoodRevision, quantity: Quantity, meal: FoodLogEntry['meal'] = 'lunch'): FoodLogEntry => ({
    id,
    date: '2026-12-10',
    createdAt: '2026-12-10T10:00:00.000Z',
    meal,
    foodId: food.foodId,
    foodRevision: food.revision,
    quantity,
    resolved: resolveQuantity(food, quantity),
    snapshot: snapshotOf(food),
});

/** 150 g of the reference food. */
export const ENTRY_REFERENCE_150: FoodLogEntry = entry('entry-1', REFERENCE_FOOD, { amount: 150, unit: 'g' });
/** 100 g of the same food with iron unknown. */
export const ENTRY_NO_IRON_100: FoodLogEntry = entry('entry-2', REFERENCE_NO_IRON, { amount: 100, unit: 'g' }, 'dinner');
/** 100 g of the same food with a measured zero iron. */
export const ENTRY_ZERO_IRON_100: FoodLogEntry = entry('entry-3', REFERENCE_ZERO_IRON, { amount: 100, unit: 'g' }, 'breakfast');
/** 250 ml of the per-100 ml drink: the user's own acceptance case. */
export const ENTRY_DRINK_250ML: FoodLogEntry = entry('entry-4', PER_100ML_FOOD, { amount: 250, unit: 'ml' }, 'breakfast');
/** One documented glass (250 ml) of the same drink, entered as a portion. */
export const ENTRY_DRINK_ONE_GLASS: FoodLogEntry = entry('entry-5', PER_100ML_FOOD, { amount: 1, unit: 'portion', portionId: 'p-drink-1' }, 'lunch');

const savedItem = (food: FoodRevision, quantity: Quantity) => ({
    foodId: food.foodId,
    foodRevision: food.revision,
    quantity,
    resolved: resolveQuantity(food, quantity),
    snapshot: snapshotOf(food),
});

export const SAVED_MEAL: SavedMeal = {
    id: 'saved-1',
    name: 'Usual breakfast',
    createdAt: '2026-12-10T07:00:00.000Z',
    items: [
        savedItem(REFERENCE_FOOD, { amount: 150, unit: 'g' }),
        savedItem(PER_100ML_FOOD, { amount: 250, unit: 'ml' }),
    ],
};

/** The day totals the plan's reference test describes. Path B's summarizeDay
 *  must produce exactly these for ENTRY_REFERENCE_150 alone. */
export const EXPECTED_150_G = {
    /** 150 g of the reference food. */
    nutrients: { protein_g: 30, carb_g: 45, fat_g: 15, iron: 7.5, energy_kcal: 412.5 },
    /** 120 / 180 / 135 kcal from 4/4/9, share of 435. */
    macroKcal: { protein: 120, carb: 180, fat: 135 },
    macroEnergyShare: { protein: 27.6, carb: 41.4, fat: 31.0 },
} as const;

/** 250 ml of a per-100 ml product: x2.5 of the basis, with no density invented. */
export const EXPECTED_DRINK_250ML = { energy_kcal: 100, carb_g: 25, calcium: 300, protein_g: 0 } as const;

/** Totals for a day holding ENTRY_REFERENCE_150 and ENTRY_NO_IRON_100:
 *  iron is 7.5 mg and one entry had no value for it. */
export const EXPECTED_DAY_WITH_GAP: Pick<DayTotals, 'entries'> & { iron: { total: number; missingEntries: number } } = {
    entries: 2,
    iron: { total: 7.5, missingEntries: 1 },
};
