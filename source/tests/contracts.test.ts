import test from 'node:test';
import assert from 'node:assert/strict';
import {
    KCAL_PER_GRAM, MACRO_IDS, NUTRIENTS, NUTRIENT_IDS, UnitError, convertMass, isKnown, scaleNutrients, toCanonical,
} from '../src/features/nutrition/contracts/nutrients';
import { localDateKey, isValidDateKey, resolveQuantity } from '../src/features/nutrition/contracts/log';
import { basisUnit, convertMeasure } from '../src/features/nutrition/contracts/foods';
import {
    DEFAULT_NUTRITION_SETTINGS, MODE_COPY, assertModeAllowed, isFreshDevice, settingsAfter,
} from '../src/features/nutrition/contracts/backup';
import {
    ENTRY_DRINK_250ML, ENTRY_DRINK_ONE_GLASS, EXPECTED_150_G, EXPECTED_DRINK_250ML, LABEL_PER_SERVING,
    PER_100ML_FOOD, REFERENCE_FOOD, REFERENCE_NO_IRON, REFERENCE_ZERO_IRON, SAVED_MEAL,
} from '../src/features/nutrition/contracts/fixtures';

test('every nutrient has a definition, a canonical unit and a USDA mapping', () => {
    for (const id of NUTRIENT_IDS) {
        const def = NUTRIENTS[id];
        assert.ok(def, `missing definition for ${id}`);
        assert.equal(def.id, id);
        assert.ok(['kcal', 'g', 'mg', 'µg'].includes(def.unit), `${id} has unit ${def.unit}`);
        assert.ok(def.usda.length >= 1, `${id} has no USDA mapping`);
        assert.ok(def.label.en && def.label.ar, `${id} is missing a label`);
    }
});

test('the USDA crosswalk has no duplicate ids or numbers', () => {
    const numbers = new Set<string>();
    const ids = new Set<number>();
    for (const id of NUTRIENT_IDS) {
        for (const map of NUTRIENTS[id].usda) {
            assert.ok(!numbers.has(map.nutrientNumber), `duplicate USDA number ${map.nutrientNumber} (${id})`);
            assert.ok(!ids.has(map.fdcId), `duplicate FDC nutrient id ${map.fdcId} (${id})`);
            numbers.add(map.nutrientNumber);
            ids.add(map.fdcId);
        }
    }
});

test('mass units convert inside their dimension and round-trip', () => {
    assert.equal(convertMass(1, 'g', 'mg'), 1000);
    assert.equal(convertMass(1000, 'mg', 'g'), 1);
    assert.equal(convertMass(1, 'mg', 'µg'), 1000);
    assert.equal(convertMass(2500, 'µg', 'mg'), 2.5);
    assert.ok(Math.abs(convertMass(convertMass(7.5, 'mg', 'µg'), 'µg', 'mg') - 7.5) < 1e-12);
});

test('IU and cross-dimension conversions are refused, not guessed', () => {
    assert.throws(() => toCanonical('vitamin_d', 400, 'IU'), UnitError);
    assert.throws(() => toCanonical('energy_kcal', 275, 'g'), UnitError);
    assert.throws(() => convertMass(1, 'g', 'kcal' as never), UnitError);
});

test('toCanonical keeps the canonical unit and converts mass', () => {
    assert.equal(toCanonical('iron', 5, 'mg'), 5);
    assert.equal(toCanonical('iron', 5000, 'µg'), 5);
    assert.equal(toCanonical('calcium', 1, 'g'), 1000);
});

test('missing is null and zero is a value', () => {
    assert.equal(isKnown(0), true);
    assert.equal(isKnown(null), false);
    assert.equal(isKnown(undefined), false);
    assert.equal(isKnown(Number.NaN), false);
    const scaled = scaleNutrients({ iron: 0, calcium: null, protein_g: 20 }, 100, 150);
    assert.equal(scaled.iron, 0, 'a measured zero must survive scaling');
    assert.equal(scaled.calcium, null, 'an unknown value must stay unknown');
    assert.equal(scaled.protein_g, 30);
});

