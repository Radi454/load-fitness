/* Path B's arithmetic, against the plan's §4 reference cases.
 *
 * Every number here comes from the plan or from the shared fixtures, so a change
 * that breaks the reference arithmetic fails loudly. */
import test from 'node:test';
import assert from 'node:assert/strict';

import { NUTRIENTS, UnitError, convertMass } from '../src/features/nutrition/contracts/nutrients';
import { localDateKey, resolveQuantity } from '../src/features/nutrition/contracts/log';
import type { FoodLogEntry, MealSlot, Quantity } from '../src/features/nutrition/contracts/log';
import type { FoodRevision } from '../src/features/nutrition/contracts/foods';
import {
    ENTRY_DRINK_250ML, ENTRY_NO_IRON_100, ENTRY_REFERENCE_150, EXPECTED_150_G, EXPECTED_DAY_WITH_GAP,
    EXPECTED_DRINK_250ML, LABEL_PER_SERVING, PER_100ML_FOOD, RECIPE_WITH_COOKED_WEIGHT, REFERENCE_FOOD,
    REFERENCE_NO_IRON, REFERENCE_ZERO_IRON, snapshotOf,
} from '../src/features/nutrition/contracts/fixtures';
import {
    DaySummaryError, QuantityInputError, calculatePortion, makeQuantity, parseAmountInput, summarizeDay,
} from '../src/features/nutrition/domain/index';

function entryOf(
    id: string,
    food: FoodRevision,
    quantity: Quantity,
    extra: { date?: string; createdAt?: string; meal?: MealSlot } = {},
): FoodLogEntry {
    return {
        id,
        date: extra.date ?? '2026-12-10',
        createdAt: extra.createdAt ?? '2026-12-10T10:00:00.000Z',
        meal: extra.meal ?? 'lunch',
        foodId: food.foodId,
        foodRevision: food.revision,
        quantity,
        resolved: resolveQuantity(food, quantity),
        snapshot: snapshotOf(food),
    };
}

/* ---------------- the plan's reference item ---------------- */

test('150 g of the reference food gives 30/45/15, 7.5 mg iron and 412.5 kcal', () => {
    const portion = calculatePortion(REFERENCE_FOOD, { amount: 150, unit: 'g' });
    assert.equal(portion.nutrients.protein_g, EXPECTED_150_G.nutrients.protein_g);
    assert.equal(portion.nutrients.carb_g, EXPECTED_150_G.nutrients.carb_g);
    assert.equal(portion.nutrients.fat_g, EXPECTED_150_G.nutrients.fat_g);
    assert.equal(portion.nutrients.iron, EXPECTED_150_G.nutrients.iron);
    assert.equal(portion.nutrients.energy_kcal, EXPECTED_150_G.nutrients.energy_kcal, '412.5 before any display rounding');
    assert.equal(portion.energy.kcal, 412.5);
    assert.equal(portion.energy.estimatedFromMacros, false, 'the source has kcal, so nothing is estimated');
    assert.deepEqual(portion.macroKcal, EXPECTED_150_G.macroKcal);
    assert.deepEqual(portion.macroEnergyShare, EXPECTED_150_G.macroEnergyShare);
    assert.deepEqual(portion.resolved, { amount: 150, unit: 'g' }, 'the quantity keeps its own unit');
});

test('the macro share is a share of macro energy, so it is not the label energy', () => {
    const portion = calculatePortion(REFERENCE_FOOD, { amount: 150, unit: 'g' });
    const macroTotal = 435;
    assert.equal(portion.macroKcal!.protein + portion.macroKcal!.carb + portion.macroKcal!.fat, macroTotal);
    assert.notEqual(portion.energy.kcal, macroTotal, 'the 4/4/9 estimate differs from the label on purpose');
    assert.equal(portion.macroEnergyShare!.protein, 27.6);
    assert.equal(portion.macroEnergyShare!.carb, 41.4);
    assert.equal(portion.macroEnergyShare!.fat, 31.0);
});

