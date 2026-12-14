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

/* ---------------- typed foods in the backup ---------------- */

test('the export carries every revision of a typed food', async () => {
    const { store } = freshStore();
    const first = await store.createManualFood(LABEL);
    await store.createManualFood({ ...LABEL, nutrients: { ...LABEL.nutrients, protein_g: 10 } });

    const backup = await store.exportBackup();
    const foods = backup.data.foods as { foodId: string; revision: number; brand?: string | null }[];
    assert.equal(foods.length, 2, 'both revisions travel, because the log may name either');
    assert.deepEqual(foods.map((food) => food.revision).sort(), [1, 2]);
    assert.equal(foods[0].foodId, first.food.foodId);
    assert.equal(foods[0].brand, 'المراعي');
});

test('restore brings the typed foods back with every revision', async () => {
    const { store } = freshStore();
    const first = await store.createManualFood(LABEL);
    await store.createManualFood({ ...LABEL, nutrients: { ...LABEL.nutrients, protein_g: 10 } });
    const text = JSON.stringify(await store.exportBackup());

    const { store: device } = freshStore();
    const result = await device.importBackup(text, 'restore', { sessions: 0, onboarded: false });
    assert.equal(result.counts.typedFoods, 2);

    const foods = await device.listManualFoods();
    assert.equal(foods.length, 1, 'one food, its newest revision');
    assert.equal(foods[0].revision, 2);
    assert.equal(foods[0].brand, 'المراعي');
    assert.equal((await device.getManualFood(first.food.foodId, 1))!.nutrients.protein_g, 9, 'the old revision is back too');
});

test('a file with a typed food and an entry that references it restores both', async () => {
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

    const text = JSON.stringify(await store.exportBackup());
    const { store: device } = freshStore();
    await device.importBackup(text, 'restore', { sessions: 0, onboarded: false });

    const entry = await device.getEntry('e-brand');
    const restored = await device.getManualFood(entry!.foodId, entry!.foodRevision);
    assert.ok(restored, 'the food the entry refers to came back');
    assert.equal(entry!.snapshot.brand, 'المراعي');

    const again = calculatePortion(restored!, entry!.quantity);
    assert.equal(again.energy.kcal, 48.5, 'the restored food reproduces the entry');
    assert.equal(again.nutrients.protein_g, 4.5);
    assert.equal(again.nutrients.iron, null);
});

test('an entry whose food is not in the file still restores, because it carries its own snapshot', async () => {
    const { store } = freshStore();
    const { food } = await store.createManualFood(LABEL);
    const portion = calculatePortion(food, { amount: 100, unit: 'g' });
    await store.addEntry({
        id: 'e-alone',
        date: '2026-12-10',
        createdAt: '2026-12-10T10:00:00.000Z',
        meal: 'lunch',
        foodId: food.foodId,
        foodRevision: food.revision,
        quantity: { amount: 100, unit: 'g' },
        resolved: portion.resolved,
        snapshot: store.snapshotForRevision(food),
    });
    const file = JSON.parse(JSON.stringify(await store.exportBackup())) as { data: { foods: unknown[] } };
    file.data.foods = [];

    const { store: device } = freshStore();
    const result = await device.importBackup(JSON.stringify(file), 'restore', { sessions: 0, onboarded: false });
    assert.equal(result.counts.foodEntries, 1);
    assert.equal(result.counts.typedFoods, 0);
    assert.equal((await device.getEntry('e-alone'))!.snapshot.nutrients.protein_g, 9);
    assert.equal((await device.listManualFoods()).length, 0);
});

test('merge adds typed foods, keeps the device own food and settings, and a second import adds nothing', async () => {
    const { store } = freshStore();
    await store.createManualFood(LABEL);
    const text = JSON.stringify(await store.exportBackup());

    const { store: device } = freshStore();
    const own = await device.createManualFood({ names: { en: 'Boiled egg' }, nutrients: { energy_kcal: 155 } });
    await device.saveSettings({ targetKcal: 1800, showCard: false });

    const first = await device.importBackup(text, 'merge', { sessions: 2, onboarded: true });
    assert.equal(first.counts.typedFoods, 1);
    assert.equal(first.counts.skippedFoods, 0);
    assert.deepEqual(await device.getSettings(), { targetKcal: 1800, showCard: false });
    assert.equal((await device.listManualFoods()).length, 2, 'the device food stayed, the file food was added');
    assert.ok(await device.getManualFood(own.food.foodId));

    const second = await device.importBackup(text, 'merge', { sessions: 2, onboarded: true });
    assert.equal(second.counts.typedFoods, 0, 'the same file twice adds nothing');
    assert.equal(second.counts.skippedFoods, 1);
    assert.equal((await device.listManualFoods()).length, 2);
});