test("the plan's reference arithmetic holds at 150 g", () => {
    const scaled = scaleNutrients(REFERENCE_FOOD.nutrients, 100, 150);
    assert.equal(scaled.protein_g, EXPECTED_150_G.nutrients.protein_g);
    assert.equal(scaled.carb_g, EXPECTED_150_G.nutrients.carb_g);
    assert.equal(scaled.fat_g, EXPECTED_150_G.nutrients.fat_g);
    assert.equal(scaled.iron, EXPECTED_150_G.nutrients.iron);
    assert.equal(scaled.energy_kcal, EXPECTED_150_G.nutrients.energy_kcal, 'the source kcal, before rounding for display');

    const macroKcal = {
        protein: scaled.protein_g! * KCAL_PER_GRAM.protein_g,
        carb: scaled.carb_g! * KCAL_PER_GRAM.carb_g,
        fat: scaled.fat_g! * KCAL_PER_GRAM.fat_g,
    };
    assert.deepEqual(macroKcal, EXPECTED_150_G.macroKcal);
    const total = macroKcal.protein + macroKcal.carb + macroKcal.fat;
    assert.equal(total, 435, 'the 4/4/9 estimate is not the label energy, by design');

    const share = {
        protein: Math.round((macroKcal.protein / total) * 1000) / 10,
        carb: Math.round((macroKcal.carb / total) * 1000) / 10,
        fat: Math.round((macroKcal.fat / total) * 1000) / 10,
    };
    assert.deepEqual(share, EXPECTED_150_G.macroEnergyShare);
    assert.ok(MACRO_IDS.includes('protein_g'));
});

test('the fixtures keep the gap and the zero apart', () => {
    assert.equal(REFERENCE_NO_IRON.nutrients.iron, null);
    assert.equal(REFERENCE_ZERO_IRON.nutrients.iron, 0);
    assert.notEqual(REFERENCE_NO_IRON.foodId, REFERENCE_ZERO_IRON.foodId);
});

test('a saved meal pins the revision and the values of every item', () => {
    for (const item of SAVED_MEAL.items) {
        assert.ok(Number.isInteger(item.foodRevision) && item.foodRevision >= 1, `${item.foodId} has no revision`);
        assert.ok(item.resolved.amount > 0, `${item.foodId} has no amount`);
        assert.ok(item.snapshot && item.snapshot.nutrients, `${item.foodId} has no frozen snapshot`);
    }
});

test('the quantity keeps the unit it was entered in, grams or millilitres', () => {
    assert.deepEqual(resolveQuantity(REFERENCE_FOOD, { amount: 150, unit: 'g' }), { amount: 150, unit: 'g' });
    assert.equal(basisUnit(PER_100ML_FOOD.basis), 'ml');
    assert.deepEqual(resolveQuantity(PER_100ML_FOOD, { amount: 250, unit: 'ml' }), { amount: 250, unit: 'ml' });
});

test('a documented portion can be in millilitres and resolves to the basis unit', () => {
    assert.deepEqual(resolveQuantity(PER_100ML_FOOD, { amount: 1, unit: 'portion', portionId: 'p-drink-1' }),
        { amount: 250, unit: 'ml' });
    assert.deepEqual(resolveQuantity(REFERENCE_FOOD, { amount: 1, unit: 'portion', portionId: 'p-ref-1' }),
        { amount: 150, unit: 'g' });
});

test('250 ml of a per-100 ml product is x2.5, with no density invented', () => {
    const scaled = scaleNutrients(PER_100ML_FOOD.nutrients, 100, ENTRY_DRINK_250ML.resolved.amount);
    assert.equal(scaled.energy_kcal, EXPECTED_DRINK_250ML.energy_kcal);
    assert.equal(scaled.carb_g, EXPECTED_DRINK_250ML.carb_g);
    assert.equal(scaled.calcium, EXPECTED_DRINK_250ML.calcium);
    assert.equal(scaled.protein_g, 0, 'a measured zero survives');
    assert.deepEqual(ENTRY_DRINK_ONE_GLASS.resolved, ENTRY_DRINK_250ML.resolved,
        'one documented 250 ml glass is the same entry as 250 ml typed in');
});