test('a day holding the reference entry totals exactly the fixture', () => {
    const day = summarizeDay([ENTRY_REFERENCE_150]);
    assert.equal(day.date, '2026-12-10');
    assert.equal(day.entries, 1);
    for (const [id, value] of Object.entries(EXPECTED_150_G.nutrients)) {
        assert.equal(day.nutrients[id as 'protein_g']!.total, value, `${id} total`);
        assert.equal(day.nutrients[id as 'protein_g']!.missingEntries, 0, `${id} is complete`);
        assert.equal(day.nutrients[id as 'protein_g']!.knownEntries, 1);
    }
    assert.deepEqual(day.macroEnergyShare, EXPECTED_150_G.macroEnergyShare);
    assert.equal(day.energy.kcal, 412.5);
    assert.equal(day.energy.estimatedFromMacros, false);
    assert.deepEqual(day.energyBreakdown, { fromSource: 1, fromMacros: 0, unknown: 0 });
});

/* ---------------- missing, zero, and the day total ---------------- */

test('a food with no iron value makes the total incomplete, not wrong', () => {
    const day = summarizeDay([ENTRY_REFERENCE_150, ENTRY_NO_IRON_100]);
    assert.equal(day.entries, EXPECTED_DAY_WITH_GAP.entries);
    assert.equal(day.nutrients.iron!.total, EXPECTED_DAY_WITH_GAP.iron.total, '7.5 mg from the entry that had a value');
    assert.equal(day.nutrients.iron!.missingEntries, EXPECTED_DAY_WITH_GAP.iron.missingEntries, 'one entry had no value');
    assert.equal(day.nutrients.iron!.knownEntries, 1);
    assert.equal(day.energy.kcal, 412.5 + 275);
});

test('an explicit zero is a value, so the day stays complete for that nutrient', () => {
    const zero = entryOf('entry-zero', REFERENCE_ZERO_IRON, { amount: 100, unit: 'g' });
    const day = summarizeDay([zero]);
    assert.equal(day.nutrients.iron!.total, 0);
    assert.equal(day.nutrients.iron!.missingEntries, 0, 'a measured zero is not a gap');
    assert.equal(day.nutrients.iron!.knownEntries, 1);
});

test('a nutrient nobody recorded is reported as missing in every entry', () => {
    const day = summarizeDay([ENTRY_REFERENCE_150]);
    assert.equal(day.nutrients.vitamin_d!.knownEntries, 0);
    assert.equal(day.nutrients.vitamin_d!.total, 0);
    assert.equal(day.nutrients.vitamin_d!.missingEntries, 1);
});

/* ---------------- units ---------------- */

test('a per-100 ml entry stays in millilitres and needs no density', () => {
    const day = summarizeDay([ENTRY_DRINK_250ML]);
    assert.equal(day.nutrients.energy_kcal!.total, EXPECTED_DRINK_250ML.energy_kcal);
    assert.equal(day.nutrients.carb_g!.total, EXPECTED_DRINK_250ML.carb_g);
    assert.equal(day.nutrients.calcium!.total, EXPECTED_DRINK_250ML.calcium);
    assert.equal(day.nutrients.protein_g!.total, 0);
    assert.equal(day.nutrients.protein_g!.missingEntries, 0, 'a zero in the source is a value');
    assert.deepEqual(ENTRY_DRINK_250ML.resolved, { amount: 250, unit: 'ml' });
});

test('a documented 250 ml glass is the same amount as 250 ml typed in', () => {
    const glass = calculatePortion(PER_100ML_FOOD, { amount: 1, unit: 'portion', portionId: 'p-drink-1' });
    assert.deepEqual(glass.resolved, { amount: 250, unit: 'ml' });
    assert.equal(glass.energy.kcal, EXPECTED_DRINK_250ML.energy_kcal);
});

test('grams and millilitres cross only through a documented density', () => {
    assert.throws(() => calculatePortion(PER_100ML_FOOD, { amount: 100, unit: 'g' }), UnitError);
    const withDensity: FoodRevision = { ...PER_100ML_FOOD, density: { gramsPerMl: 1.02, source: 'label' } };
    const portion = calculatePortion(withDensity, { amount: 102, unit: 'g' });
    assert.deepEqual(portion.resolved, { amount: 100, unit: 'ml' });
    assert.equal(portion.energy.kcal, 40);
});

