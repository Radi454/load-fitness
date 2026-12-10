/* Typed-in foods ("manual.create") and the brand on a logged entry.
 *
 * §2.3 asks for "أضف من الملصق" and "سعرات فقط"; §3 says a user's own entries
 * stay private. These tests pin the two things that are easy to get wrong: a
 * value the person did not type is unknown (null), never zero, and a double tap
 * does not create a second revision.
 *
 * The brand is not on the contracts yet (the main engineer is adding it to
 * FoodRevision, FoodSummary and the entry snapshot), so storage carries it
 * through a documented extension and these tests keep it from being dropped. */
import test from 'node:test';
import assert from 'node:assert/strict';

import { createFakeIndexedDb } from './fake-idb';
import { createNutritionStore } from '../src/features/nutrition/storage/index';
import type { NutritionStore } from '../src/features/nutrition/storage/index';
import { validateEntry } from '../src/features/nutrition/storage/validate';
import { calculatePortion } from '../src/features/nutrition/domain/index';
import { NUTRIENT_IDS } from '../src/features/nutrition/contracts/nutrients';
import { resolveQuantity } from '../src/features/nutrition/contracts/log';
import type { FoodLogEntry, MealSlot, Quantity } from '../src/features/nutrition/contracts/log';
import type { FoodRevision } from '../src/features/nutrition/contracts/foods';
import { REFERENCE_FOOD, snapshotOf } from '../src/features/nutrition/contracts/fixtures';

function freshStore(): { fake: ReturnType<typeof createFakeIndexedDb>; store: NutritionStore } {
    const fake = createFakeIndexedDb();
    let counter = 0;
    const store = createNutritionStore({
        indexedDB: fake.factory,
        keyRange: fake.keyRange,
        now: () => new Date('2026-12-10T09:00:00.000Z'),
        makeId: () => `gen-${++counter}`,
    });
    return { fake, store };
}

function entryOf(
    id: string,
    food: FoodRevision,
    quantity: Quantity,
    extra: { date?: string; meal?: MealSlot } = {},
): FoodLogEntry {
    return {
        id,
        date: extra.date ?? '2026-12-10',
        createdAt: '2026-12-10T10:00:00.000Z',
        meal: extra.meal ?? 'lunch',
        foodId: food.foodId,
        foodRevision: food.revision,
        quantity,
        resolved: resolveQuantity(food, quantity),
        snapshot: snapshotOf(food),
    };
}

const LABEL = {
    names: { en: 'Greek yoghurt, plain', ar: 'زبادي يوناني سادة', aliases: ['زبادي يوناني'] },
    brand: 'المراعي',
    nutrients: { energy_kcal: 97, protein_g: 9, carb_g: 3.6, fat_g: 5, calcium: 100, sodium: 36 },
};

/* ---------------- typed label ---------------- */

test('a typed label becomes a manual revision with unknown values as null', async () => {
    const { store } = freshStore();
    const result = await store.createManualFood(LABEL);

    assert.equal(result.created, true);
    assert.equal(result.food.revision, 1);
    assert.equal(result.food.valueStatus, 'manual');
    assert.equal(result.food.source.provider, 'manual');
    assert.equal(result.food.source.datasetVersion, 'user');
    assert.equal(result.food.basis.kind, 'per_100_g');
    assert.equal(result.food.preparation, 'unspecified');
    assert.equal(result.food.brand, 'المراعي');
    assert.equal(result.food.reviewedAt, undefined, 'a typed food is not a reviewed one');

    assert.equal(result.food.nutrients.calcium, 100);
    assert.equal(result.food.nutrients.iron, null, 'a label that says nothing about iron is unknown, not zero');
    assert.equal(result.food.nutrients.vitamin_d, null);
    assert.equal(result.food.nutrients.fat_g, 5);

    const portion = calculatePortion(result.food, { amount: 150, unit: 'g' });
    assert.equal(portion.energy.kcal, 145.5);
    assert.equal(portion.nutrients.protein_g, 13.5);
    assert.equal(portion.nutrients.calcium, 150);
    assert.equal(portion.nutrients.iron, null);
});

test('calories only keeps one known nutrient and marks the rest missing', async () => {
    const { store } = freshStore();
    const { food } = await store.createManualFood({ names: { ar: 'كشري البيت' }, caloriesOnly: { energy_kcal: 250 } });

    assert.equal(food.nutrients.energy_kcal, 250);
    const known = NUTRIENT_IDS.filter((id) => food.nutrients[id] !== null && food.nutrients[id] !== undefined);
    assert.deepEqual(known, ['energy_kcal'], 'nothing else is invented');

    const portion = calculatePortion(food, { amount: 100, unit: 'g' });
    assert.equal(portion.energy.kcal, 250);
    assert.equal(portion.energy.estimatedFromMacros, false);
    assert.equal(portion.macroEnergyShare, null, 'no macro share from a calories-only label');

    /* The contract has no nullable `en`, so an Arabic-only label fills it with the
       same text instead of inventing a translation. */
    assert.equal(food.names.ar, 'كشري البيت');
    assert.equal(food.names.en, 'كشري البيت');
});