test('grams and millilitres only cross with a documented density', () => {
    assert.throws(() => resolveQuantity(PER_100ML_FOOD, { amount: 100, unit: 'g' }), UnitError);
    assert.throws(() => convertMeasure(100, 'g', 'ml'), UnitError);
    const withDensity = { ...PER_100ML_FOOD, density: { gramsPerMl: 1.02, source: 'label' } };
    assert.equal(convertMeasure(102, 'g', 'ml', withDensity.density), 100);
    assert.deepEqual(resolveQuantity(withDensity, { amount: 102, unit: 'g' }), { amount: 100, unit: 'ml' });
    assert.throws(() => convertMeasure(1, 'ml', 'g', { gramsPerMl: 0, source: 'bogus' }), UnitError);
});

test('a portion with no documented amount is refused, not guessed', () => {
    assert.throws(() => resolveQuantity(LABEL_PER_SERVING, { amount: 1, unit: 'portion', portionId: 'p-bar-1' }), UnitError);
});

test('a saved meal can be logged again with the catalog gone', () => {
    /* Nothing here reads a catalog: the item carries the values it was saved with,
       so a removed revision cannot break the repeat. */
    const item = SAVED_MEAL.items[1];
    const scaled = scaleNutrients(item.snapshot.nutrients, 100, item.resolved.amount);
    assert.equal(item.resolved.unit, 'ml');
    assert.equal(scaled.energy_kcal, EXPECTED_DRINK_250ML.energy_kcal);
});

test('an entry survives an export and import round trip', () => {
    const round = JSON.parse(JSON.stringify(ENTRY_DRINK_250ML));
    assert.deepEqual(round, ENTRY_DRINK_250ML);
    assert.equal(round.resolved.unit, 'ml');
    assert.equal(round.quantity.unit, 'ml');
});

test('the log date is the local calendar day, not a UTC slice', () => {
    /* 23:40 local on 10 Dec 2026. A UTC slice would roll this over in any timezone
       east of Greenwich. */
    const late = new Date(2026, 11, 10, 23, 40, 0);
    assert.equal(localDateKey(late), '2026-12-10');
    const early = new Date(2026, 11, 10, 0, 20, 0);
    assert.equal(localDateKey(early), '2026-12-10');
    assert.equal(localDateKey(new Date(2026, 0, 1, 0, 0, 0)), '2026-01-01');
});

test('date keys are validated as real calendar dates', () => {
    assert.equal(isValidDateKey('2026-12-10'), true);
    assert.equal(isValidDateKey('2026-02-30'), false);
    assert.equal(isValidDateKey('2026-13-01'), false);
    assert.equal(isValidDateKey('10-12-2026'), false);
    assert.equal(isValidDateKey('2026-1-1'), false);
});

test('restore brings settings and the calorie target back on a fresh device', () => {
    const device = { sessions: 0, foodEntries: 0, onboarded: false };
    assert.equal(isFreshDevice(device), true);
    assert.doesNotThrow(() => assertModeAllowed('restore', device));
    const file = { lang: 'ar', unit: 'kg', nutrition: { targetKcal: 2000, showCard: true } };
    const deviceSettings = { lang: 'en', unit: 'kg', nutrition: { ...DEFAULT_NUTRITION_SETTINGS } };
    const after = settingsAfter('restore', deviceSettings, file);
    assert.equal(after.lang, 'ar');
    assert.equal(after.nutrition.targetKcal, 2000, 'the calorie target must come back');
});

test('merge on a device with history keeps that device settings', () => {
    const device = { sessions: 12, foodEntries: 40, onboarded: true };
    assert.equal(isFreshDevice(device), false);
    const deviceSettings = { lang: 'ar', unit: 'kg', nutrition: { targetKcal: 1800, showCard: true } };
    const fileSettings = { lang: 'en', unit: 'lb', nutrition: { targetKcal: 2500, showCard: false } };
    const after = settingsAfter('merge', deviceSettings, fileSettings);
    assert.deepEqual(after, deviceSettings);
});

test('restore is refused over existing history, merge is not', () => {
    const device = { sessions: 1, foodEntries: 0, onboarded: true };
    assert.throws(() => assertModeAllowed('restore', device), /merge/);
    assert.doesNotThrow(() => assertModeAllowed('merge', device));
});

test('the two operations have two names and say whether they replace settings', () => {
    assert.notEqual(MODE_COPY.restore.key, MODE_COPY.merge.key);
    assert.equal(MODE_COPY.restore.replacesSettings, true);
    assert.equal(MODE_COPY.merge.replacesSettings, false);
    assert.ok(MODE_COPY.restore.ar && MODE_COPY.merge.ar);
});