test('a per-serving label with no portion weight is refused, and grams still work', () => {
    assert.throws(() => calculatePortion(LABEL_PER_SERVING, { amount: 1, unit: 'portion', portionId: 'p-bar-1' }), UnitError);
    const half = calculatePortion(LABEL_PER_SERVING, { amount: 50, unit: 'g' });
    assert.equal(half.energy.kcal, 200);
    assert.equal(half.nutrients.protein_g, 15);
});

test('mg and µg stay apart, and RAE and DFE are named in the id', () => {
    assert.equal(NUTRIENTS.iron.unit, 'mg');
    assert.equal(NUTRIENTS.vitamin_d.unit, 'µg');
    assert.equal(NUTRIENTS.vitamin_a_rae.unit, 'µg');
    assert.equal(NUTRIENTS.folate_dfe.unit, 'µg');
    assert.match(NUTRIENTS.vitamin_a_rae.label.en, /RAE/);
    assert.match(NUTRIENTS.folate_dfe.label.en, /DFE/);
    assert.equal(convertMass(1, 'mg', 'µg'), 1000);

    const day = summarizeDay([ENTRY_REFERENCE_150]);
    /* Iron is mg and vitamin D is µg: they are separate totals and nothing adds
       them together. */
    assert.equal(day.nutrients.iron!.total, 7.5);
    assert.equal(day.nutrients.vitamin_d!.knownEntries, 0);
    assert.ok(!('vitamin_a' in day.nutrients), 'there is no combined vitamin A total');
});

/* ---------------- energy: source, estimate, hidden share ---------------- */

test('the 4/4/9 estimate is used only when the source has no kcal', () => {
    const noKcal: FoodRevision = {
        ...REFERENCE_FOOD,
        foodId: 'fixture-no-kcal',
        nutrients: { ...REFERENCE_FOOD.nutrients, energy_kcal: null },
    };
    const portion = calculatePortion(noKcal, { amount: 150, unit: 'g' });
    assert.equal(portion.energy.kcal, 435, '120 + 180 + 135');
    assert.equal(portion.energy.estimatedFromMacros, true);
    assert.equal(portion.nutrients.energy_kcal, null, 'no source value is invented');
});

test('a day with an estimated entry says the energy is an estimate', () => {
    const noKcal: FoodRevision = {
        ...REFERENCE_FOOD,
        foodId: 'fixture-no-kcal',
        nutrients: { ...REFERENCE_FOOD.nutrients, energy_kcal: null },
    };
    const day = summarizeDay([ENTRY_REFERENCE_150, entryOf('entry-est', noKcal, { amount: 100, unit: 'g' })]);
    assert.equal(day.energy.kcal, 412.5 + 290);
    assert.equal(day.energy.estimatedFromMacros, true);
    assert.deepEqual(day.energyBreakdown, { fromSource: 1, fromMacros: 1, unknown: 0 });
    assert.equal(day.nutrients.energy_kcal!.total, 412.5, 'the source-only total stays separate');
    assert.equal(day.nutrients.energy_kcal!.missingEntries, 1);
});

test('no kcal and an incomplete macro set leaves the energy unknown', () => {
    const unknown: FoodRevision = {
        ...REFERENCE_FOOD,
        foodId: 'fixture-unknown-energy',
        nutrients: { ...REFERENCE_FOOD.nutrients, energy_kcal: null, fat_g: null },
    };
    const portion = calculatePortion(unknown, { amount: 150, unit: 'g' });
    assert.equal(portion.energy.kcal, null);
    assert.equal(portion.energy.estimatedFromMacros, false);
    assert.equal(portion.macroEnergyShare, null, 'a share needs all three macros');

    const day = summarizeDay([entryOf('entry-unknown', unknown, { amount: 150, unit: 'g' })]);
    assert.equal(day.energy.kcal, null);
    assert.equal(day.energy.estimatedFromMacros, false);
    assert.deepEqual(day.energyBreakdown, { fromSource: 0, fromMacros: 0, unknown: 1 });
});

