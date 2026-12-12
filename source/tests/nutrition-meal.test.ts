/* The meal being built and the home recipe (plan §3).
 *
 * What these pin:
 * - a meal of five, or six, or sixty items is a normal meal: the tray has no cap,
 *   every item keeps its place, and the running total counts all of them;
 * - a nutrient one item does not know makes the total unknown instead of quietly
 *   smaller;
 * - «خلصت» is one transaction: five entries land whole, and a failure on the third
 *   leaves none of them;
 * - a recipe's per-100 values are the ingredients' totals over the cooked weight,
 *   one serving is that divided by the serving count, and the record keeps the
 *   ingredient list it came from;
 * - a backup may only put back a recipe the recipe path could have produced. */
import test from 'node:test';
import assert from 'node:assert/strict';

import { createFakeIndexedDb } from './fake-idb';
import type { FakeFailureContext } from './fake-idb';
import { createNutritionStore } from '../src/features/nutrition/storage/index';
import { buildRecipeRevision, recipeFoodId } from '../src/features/nutrition/storage/manual';
import { validateImportedUserFood, validateRecipeBlock } from '../src/features/nutrition/storage/validate';
import { summarizePortions } from '../src/features/nutrition/domain';
import { calculatePortion } from '../src/features/nutrition/domain';
import { resolveQuantity } from '../src/features/nutrition/contracts/log';
import type { FoodLogEntry } from '../src/features/nutrition/contracts/log';
import type { FoodRevision } from '../src/features/nutrition/contracts/foods';
import { NUTRIENT_IDS } from '../src/features/nutrition/contracts/nutrients';
import { REFERENCE_FOOD, snapshotOf } from '../src/features/nutrition/contracts/fixtures';
import { addDraft, draftGrams, draftIngredients, removeDraft, replaceDraft, type DraftItem } from '../src/features/nutrition/ui/draft';
import type { PortionPreview } from '../src/features/nutrition/ui/ports';

/* ------------------------------- fixtures -------------------------------- */

/** A food with only its calories known, which is what the sheet's «سعرات فقط»
 *  form produces: one known value and the rest unknown, never zero. */
function caloriesOnly(foodId: string, kcalPer100: number, macros: { p?: number; c?: number; f?: number } = {}): FoodRevision {
    const nutrients: Record<string, number | null> = {};
    for (const id of NUTRIENT_IDS) nutrients[id] = null;
    nutrients.energy_kcal = kcalPer100;
    if (macros.p !== undefined) nutrients.protein_g = macros.p;
    if (macros.c !== undefined) nutrients.carb_g = macros.c;
    if (macros.f !== undefined) nutrients.fat_g = macros.f;
    return {
        foodId,
        revision: 1,
        names: { en: foodId, ar: null, aliases: [] },
        preparation: 'unspecified',
        source: { provider: 'manual', datasetVersion: 'user', recordId: foodId, license: 'n/a' },
        valueStatus: 'manual',
        basis: { kind: 'per_100_g' },
        nutrients,
        portions: [],
        brand: null,
    };
}

async function previewOf(food: FoodRevision, grams: number): Promise<PortionPreview> {
    return calculatePortion(food, { amount: grams, unit: 'g' });
}

function entryOf(id: string, food: FoodRevision, grams: number): FoodLogEntry {
    const quantity = { amount: grams, unit: 'g' as const };
    return {
        id,
        date: '2026-12-11',
        createdAt: '2026-12-11T08:00:00.000Z',
        meal: 'breakfast',
        foodId: food.foodId,
        foodRevision: food.revision,
        quantity,
        resolved: resolveQuantity(food, quantity),
        snapshot: snapshotOf(food),
    };
}

function freshStore(options: { failWhen?: (context: FakeFailureContext) => boolean } = {}) {
    const fake = createFakeIndexedDb(options.failWhen ? { failWhen: options.failWhen } : {});
    let counter = 0;
    const store = createNutritionStore({
        indexedDB: fake.factory,
        keyRange: fake.keyRange,
        now: () => new Date('2026-12-11T09:00:00.000Z'),
        makeId: () => `gen-${++counter}`,
    });
    return { fake, store };
}

/* ------------------------- the running total (§3) ------------------------ */

