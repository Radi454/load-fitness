/* The shell's side of nutrition, tested where the two halves meet.
 *
 * Three things the reviewer caught, and what each one pins:
 * - restore was refused on a device that had completed quick setup but held no
 *   data at all, which is exactly the new-phone case;
 * - a food the person typed could not be found again, because search only ever
 *   asked the catalog;
 * - the exported file carried no nutrition settings, so a restore wrote defaults
 *   over the calorie target.
 *
 * The last one is tested end to end through the real envelope: set a goal in a
 * nutrition store, export the slice, assemble the shell's backup file with it,
 * and import that file into a fresh store. Nothing is stubbed in between. */
import test from 'node:test';
import assert from 'node:assert/strict';

import { createFakeIndexedDb } from './fake-idb';
import { createNutritionStore } from '../src/features/nutrition/storage/index';
import type { NutritionStore } from '../src/features/nutrition/storage/index';
import { isFreshDevice } from '../src/features/nutrition/contracts/backup';
import { makeBackup, normalizeSnapshot, parseBackup } from '../src/lib/storage';
import { createNutritionPorts } from '../src/lib/nutrition-ports';
import { ENTRY_REFERENCE_150, SAVED_MEAL } from '../src/features/nutrition/contracts/fixtures';
import type { Catalog } from '../src/features/nutrition/catalog';

function freshStore(): NutritionStore {
    const fake = createFakeIndexedDb();
    let counter = 0;
    return createNutritionStore({
        indexedDB: fake.factory,
        keyRange: fake.keyRange,
        now: () => new Date('2026-12-10T09:00:00.000Z'),
        makeId: () => `shell-${++counter}`,
    });
}

/* A catalog that answers nothing: the typed foods have to be found without it. */
function emptyCatalog(): Catalog {
    const none = async () => [];
    return {
        release: async () => 'test',
        manifest: async () => ({}),
        index: none,
        search: none,
        searchWithScores: none,
        get: async () => null,
        preload: async () => undefined,
        clear: async () => undefined,
    } as unknown as Catalog;
}

test('a device with no data is fresh, whatever the setup flag says', () => {
    /* The case that matters: someone sets up a new phone, finishes quick setup,
       then goes looking for restore. Nothing to lose, so restore is allowed. */
    assert.equal(isFreshDevice({ sessions: 0, foodEntries: 0, onboarded: true }), true);
    assert.equal(isFreshDevice({ sessions: 0, foodEntries: 0, onboarded: false }), true);
    assert.equal(isFreshDevice({ sessions: 1, foodEntries: 0, onboarded: true }), false);
    assert.equal(isFreshDevice({ sessions: 0, foodEntries: 1, onboarded: false }), false);
});

test('the calorie target survives export and import on a clean device', async () => {
    const source = freshStore();
    await source.saveSettings({ targetKcal: 2000, showCard: false });

    /* The shell assembles the file: workout snapshot plus the nutrition slice the
       store exports itself, settings block included. */
    const slice = await source.exportBackupSlice({ version: 2 });
    const snapshot = normalizeSnapshot({
        settings: { onboarded: true, lang: 'ar', level: 'advanced', planDay: 3 },
        sessions: [], templates: [], body: [], checkins: [], cardio: [], active: null,
    });
    const file = makeBackup(snapshot, slice);
    /* The target is in the file itself, in the block the importer reads. */
    const raw = JSON.parse(file);
    assert.equal(raw.data.settings.nutrition.targetKcal, 2000);
    assert.equal(raw.data.settings.lang, 'ar');

    /* The workout half still reads: the nutrition block did not disturb it. */
    const parsed = parseBackup(file);
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;
    assert.equal(parsed.snapshot.settings.lang, 'ar');
    assert.equal(parsed.snapshot.settings.level, 'advanced');
    assert.equal(parsed.snapshot.settings.onboarded, true);

    /* The nutrition half reads: the goal comes back, not the default. */
    const target = freshStore();
    await target.importBackup(file, 'restore', { sessions: 0, onboarded: false });
    const restored = await target.getSettings();
    assert.equal(restored.targetKcal, 2000);
    assert.equal(restored.showCard, false);
});