test('the macro share is hidden when a macro is missing', () => {
    const noFat: FoodRevision = {
        ...REFERENCE_FOOD,
        foodId: 'fixture-no-fat',
        nutrients: { ...REFERENCE_FOOD.nutrients, fat_g: null },
    };
    assert.equal(calculatePortion(noFat, { amount: 100, unit: 'g' }).macroEnergyShare, null);
    const day = summarizeDay([
        ENTRY_REFERENCE_150,
        entryOf('entry-no-fat', noFat, { amount: 100, unit: 'g' }),
    ]);
    assert.equal(day.macroEnergyShare, null, 'one entry with a missing macro hides the day share');
});

test('the macro share is hidden when the 4/4/9 total is zero', () => {
    const empty: FoodRevision = {
        ...REFERENCE_FOOD,
        foodId: 'fixture-empty-macros',
        nutrients: { energy_kcal: 10, protein_g: 0, carb_g: 0, fat_g: 0, iron: 0 },
    };
    const portion = calculatePortion(empty, { amount: 100, unit: 'g' });
    assert.deepEqual(portion.macroKcal, { protein: 0, carb: 0, fat: 0 });
    assert.equal(portion.macroEnergyShare, null, 'a share of nothing is not shown');
    assert.equal(portion.energy.kcal, 10, 'the source value still stands');
});

/* ---------------- recipe weight ---------------- */

test('a recipe with a cooked weight is measured per gram or per serving', () => {
    const hundred = calculatePortion(RECIPE_WITH_COOKED_WEIGHT, { amount: 100, unit: 'g' });
    assert.equal(hundred.energy.kcal, 180);
    assert.equal(hundred.nutrients.iron, 1.5);

    const serving = calculatePortion(RECIPE_WITH_COOKED_WEIGHT, { amount: 1, unit: 'portion', portionId: 'p-recipe-1' });
    assert.deepEqual(serving.resolved, { amount: 250, unit: 'g' });
    assert.equal(serving.energy.kcal, 450);
    assert.equal(serving.nutrients.protein_g, 20);
    assert.equal(serving.nutrients.iron, 3.75);
});

/* ---------------- the midnight boundary ---------------- */

test('a late entry stays on the local day it was logged on', () => {
    const late = new Date(2026, 11, 10, 23, 40, 0);
    const early = new Date(2026, 11, 11, 0, 20, 0);
    const lateEntry = entryOf('late', REFERENCE_FOOD, { amount: 100, unit: 'g' }, { date: localDateKey(late), createdAt: late.toISOString() });
    const earlyEntry = entryOf('early', REFERENCE_FOOD, { amount: 50, unit: 'g' }, { date: localDateKey(early), createdAt: early.toISOString() });

    assert.equal(lateEntry.date, '2026-12-10');
    assert.equal(earlyEntry.date, '2026-12-11');
    assert.equal(summarizeDay([lateEntry]).nutrients.energy_kcal!.total, 275);
    assert.equal(summarizeDay([earlyEntry]).nutrients.energy_kcal!.total, 137.5);
});

test('two dates in one call are refused instead of merged', () => {
    const one = entryOf('a', REFERENCE_FOOD, { amount: 100, unit: 'g' }, { date: '2026-12-10' });
    const two = entryOf('b', REFERENCE_FOOD, { amount: 100, unit: 'g' }, { date: '2026-12-11' });
    assert.throws(() => summarizeDay([one, two]), DaySummaryError);
    assert.throws(() => summarizeDay([one, two], { date: '2026-12-10' }), /one day at a time/);
    assert.equal(summarizeDay([one], { date: '2026-12-10' }).entries, 1);
});

test('an empty day needs its date and totals zero', () => {
    assert.throws(() => summarizeDay([]), DaySummaryError);
    const day = summarizeDay([], { date: '2026-12-10' });
    assert.equal(day.entries, 0);
    assert.equal(day.energy.kcal, 0);
    assert.equal(day.macroEnergyShare, null);
    assert.equal(day.nutrients.protein_g!.total, 0);
    assert.equal(day.nutrients.protein_g!.missingEntries, 0);
});