test('a five-item meal totals all five, and one unknown value is not a smaller total', async () => {
    const five = [
        caloriesOnly('fino', 266, { p: 8, c: 52, f: 2 }),
        caloriesOnly('halawa', 500, { p: 12, c: 45, f: 30 }),
        caloriesOnly('egg', 155, { p: 13, c: 1, f: 11 }),
        caloriesOnly('cucumber', 13, { p: 0.7, c: 3, f: 0.1 }),
        caloriesOnly('tea', 45, { p: 1.6, c: 5, f: 1.6 }),
    ];
    const grams = [60, 30, 100, 150, 200];
    const previews: PortionPreview[] = [];
    for (let i = 0; i < five.length; i += 1) previews.push(await previewOf(five[i], grams[i]));

    const totals = summarizePortions(previews);
    assert.equal(totals.count, 5);
    /* 0.6*266 + 0.3*500 + 1*155 + 1.5*13 + 2*45 = 159.6 + 150 + 155 + 19.5 + 90 */
    assert.ok(Math.abs((totals.kcal as number) - 574.1) < 1e-9);
    /* 0.6*8 + 0.3*12 + 1*13 + 1.5*0.7 + 2*1.6 = 25.65 */
    assert.ok(Math.abs((totals.protein as number) - 25.65) < 1e-9);
    assert.equal(totals.unknownEnergy, 0);

    /* The same meal with one food that has no calorie value at all. */
    const blank = caloriesOnly('mystery', 0);
    blank.nutrients.energy_kcal = null;
    const withGap = summarizePortions([...previews, await previewOf(blank, 50)]);
    assert.equal(withGap.kcal, null, 'the meal total is unknown, not the four known ones');
    assert.equal(withGap.unknownEnergy, 1);
    assert.equal(withGap.count, 6);
});

test('an empty tray totals zero and an empty day is not a meal', () => {
    const totals = summarizePortions([]);
    assert.deepEqual(totals, { count: 0, kcal: 0, protein: 0, carb: 0, fat: 0, unknownEnergy: 0 });
});

/* ------------------------------ the tray --------------------------------- */

test('the tray takes more than three items, in order, and each one is editable', async () => {
    const foods = ['a', 'b', 'c', 'd', 'e', 'f'].map((id, index) => caloriesOnly(id, 100 + index * 10));
    let draft: DraftItem[] = [];
    for (let i = 0; i < foods.length; i += 1) {
        draft = addDraft(draft, { food: foods[i], quantity: { amount: 10 * (i + 1), unit: 'g' }, amounts: await previewOf(foods[i], 10 * (i + 1)) });
    }
    assert.equal(draft.length, 6, 'no cap in the tray');
    assert.deepEqual(draft.map((item) => item.food.foodId), ['a', 'b', 'c', 'd', 'e', 'f']);
    assert.equal(new Set(draft.map((item) => item.key)).size, 6, 'every row has its own key');

    /* Two portions of the same food are two rows, not one. */
    const twice = addDraft(draft, { food: foods[0], quantity: { amount: 5, unit: 'g' }, amounts: await previewOf(foods[0], 5) });
    assert.equal(twice.length, 7);
    assert.notEqual(twice[6].key, twice[0].key);

    /* The fourth item's quantity changes in place; the fifth comes out. */
    const fourth = draft[3];
    const changed = replaceDraft(draft, fourth.key, { quantity: { amount: 500, unit: 'g' }, amounts: await previewOf(fourth.food, 500) });
    assert.equal(changed[3].key, fourth.key);
    assert.equal(changed[3].quantity.amount, 500);
    assert.deepEqual(changed.map((item) => item.food.foodId), ['a', 'b', 'c', 'd', 'e', 'f'], 'the change kept its place');

    const withoutFifth = removeDraft(changed, changed[4].key);
    assert.deepEqual(withoutFifth.map((item) => item.food.foodId), ['a', 'b', 'c', 'd', 'f']);
    assert.equal(draft.length, 6, 'the original tray is untouched');
});

test('the recipe takes the tray as its ingredients, and refuses millilitres', async () => {
    const solid = caloriesOnly('rice', 130);
    const drink = caloriesOnly('juice', 45);
    drink.basis = { kind: 'per_100_ml' };
    const rice = await previewOf(solid, 200);
    const juice = await calculatePortion(drink, { amount: 250, unit: 'ml' });

    const solids = addDraft(addDraft([], { food: solid, quantity: { amount: 200, unit: 'g' }, amounts: rice }), { food: solid, quantity: { amount: 100, unit: 'g' }, amounts: await previewOf(solid, 100) });
    assert.equal(draftGrams(solids), 300);
    assert.equal(draftIngredients(solids)?.length, 2);

    const mixed = addDraft(solids, { food: drink, quantity: { amount: 250, unit: 'ml' }, amounts: juice });
    assert.equal(draftIngredients(mixed), null, 'a millilitre ingredient needs its own density, so it is refused');
});