test('restore replaces the typed foods of the device it runs on', async () => {
    const { store } = freshStore();
    await store.createManualFood(LABEL);
    const text = JSON.stringify(await store.exportBackup());

    const { store: device } = freshStore();
    const own = await device.createManualFood({ names: { en: 'Boiled egg' }, nutrients: { energy_kcal: 155 } });
    await device.importBackup(text, 'restore', { sessions: 0, onboarded: false });

    assert.equal(await device.getManualFood(own.food.foodId), null, 'restore replaces, so the old food is gone');
    assert.equal((await device.listManualFoods()).length, 1);
    assert.equal((await device.listManualFoods())[0].brand, 'المراعي');
});

test('the preview counts the typed foods the file would add', async () => {
    const { store } = freshStore();
    await store.createManualFood(LABEL);
    await store.createManualFood({ names: { en: 'Boiled egg' }, nutrients: { energy_kcal: 155 } });
    const text = JSON.stringify(await store.exportBackup());

    const { store: device } = freshStore();
    const preview = await device.previewImport(text, 'restore', { sessions: 0, onboarded: false });
    assert.equal(preview.ok, true);
    if (!preview.ok) return;
    assert.equal(preview.preview.foods.total, 2);
    assert.equal(preview.preview.foods.newToDevice, 2);
    assert.equal(preview.preview.foods.alreadyOnDevice, 0);
});

test('a food the typed path would refuse is refused on import, before any write', async () => {
    const { store } = freshStore();
    await store.createManualFood(LABEL);
    const original = JSON.parse(JSON.stringify(await store.exportBackup())) as {
        data: { foods: Record<string, any>[] };
    };

    const cases: { name: string; mutate: (food: Record<string, any>) => void; expected: RegExp }[] = [
        { name: 'a catalog provider', mutate: (food) => { food.source.provider = 'usda_foundation'; }, expected: /manual provider/ },
        { name: 'an analyzed status', mutate: (food) => { food.valueStatus = 'analyzed'; }, expected: /must be manual/ },
        { name: 'a dataset release', mutate: (food) => { food.source.datasetVersion = 'Foundation 2024-10'; }, expected: /user dataset/ },
        { name: 'a source record that is not itself', mutate: (food) => { food.source.recordId = 'someone-else'; }, expected: /own id/ },
        { name: 'revision zero', mutate: (food) => { food.revision = 0; }, expected: /revision/ },
        { name: 'no known values', mutate: (food) => { for (const key of Object.keys(food.nutrients)) food.nutrients[key] = null; }, expected: /at least one known value/ },
        { name: 'a brand that is not text', mutate: (food) => { food.brand = 42; }, expected: /brand/ },
        { name: 'a negative nutrient', mutate: (food) => { food.nutrients.protein_g = -1; }, expected: /negative/ },
        { name: 'an unknown nutrient', mutate: (food) => { food.nutrients.vitamin_z = 3; }, expected: /known nutrient id/ },
    ];

    for (const testCase of cases) {
        const file = JSON.parse(JSON.stringify(original)) as typeof original;
        testCase.mutate(file.data.foods[0]);
        const { store: device } = freshStore();
        await assert.rejects(
            device.importBackup(JSON.stringify(file), 'restore', { sessions: 0, onboarded: false }),
            testCase.expected,
            testCase.name,
        );
        assert.equal((await device.listManualFoods()).length, 0, `${testCase.name}: nothing was written`);
        assert.equal(await device.countEntries(), 0);
    }
});