test('a double tap returns the same revision instead of writing a second one', async () => {
    const { store } = freshStore();
    const first = await store.createManualFood(LABEL);
    const second = await store.createManualFood(LABEL);

    assert.equal(second.created, false);
    assert.deepEqual(second.food, first.food);
    assert.equal((await store.listManualFoods()).length, 1);
    assert.equal((await store.getManualFood(first.food.foodId))!.revision, 1);
});

test('two saves at once still leave one revision', async () => {
    const { store } = freshStore();
    const [a, b] = await Promise.all([store.createManualFood(LABEL), store.createManualFood(LABEL)]);

    assert.equal([a.created, b.created].filter(Boolean).length, 1, 'exactly one of them created the revision');
    assert.equal((await store.listManualFoods()).length, 1);
    assert.equal((await store.getManualFood(a.food.foodId))!.revision, 1);
});

test('an edited label becomes the next revision of the same food', async () => {
    const { store } = freshStore();
    const first = await store.createManualFood(LABEL);
    const edited = await store.createManualFood({ ...LABEL, nutrients: { ...LABEL.nutrients, protein_g: 10 } });

    assert.equal(edited.created, true);
    assert.equal(edited.food.foodId, first.food.foodId, 'same food, new revision');
    assert.equal(edited.food.revision, 2);
    assert.equal((await store.getManualFood(first.food.foodId, 1))!.nutrients.protein_g, 9, 'the old revision is kept');
    assert.equal((await store.getManualFood(first.food.foodId, 2))!.nutrients.protein_g, 10);
    assert.equal((await store.listManualFoods()).length, 1, 'one food, not two');
});

test('a different label or brand is a different food', async () => {
    const { store } = freshStore();
    const a = await store.createManualFood(LABEL);
    const otherBrand = await store.createManualFood({ ...LABEL, brand: 'جهينة' });
    const otherName = await store.createManualFood({ ...LABEL, names: { en: 'Greek yoghurt, with honey' } });

    assert.notEqual(otherBrand.food.foodId, a.food.foodId);
    assert.notEqual(otherName.food.foodId, a.food.foodId);
    assert.equal((await store.listManualFoods()).length, 3);
});

test('the same label with different diacritics is the same food, not a second one', async () => {
    const { store } = freshStore();
    const a = await store.createManualFood({ names: { ar: 'زبادي يوناني' }, caloriesOnly: { energy_kcal: 100 } });
    const b = await store.createManualFood({ names: { ar: 'زَبَادِي يُونَانِي' }, caloriesOnly: { energy_kcal: 100 } });
    assert.equal(b.food.foodId, a.food.foodId, 'the id is derived from the normalised label');
    assert.equal(b.created, true, 'the display text changed, so it is the next revision');
    assert.equal(b.food.revision, 2);
    assert.equal((await store.listManualFoods()).length, 1, 'one food, two revisions');
});

test('a typed food that breaks the rules is refused before anything is stored', async () => {
    const { store } = freshStore();

    await assert.rejects(store.createManualFood({ names: {} }), /needs a name/);
    await assert.rejects(store.createManualFood({ names: { en: 'Mystery' }, nutrients: {} }), /at least one known value/);
    await assert.rejects(
        store.createManualFood({ names: { en: 'Mystery' }, caloriesOnly: { energy_kcal: 100 }, nutrients: { protein_g: 1 } }),
        /cannot also carry a nutrient set/,
    );
    await assert.rejects(store.createManualFood({ names: { en: 'Mystery' }, caloriesOnly: { energy_kcal: -5 } }), /positive number/);
    await assert.rejects(store.createManualFood({ names: { en: 'Mystery' }, nutrients: { protein_g: -1 } }), /negative/);
    await assert.rejects(
        store.createManualFood({ names: { en: 'Mystery' }, nutrients: { protein_g: 1, vitamin_z: 2 } as never }),
        /known nutrient id/,
    );
    await assert.rejects(
        store.createManualFood({
            names: { en: 'Mystery' },
            nutrients: { protein_g: 1 },
            portions: [{ id: 'p1', label: { en: 'one cup', ar: null }, amount: 0, unit: 'g', source: 'user' }],
        }),
        /positive number or null/,
    );
    assert.equal((await store.listManualFoods()).length, 0);
});

/* ---------------- the brand on a logged entry ---------------- */