/* ---------------- historical immutability ---------------- */

test('a catalog update does not change a logged portion', () => {
    const logged = entryOf('pinned', REFERENCE_FOOD, { amount: 150, unit: 'g' });
    const updated: FoodRevision = {
        ...REFERENCE_FOOD,
        revision: 2,
        nutrients: { ...REFERENCE_FOOD.nutrients, protein_g: 25, energy_kcal: 300 },
    };

    const before = summarizeDay([logged]);
    const after = summarizeDay([JSON.parse(JSON.stringify(logged))]);
    assert.equal(before.nutrients.protein_g!.total, 30);
    assert.deepEqual(after.nutrients, before.nutrients, 'the entry carries its own frozen numbers');
    assert.equal(logged.foodRevision, 1, 'the entry still names the revision it used');

    const fromUpdatedCatalog = calculatePortion(updated, { amount: 150, unit: 'g' });
    assert.equal(fromUpdatedCatalog.nutrients.protein_g, 37.5, 'the new revision is a different food revision');
    assert.equal(fromUpdatedCatalog.foodRevision, 2);
});

test('an entry whose resolved unit disagrees with its snapshot is refused', () => {
    const broken = { ...ENTRY_DRINK_250ML, resolved: { amount: 250, unit: 'g' as const } };
    assert.throws(() => summarizeDay([broken]), DaySummaryError);
});

/* ---------------- input ---------------- */

test('amounts accept Arabic digits, a decimal comma and thousands separators', () => {
    assert.equal(parseAmountInput('150'), 150);
    assert.equal(parseAmountInput('١٥٠'), 150);
    assert.equal(parseAmountInput('۱۵۰'), 150);
    assert.equal(parseAmountInput('15٫5'), 15.5);
    assert.equal(parseAmountInput('1,5'), 1.5);
    assert.equal(parseAmountInput('1,234.5'), 1234.5);
    assert.equal(parseAmountInput('1٬234'), 1234);
    assert.equal(parseAmountInput(' 250 '), 250);
    assert.equal(parseAmountInput(150), 150);
});

test('amounts refuse signs, letters, infinities and zero', () => {
    assert.throws(() => parseAmountInput('-5'), QuantityInputError);
    assert.throws(() => parseAmountInput('abc'), QuantityInputError);
    assert.throws(() => parseAmountInput('Infinity'), QuantityInputError);
    assert.throws(() => parseAmountInput('1e5'), QuantityInputError);
    assert.throws(() => parseAmountInput(''), QuantityInputError);
    assert.throws(() => parseAmountInput('0'), QuantityInputError);
    assert.throws(() => parseAmountInput(Number.NaN), QuantityInputError);
    assert.throws(() => parseAmountInput(Number.POSITIVE_INFINITY), QuantityInputError);
});

test('a quantity keeps the unit that was typed, including a portion count', () => {
    assert.deepEqual(makeQuantity({ amount: '150', unit: 'g' }), { amount: 150, unit: 'g' });
    assert.deepEqual(makeQuantity({ amount: '٢٥٠', unit: 'ml' }), { amount: 250, unit: 'ml' });
    assert.deepEqual(
        makeQuantity({ amount: '2', unit: 'portion', portionId: 'p-ref-1' }),
        { amount: 2, unit: 'portion', portionId: 'p-ref-1' },
    );
    assert.throws(() => makeQuantity({ amount: '2', unit: 'portion' }), QuantityInputError);
    assert.throws(() => makeQuantity({ amount: '2', unit: 'cup' }), QuantityInputError);
});

test('calculatePortion refuses a zero or negative quantity', () => {
    assert.throws(() => calculatePortion(REFERENCE_FOOD, { amount: 0, unit: 'g' }), QuantityInputError);
    assert.throws(() => calculatePortion(REFERENCE_FOOD, { amount: -10, unit: 'g' }), QuantityInputError);
});