test('a file that repeats a food revision is refused', async () => {
    const { store } = freshStore();
    await store.createManualFood(LABEL);
    const file = JSON.parse(JSON.stringify(await store.exportBackup())) as { data: { foods: unknown[] } };
    file.data.foods.push(JSON.parse(JSON.stringify(file.data.foods[0])));

    const { store: device } = freshStore();
    await assert.rejects(
        device.importBackup(JSON.stringify(file), 'restore', { sessions: 0, onboarded: false }),
        /more than once/,
    );
    assert.equal((await device.listManualFoods()).length, 0);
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

/* ---------------- a label that states its own portion ---------------- */

/* The reviewer's P0: "30 g = 120 kcal" was stored as 120 kcal per 100 g, so a
   30 g portion logged a third of the real energy, while the calories-only path
   scaled correctly and the two disagreed. The label's portion is the basis the
   person read, so every number it carries is converted before it is stored. */

test('a 30 g label is stored per 100 g, and a 30 g portion logs what the label said', async () => {
    const { store } = freshStore();
    const { food } = await store.createManualFood({
        names: { en: 'Date bar', ar: 'بار بلح' },
        labelAmount: { amount: 30, unit: 'g' },
        nutrients: { energy_kcal: 120, protein_g: 5, carb_g: 12, fat_g: 4 },
    });

    assert.equal(food.basis.kind, 'per_100_g');
    assert.equal(food.nutrients.energy_kcal, 400, '120 kcal in 30 g is 400 kcal per 100 g');
    assert.equal(food.nutrients.carb_g, 40, '12 g in 30 g is 40 g per 100 g');
    assert.ok(Math.abs((food.nutrients.protein_g ?? 0) - 100 / 6) < 1e-9, '16.7 g protein per 100 g');
    assert.ok(Math.abs((food.nutrients.fat_g ?? 0) - 40 / 3) < 1e-9, '13.3 g fat per 100 g');
    assert.equal(food.nutrients.iron, null, 'a value the label does not state stays unknown, not zero');

    const portion = calculatePortion(food, { amount: 30, unit: 'g' });
    assert.equal(portion.energy.kcal, 120);
    assert.ok(Math.abs((portion.nutrients.protein_g ?? 0) - 5) < 1e-9);
    assert.ok(Math.abs((portion.nutrients.carb_g ?? 0) - 12) < 1e-9);
    assert.ok(Math.abs((portion.nutrients.fat_g ?? 0) - 4) < 1e-9);

    /* The label's own portion is kept as a documented portion, so "one" gives
       the numbers printed on the label back without doing the arithmetic again. */
    const one = food.portions.find((p) => p.id === 'label-portion');
    assert.equal(one?.amount, 30);
    assert.equal(one?.unit, 'g');
    assert.equal(one?.source, 'label');
    const byPortion = calculatePortion(food, { amount: 1, unit: 'portion', portionId: 'label-portion' });
    assert.equal(byPortion.energy.kcal, 120);
    assert.ok(Math.abs((byPortion.nutrients.protein_g ?? 0) - 5) < 1e-9);
});

test('the label path and the calories-only path agree on the same 30 g portion', async () => {
    const { store } = freshStore();
    const label = await store.createManualFood({
        names: { en: 'Bar, from the label' },
        labelAmount: { amount: 30, unit: 'g' },
        nutrients: { energy_kcal: 120 },
    });
    const energy = await store.createManualFood({
        names: { en: 'Bar, calories only' },
        labelAmount: { amount: 30, unit: 'g' },
        caloriesOnly: { energy_kcal: 120 },
    });

    assert.equal(energy.food.nutrients.energy_kcal, 400, 'calories-only is converted once, not twice');
    assert.equal(calculatePortion(label.food, { amount: 30, unit: 'g' }).energy.kcal, 120);
    assert.equal(calculatePortion(energy.food, { amount: 30, unit: 'g' }).energy.kcal, 120);
});

test('a label stated in millilitres is converted against a per-100 ml record', async () => {
    const { store } = freshStore();
    const { food } = await store.createManualFood({
        names: { en: 'Laban', ar: 'لبن' },
        basis: { kind: 'per_100_ml' },
        labelAmount: { amount: 250, unit: 'ml' },
        nutrients: { energy_kcal: 150, protein_g: 7.5 },
    });

    assert.equal(food.basis.kind, 'per_100_ml');
    assert.equal(food.nutrients.energy_kcal, 60);
    assert.ok(Math.abs((food.nutrients.protein_g ?? 0) - 3) < 1e-9);

    const glass = calculatePortion(food, { amount: 250, unit: 'ml' });
    assert.equal(glass.energy.kcal, 150);
    assert.ok(Math.abs((glass.nutrients.protein_g ?? 0) - 7.5) < 1e-9);
});

test('a label portion the record cannot hold is refused, not converted', async () => {
    const { store } = freshStore();

    /* Millilitres on a per-100 g record: converting needs a density, and nothing
       here invents one. */
    await assert.rejects(
        store.createManualFood({
            names: { en: 'Milk' },
            basis: { kind: 'per_100_g' },
            labelAmount: { amount: 250, unit: 'ml' },
            nutrients: { energy_kcal: 60 },
        }),
        /the label is stated in ml but the record is per 100 g/,
    );
    await assert.rejects(
        store.createManualFood({ names: { en: 'Bar' }, labelAmount: { amount: 0, unit: 'g' }, nutrients: { energy_kcal: 120 } }),
        /above zero/,
    );
    await assert.rejects(
        store.createManualFood({ names: { en: 'Bar' }, labelAmount: { amount: 30 } as never, nutrients: { energy_kcal: 120 } }),
        /expected g or ml/,
    );
    assert.equal((await store.listManualFoods()).length, 0);
});

test('the same label typed twice is one revision, and a different label portion is a new one', async () => {
    const { store } = freshStore();
    const label = {
        names: { en: 'Date bar' },
        labelAmount: { amount: 30, unit: 'g' as const },
        nutrients: { energy_kcal: 120, protein_g: 5 },
    };

    const first = await store.createManualFood(label);
    const again = await store.createManualFood(label);
    assert.equal(first.created, true);
    assert.equal(again.created, false, 'a double tap does not store a second revision');

    /* The same numbers on a different portion are different per-100 values, so
       they are the next revision of the same food, not a second food. */
    const other = await store.createManualFood({ ...label, labelAmount: { amount: 50, unit: 'g' } });
    assert.equal(other.created, true);
    assert.equal(other.food.foodId, first.food.foodId);
    assert.equal(other.food.revision, 2);
    assert.equal(other.food.nutrients.energy_kcal, 240);
});