test('a label typed for a portion is stored per 100, not as if it were per 100 already', async () => {
    const store = freshStore();
    const ports = createNutritionPorts({ store, catalog: emptyCatalog() });

    /* "30 g = 120 kcal, 6 g protein" must become 400 kcal and 20 g per 100 g. */
    const bar = (await ports.manual.saveOnly({
        kind: 'label', name: 'Test bar', brand: null, basis: { kind: 'per_100_g' }, labelAmount: 30,
        nutrients: { energy_kcal: 120, protein_g: 6 } as never,
    })).food;
    const stored = await store.getManualFood(bar.foodId, bar.revision);
    assert.equal(stored?.nutrients.energy_kcal, 400);
    assert.equal(stored?.nutrients.protein_g, 20);

    /* The calories-only form goes through the same portion, so a 50 g serving of
       210 kcal is 420 per 100 g, not 210. */
    const only = (await ports.manual.saveOnly({
        kind: 'energy_only', name: 'Only kcal', brand: null, basis: { kind: 'per_100_g' }, labelAmount: 50,
        nutrients: { energy_kcal: 210 } as never,
    })).food;
    const storedOnly = await store.getManualFood(only.foodId, only.revision);
    assert.equal(storedOnly?.nutrients.energy_kcal, 420);
    assert.equal(storedOnly?.nutrients.protein_g, null);
});

test('a food the person typed is found by search and marked manual', async () => {
    const store = freshStore();
    const typed = await store.createManualFood({
        names: { en: 'Grandma kibbeh', ar: 'كبة ستو' },
        basis: { kind: 'per_100_g' },
        nutrients: { energy_kcal: 250, protein_g: 12 },
    });
    const ports = createNutritionPorts({ store, catalog: emptyCatalog() });

    const hits = await ports.search.search('kibbeh', 10);
    assert.equal(hits.length, 1);
    assert.equal(hits[0].foodId, typed.food.foodId);
    assert.equal(hits[0].valueStatus, 'manual');
    assert.equal(hits[0].kcalPer100, 250);

    /* The same food in Arabic, so the folding is the catalog's and not a guess. */
    const arabic = await ports.search.search('كبة', 10);
    assert.equal(arabic.length, 1);
    assert.equal(arabic[0].foodId, typed.food.foodId);

    /* And the revision can be loaded again, which is what logging it needs. */
    const again = await ports.search.get(typed.food.foodId, typed.food.revision);
    assert.equal(again?.foodId, typed.food.foodId);
    assert.equal(again?.revision, typed.food.revision);
});

test('a saved meal is listed through the ports, with its 250 ml item counted', async () => {
    const store = freshStore();
    await store.saveMeal(SAVED_MEAL);
    const ports = createNutritionPorts({ store, catalog: emptyCatalog() });

    /* The sheet shows whatever this returns: a thrown call would read as an
       empty section, which is how a saved meal became invisible. */
    const listed = await ports.saved.list();
    assert.equal(listed.length, 1);
    assert.equal(listed[0].itemCount, 2);
    assert.equal(typeof listed[0].kcal, 'number');
});

test('the add sheet browse state reads recents and saved meals in one pass', async () => {
    const store = freshStore();
    await store.addEntry(ENTRY_REFERENCE_150);
    await store.saveMeal(SAVED_MEAL);
    const ports = createNutritionPorts({ store, catalog: emptyCatalog() });

    /* The sheet reads both in one Promise.all and clears both on any failure, so
       one throwing call empties the saved-meals section too. */
    const [recent, saved] = await Promise.all([ports.search.recent(6), ports.saved.list()]);
    assert.equal(saved.length, 1, 'the saved meal is listed');
    assert.ok(Array.isArray(recent));
});