/* ----------------------------- the recipe -------------------------------- */

test('a six-ingredient recipe gives the values of one serving, and keeps its ingredients', async () => {
    const ingredients = [
        { food: caloriesOnly('rice', 130, { p: 2.7, c: 28, f: 0.3 }), grams: 300 },
        { food: caloriesOnly('chicken', 165, { p: 31, c: 0, f: 3.6 }), grams: 200 },
        { food: caloriesOnly('oil', 884, { p: 0, c: 0, f: 100 }), grams: 20 },
        { food: caloriesOnly('onion', 40, { p: 1.1, c: 9.3, f: 0.1 }), grams: 100 },
        { food: caloriesOnly('tomato', 18, { p: 0.9, c: 3.9, f: 0.2 }), grams: 150 },
        { food: caloriesOnly('salt', 0, { p: 0, c: 0, f: 0 }), grams: 5 },
    ];

    /* Weighed after cooking: 700 g, cut into 4 servings. */
    const food = buildRecipeRevision({ name: 'Koshari-style rice', items: ingredients, cookedWeightG: 700, servings: 4 });
    assert.equal(food.valueStatus, 'recipe_estimate');
    assert.equal(food.source.provider, 'recipe_estimate');
    assert.equal(food.basis.kind, 'per_100_g');
    assert.equal(food.recipe?.ingredients.length, 6);
    assert.equal(food.recipe?.gramsPerServing, 175);
    assert.equal(food.recipe?.cookedWeightFromIngredients, false);

    /* 300*1.30 + 200*1.65 + 20*8.84 + 100*0.40 + 150*0.18 + 5*0 = 390+330+176.8+40+27 = 963.8 kcal */
    const dishKcal = 963.8;
    assert.ok(Math.abs((food.nutrients.energy_kcal as number) - (dishKcal / 700) * 100) < 1e-9);

    const serving = await calculatePortion(food, { amount: 1, unit: 'portion', portionId: 'serving' });
    assert.equal(serving.resolved.amount, 175);
    assert.ok(Math.abs((serving.energy.kcal as number) - dishKcal / 4) < 1e-9, 'a serving is a quarter of the dish');
    assert.ok(Math.abs((serving.nutrients.protein_g as number) - ((300 * 0.027) + (200 * 0.31) + (100 * 0.011) + (150 * 0.009)) / 4) < 1e-9);

    /* A second serving is twice a serving, and the whole dish is four of them. */
    const two = await calculatePortion(food, { amount: 2, unit: 'portion', portionId: 'serving' });
    assert.ok(Math.abs((two.energy.kcal as number) - dishKcal / 2) < 1e-9);
});

test('a recipe without a weighing uses the ingredients and says so', () => {
    const food = buildRecipeRevision({
        name: 'Lentil soup',
        items: [
            { food: caloriesOnly('lentils', 116), grams: 200 },
            { food: caloriesOnly('water', 0), grams: 400 },
        ],
        cookedWeightG: null,
        servings: 2,
    });
    assert.equal(food.recipe?.cookedWeightG, 600);
    assert.equal(food.recipe?.cookedWeightFromIngredients, true);
    assert.equal(food.recipe?.gramsPerServing, 300);
});

test('a recipe leaves a nutrient unknown when any ingredient is unknown for it', () => {
    const known = caloriesOnly('bread', 265, { p: 9, c: 49, f: 3.2 });
    const unknownProtein = caloriesOnly('jam', 250);
    const food = buildRecipeRevision({
        name: 'Bread and jam',
        items: [{ food: known, grams: 100 }, { food: unknownProtein, grams: 30 }],
        cookedWeightG: 130,
        servings: 1,
    });
    assert.equal(food.nutrients.energy_kcal !== null, true);
    assert.equal(food.nutrients.protein_g, null, 'the jam did not say, so the dish does not claim it');
    assert.equal(food.nutrients.carb_g, null);
});