test('a logged manual food keeps the brand it was logged with', async () => {
    const { store } = freshStore();
    const { food } = await store.createManualFood(LABEL);
    const portion = calculatePortion(food, { amount: 50, unit: 'g' });

    await store.addEntry({
        id: 'e-brand',
        date: '2026-12-10',
        createdAt: '2026-12-10T10:00:00.000Z',
        meal: 'snack',
        foodId: food.foodId,
        foodRevision: food.revision,
        quantity: { amount: 50, unit: 'g' },
        resolved: portion.resolved,
        snapshot: store.snapshotForRevision(food),
    });

    const back = await store.getEntry('e-brand');
    assert.equal(back!.snapshot.brand, 'المراعي');
    assert.equal(back!.foodRevision, 1);
    assert.equal(back!.snapshot.nutrients.protein_g, 9);
});

test('a food with no brand stores a null brand, and a brand survives a backup round trip', async () => {
    const { store } = freshStore();
    const branded = await store.createManualFood(LABEL);
    const plain = await store.createManualFood({ names: { en: 'Boiled egg' }, nutrients: { energy_kcal: 155, protein_g: 13 } });

    const make = (id: string, food: typeof branded.food): FoodLogEntry => ({
        id,
        date: '2026-12-10',
        createdAt: '2026-12-10T10:00:00.000Z',
        meal: 'breakfast',
        foodId: food.foodId,
        foodRevision: food.revision,
        quantity: { amount: 100, unit: 'g' },
        resolved: { amount: 100, unit: 'g' },
        snapshot: store.snapshotForRevision(food),
    });
    await store.addEntry(make('e-1', branded.food));
    await store.addEntry(make('e-2', plain.food));

    assert.equal((await store.getEntry('e-1'))!.snapshot.brand, 'المراعي');
    assert.equal((await store.getEntry('e-2'))!.snapshot.brand, null);

    const text = JSON.stringify(await store.exportBackup());
    const { store: other } = freshStore();
    await other.importBackup(text, 'restore', { sessions: 0, onboarded: false });
    assert.equal((await other.getEntry('e-1'))!.snapshot.brand, 'المراعي');
    assert.equal((await other.getEntry('e-2'))!.snapshot.brand, null);
});

test('a brand that is not text is refused on import', async () => {
    const { store } = freshStore();
    const { food } = await store.createManualFood(LABEL);
    await store.addEntry({
        id: 'e-1',
        date: '2026-12-10',
        createdAt: '2026-12-10T10:00:00.000Z',
        meal: 'lunch',
        foodId: food.foodId,
        foodRevision: food.revision,
        quantity: { amount: 100, unit: 'g' },
        resolved: { amount: 100, unit: 'g' },
        snapshot: store.snapshotForRevision(food),
    });
    const file = JSON.parse(JSON.stringify(await store.exportBackup())) as { data: { foodEntries: { snapshot: Record<string, unknown> }[] } };
    file.data.foodEntries[0].snapshot.brand = 42;

    const { store: other } = freshStore();
    await assert.rejects(
        other.importBackup(JSON.stringify(file), 'restore', { sessions: 0, onboarded: false }),
        /brand/,
    );
    assert.equal(await other.countEntries(), 0);
});

/* ---------------- clearing and upgrading ---------------- */

test('clearing nutrition clears the typed foods too', async () => {
    const { store } = freshStore();
    await store.createManualFood(LABEL);
    assert.equal((await store.listManualFoods()).length, 1);
    await store.clearNutrition();
    assert.equal((await store.listManualFoods()).length, 0);
});

test('a version 1 database upgrades to version 2 without losing the log', async () => {
    const fake = createFakeIndexedDb();

    /* Build the previous schema by hand: entries, savedMeals, meta, no foods. */
    const open = fake.factory.open('load-nutrition', 1);
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
        open.onupgradeneeded = () => {
            const fresh = open.result;
            const entries = fresh.createObjectStore('entries', { keyPath: 'id' });
            entries.createIndex('by_date', 'date', { unique: false });
            fresh.createObjectStore('savedMeals', { keyPath: 'id' });
            fresh.createObjectStore('meta');
        };
        open.onsuccess = () => resolve(open.result);
        open.onerror = () => reject(open.error);
    });
    const oldEntry = validateEntry(entryOf('old-1', REFERENCE_FOOD, { amount: 150, unit: 'g' }));
    await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(['entries'], 'readwrite');
        tx.objectStore('entries').put(oldEntry);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
    });
    db.close();

    const store = createNutritionStore({ indexedDB: fake.factory, keyRange: fake.keyRange });
    assert.equal(await store.countEntries(), 1, 'the version 1 log is still there');
    assert.equal((await store.listByDate('2026-12-10')).length, 1);

    const { food } = await store.createManualFood({ names: { en: 'Boiled egg' }, nutrients: { energy_kcal: 155 } });
    assert.equal(food.revision, 1, 'the new foods store exists after the upgrade');
    assert.equal((await store.listManualFoods()).length, 1);
});