test('a recipe refuses what it cannot weigh', () => {
    const bread = caloriesOnly('bread', 265, { p: 9 });
    assert.throws(() => buildRecipeRevision({ name: '', items: [{ food: bread, grams: 100 }] }), /name/);
    assert.throws(() => buildRecipeRevision({ name: 'Empty', items: [] }), /at least one ingredient/);
    assert.throws(() => buildRecipeRevision({ name: 'Zero', items: [{ food: bread, grams: 0 }] }), /grams/);
    assert.throws(() => buildRecipeRevision({ name: 'Twice', items: [{ food: bread, grams: 50 }, { food: bread, grams: 50 }] }), /twice/);
    assert.throws(
        () => buildRecipeRevision({ name: 'Bad yield', items: [{ food: bread, grams: 100 }], servings: 0 }),
        /servings/,
    );
    assert.throws(
        () => buildRecipeRevision({ name: 'Bad weight', items: [{ food: bread, grams: 100 }], cookedWeightG: -5 }),
        /cooked weight/,
    );
});

test('a recipe id is stable across saves, so an edit is the next revision', async () => {
    const bread = caloriesOnly('bread', 265, { p: 9 });
    const { store } = freshStore();
    const first = await store.createRecipeFood({ name: 'Toast plate', items: [{ food: bread, grams: 100 }], cookedWeightG: 100, servings: 1 });
    assert.equal(first.created, true);
    assert.equal(first.food.revision, 1);
    assert.equal(first.food.foodId, recipeFoodId('Toast plate'));

    /* The same dish again is the same revision, not a second food. */
    const again = await store.createRecipeFood({ name: 'Toast plate', items: [{ food: bread, grams: 100 }], cookedWeightG: 100, servings: 1 });
    assert.equal(again.created, false);
    assert.equal(again.food.revision, 1);

    /* A changed amount is a new revision of the same food. */
    const changed = await store.createRecipeFood({ name: 'Toast plate', items: [{ food: bread, grams: 150 }], cookedWeightG: 150, servings: 1 });
    assert.equal(changed.food.revision, 2);
    assert.equal((await store.listManualFoods()).length, 1, 'one dish, two revisions');
});

/* ------------------------- the recipe in a backup ------------------------ */

test('a backup may carry a recipe, and only one the recipe path could have made', () => {
    const bread = caloriesOnly('bread', 265, { p: 9 });
    const recipe = buildRecipeRevision({ name: 'Toast plate', items: [{ food: bread, grams: 100 }], cookedWeightG: 100, servings: 2 });

    const stored = { ...recipe, revision: 1 };
    const back = validateImportedUserFood(stored);
    assert.equal(back.recipe?.ingredients.length, 1);

    /* A recipe without its ingredients is refused. */
    const { recipe: _dropped, ...noBlock } = stored;
    assert.throws(() => validateImportedUserFood(noBlock), /ingredients it was built from/);

    /* A typed food cannot smuggle a recipe block in. */
    assert.throws(
        () => validateImportedUserFood({ ...caloriesOnly('mystery', 100), recipe: stored.recipe }),
        /not a recipe/,
    );

    /* A file cannot claim a serving size its own weight and count contradict. */
    const lying = validateRecipeBlock({ ...stored.recipe, gramsPerServing: 999 });
    assert.equal(lying.gramsPerServing, 50);
});

/* ---------------------- the tray writes as one meal ---------------------- */

test('five entries are written in one transaction', async () => {
    const { store } = freshStore();
    const foods = ['a', 'b', 'c', 'd', 'e'].map((id) => caloriesOnly(id, 100));
    await store.addEntries(foods.map((food, index) => entryOf(`meal-${index}`, food, 100)));

    const day = await store.listByDate('2026-12-11');
    assert.equal(day.length, 5);
    assert.deepEqual(day.map((entry) => entry.id), ['meal-0', 'meal-1', 'meal-2', 'meal-3', 'meal-4']);
});

test('a failure on the third item leaves none of the five', async () => {
    const { store } = freshStore({
        failWhen: (context) => context.store === 'entries' && context.op === 'add' && context.key === 'meal-2',
    });
    const foods = ['a', 'b', 'c', 'd', 'e'].map((id) => caloriesOnly(id, 100));

    await assert.rejects(store.addEntries(foods.map((food, index) => entryOf(`meal-${index}`, food, 100))), /injected failure/);
    assert.equal(await store.countEntries(), 0, 'the meal is written whole or not at all');
});

test('an empty tray and a repeated id are refused before anything is written', async () => {
    const { store } = freshStore();
    const food = caloriesOnly('a', 100);
    await assert.rejects(store.addEntries([]), /at least one entry/);
    await assert.rejects(store.addEntries([entryOf('same', food, 10), entryOf('same', food, 20)]), /twice in one write/);
    assert.equal(await store.countEntries(), 0);
});
