/* Path B's storage, against an in-memory IndexedDB.
 *
 * These tests run the real storage code: the same open, the same transactions,
 * the same abort path. The fake in ./fake-idb.ts only replaces the browser API.
 *
 * What they pin, from the plan:
 * - entries are records queried by date, not a snapshot rewritten per change;
 * - a catalog update never changes a logged entry;
 * - replaying a saved meal is one transaction, so a partial failure writes
 *   nothing;
 * - restore replaces and brings the calorie target back; merge adds history and
 *   keeps the device's own settings; importing the same file twice changes
 *   nothing the second time;
 * - a malformed file is refused before anything is written. */
import test from 'node:test';
import assert from 'node:assert/strict';

import { createFakeIndexedDb } from './fake-idb';
import type { FakeFailureContext } from './fake-idb';
import { createNutritionStore } from '../src/features/nutrition/storage/index';
import { parseNutritionBackup } from '../src/features/nutrition/storage/backup';
import type { NutritionStore } from '../src/features/nutrition/storage/index';
import { resolveQuantity } from '../src/features/nutrition/contracts/log';
import type { EntrySnapshot, FoodLogEntry, MealSlot, Quantity, SavedMeal } from '../src/features/nutrition/contracts/log';
import { NUTRIENT_IDS } from '../src/features/nutrition/contracts/nutrients';
import type { FoodRevision } from '../src/features/nutrition/contracts/foods';
import { DEFAULT_NUTRITION_SETTINGS } from '../src/features/nutrition/contracts/backup';
import {
    PER_100ML_FOOD, REFERENCE_FOOD, REFERENCE_NO_IRON, SAVED_MEAL, snapshotOf,
} from '../src/features/nutrition/contracts/fixtures';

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

/* What storage keeps, spelled out rather than produced by the same validator:
   `EntrySnapshot.name` is { en, ar } (the catalog's `aliases` are not part of a
   log entry), and a stored snapshot lists every NutrientId, with null where the
   source had no value. */
function storedSnapshot(snapshot: EntrySnapshot): EntrySnapshot {
    const nutrients: Record<string, number | null> = {};
    for (const id of NUTRIENT_IDS) nutrients[id] = snapshot.nutrients[id] ?? null;
    return {
        ...snapshot,
        name: { en: snapshot.name.en, ar: snapshot.name.ar },
        brand: snapshot.brand ?? null,
        nutrients: nutrients as EntrySnapshot['nutrients'],
    };
}

function stored(entry: FoodLogEntry): FoodLogEntry {
    return { ...entry, snapshot: storedSnapshot(entry.snapshot) };
}

function storedMeal(meal: SavedMeal): SavedMeal {
    return { ...meal, items: meal.items.map((item) => ({ ...item, snapshot: storedSnapshot(item.snapshot) })) };
}

function freshStore(options: { failWhen?: (context: FakeFailureContext) => boolean } = {}): {
    fake: ReturnType<typeof createFakeIndexedDb>;
    store: NutritionStore;
} {
    const fake = createFakeIndexedDb(options.failWhen ? { failWhen: options.failWhen } : {});
    let counter = 0;
    const store = createNutritionStore({
        indexedDB: fake.factory,
        keyRange: fake.keyRange,
        now: () => new Date('2026-12-10T09:00:00.000Z'),
        makeId: () => `gen-${++counter}`,
    });
    return { fake, store };
}

async function importCode(promise: Promise<unknown>): Promise<string> {
    try {
        await promise;
        return 'no error';
    } catch (error) {
        return (error as { code?: string }).code ?? `no code: ${String(error)}`;
    }
}

/* ---------------- records, not a snapshot ---------------- */

test('entries are queried by date, and adding one writes one record', async () => {
    const { fake, store } = freshStore();
    await store.addEntry(entryOf('e-a', REFERENCE_FOOD, { amount: 100, unit: 'g' }, { date: '2026-12-10' }));
    await store.addEntry(entryOf('e-b', PER_100ML_FOOD, { amount: 250, unit: 'ml' }, { date: '2026-12-11' }));

    assert.equal((await store.listByDate('2026-12-10')).length, 1);
    assert.equal((await store.listByDate('2026-12-10'))[0].id, 'e-a');
    assert.equal((await store.listByDate('2026-12-11'))[0].id, 'e-b');
    assert.equal((await store.listByDate('2026-12-12')).length, 0);
    assert.equal(await store.countEntries(), 2);
    assert.equal((await store.listBetween('2026-12-10', '2026-12-11')).length, 2);
    assert.equal((await store.listBetween('2026-12-11', '2026-12-11')).length, 1);

    const entryWrites = fake.writes.filter((write) => write.store === 'entries' && (write.op === 'add' || write.op === 'put'));
    assert.deepEqual(entryWrites.map((write) => write.key), ['e-a', 'e-b'], 'one record per entry, never a whole-log rewrite');

    await assert.rejects(store.listByDate('10-12-2026'), /calendar day/);
    await assert.rejects(store.listBetween('2026-12-11', '2026-12-10'), /backwards/);
});

test('an entry can be read, updated and deleted, and update refuses a missing id', async () => {
    const { store } = freshStore();
    const entry = entryOf('e-1', REFERENCE_FOOD, { amount: 100, unit: 'g' });
    await store.addEntry(entry);

    assert.deepEqual(await store.getEntry('e-1'), stored(entry));
    assert.equal(await store.getEntry('nope'), null);

    const moved = { ...entry, date: '2026-12-11', meal: 'dinner' as MealSlot };
    await store.updateEntry(moved);
    assert.equal((await store.listByDate('2026-12-10')).length, 0);
    assert.equal((await store.listByDate('2026-12-11'))[0].meal, 'dinner');

    assert.equal(await importCode(store.updateEntry({ ...entry, id: 'missing' })), 'not_found');
    assert.equal(await store.deleteEntry('e-1'), true);
    assert.equal(await store.deleteEntry('e-1'), false);
    assert.equal(await store.countEntries(), 0);
});

test('a malformed entry is refused before it reaches storage', async () => {
    const { store } = freshStore();
    const broken = { ...entryOf('e-1', REFERENCE_FOOD, { amount: 100, unit: 'g' }), resolved: { amount: 100, unit: 'ml' as const } };
    await assert.rejects(store.addEntry(broken as FoodLogEntry), /resolved/);
    assert.equal(await store.countEntries(), 0);

    const badDate = { ...entryOf('e-2', REFERENCE_FOOD, { amount: 100, unit: 'g' }), date: '2026-02-30' };
    await assert.rejects(store.addEntry(badDate), /calendar day/);
    assert.equal(await store.countEntries(), 0);
});

test('settings default, then save and read back', async () => {
    const { store } = freshStore();
    assert.deepEqual(await store.getSettings(), DEFAULT_NUTRITION_SETTINGS);
    await store.saveSettings({ targetKcal: 2000, showCard: false });
    assert.deepEqual(await store.getSettings(), { targetKcal: 2000, showCard: false });
    await assert.rejects(store.saveSettings({ targetKcal: -1, showCard: true }), /targetKcal/);
});

/* ---------------- saved meals ---------------- */

test('replaying a saved meal creates new ids and keeps the frozen values', async () => {
    const { store } = freshStore();
    await store.saveMeal(SAVED_MEAL);
    assert.deepEqual(await store.getSavedMeal('saved-1'), storedMeal(SAVED_MEAL));

    const first = await store.replaySavedMeal('saved-1', { date: '2026-12-10', meal: 'breakfast' });
    assert.equal(first.length, 2);
    assert.deepEqual(first.map((entry) => entry.id), ['gen-1', 'gen-2'], 'new ids, not the meal id');
    assert.equal(first[0].foodId, 'fixture-reference');
    assert.equal(first[0].snapshot.nutrients.protein_g, 20);
    assert.equal(first[1].resolved.unit, 'ml');
    assert.equal((await store.listByDate('2026-12-10')).length, 2);

    const second = await store.replaySavedMeal('saved-1', { date: '2026-12-11', meal: 'breakfast' });
    assert.deepEqual(second.map((entry) => entry.id), ['gen-3', 'gen-4']);
    assert.equal(await store.countEntries(), 4);
    assert.equal((await store.listSavedMeals()).length, 1);
});

test('a replay after a catalog update still uses the values the meal was saved with', async () => {
    const { store } = freshStore();
    await store.saveMeal(SAVED_MEAL);

    /* The catalog moves on: a new revision with different numbers. Nothing in the
       replay path reads it, because the meal carries its own snapshots. */
    const updated: FoodRevision = {
        ...REFERENCE_FOOD,
        revision: 2,
        nutrients: { ...REFERENCE_FOOD.nutrients, protein_g: 25, energy_kcal: 300 },
    };
    assert.equal(updated.revision, 2);

    const [entry] = await store.replaySavedMeal('saved-1', { date: '2026-12-10', meal: 'breakfast' });
    assert.equal(entry.foodRevision, 1, 'the entry pins the revision it was saved from');
    assert.equal(entry.snapshot.nutrients.protein_g, 20);
    assert.equal(entry.snapshot.nutrients.energy_kcal, 275);
});

test('a replay that fails halfway writes nothing', async () => {
    const { store } = freshStore({
        failWhen: (context) => context.store === 'entries' && context.op === 'add' && context.key === 'gen-2',
    });
    await store.saveMeal(SAVED_MEAL);

    await assert.rejects(store.replaySavedMeal('saved-1', { date: '2026-12-10', meal: 'breakfast' }), /injected failure/);
    assert.equal(await store.countEntries(), 0, 'the first item was rolled back with the second');
    assert.equal((await store.listByDate('2026-12-10')).length, 0);
});

test('a duplicate id aborts the whole replay', async () => {
    const { store } = freshStore();
    await store.saveMeal(SAVED_MEAL);
    await store.addEntry(entryOf('gen-1', REFERENCE_FOOD, { amount: 10, unit: 'g' }));

    await assert.rejects(store.replaySavedMeal('saved-1', { date: '2026-12-10', meal: 'lunch' }));
    assert.equal(await store.countEntries(), 1, 'nothing from the replay landed');
});

/* ---------------- export and import ---------------- */

async function seeded(): Promise<{ store: NutritionStore; text: string }> {
    const { store } = freshStore();
    await store.addEntry(entryOf('e-1', REFERENCE_FOOD, { amount: 150, unit: 'g' }, { date: '2026-12-09' }));
    await store.addEntry(entryOf('e-2', REFERENCE_NO_IRON, { amount: 100, unit: 'g' }, { date: '2026-12-10', meal: 'dinner' }));
    await store.addEntry(entryOf('e-3', PER_100ML_FOOD, { amount: 250, unit: 'ml' }, { date: '2026-12-10', meal: 'breakfast' }));
    await store.saveMeal(SAVED_MEAL);
    await store.saveSettings({ targetKcal: 2000, showCard: true });
    const backup = await store.exportBackup();
    return { store, text: JSON.stringify(backup) };
}

test('the export is numbered and carries the settings, the log and the meals', async () => {
    const { text } = await seeded();
    const parsed = JSON.parse(text) as {
        app: string; version: number; nutritionVersion: number;
        data: { settings: { nutrition: unknown }; foodEntries: unknown[]; savedMeals: unknown[] };
    };
    assert.equal(parsed.app, 'load');
    assert.equal(parsed.version, 2, 'the app envelope version');
    assert.equal(parsed.nutritionVersion, 1, 'the nutrition payload version');
    assert.deepEqual(parsed.data.settings.nutrition, { targetKcal: 2000, showCard: true });
    assert.equal(parsed.data.foodEntries.length, 3);
    assert.equal(parsed.data.savedMeals.length, 1);
});

test('restore on a fresh device brings the log, the meals and the calorie target back', async () => {
    const { text } = await seeded();
    const { store: device } = freshStore();
    assert.deepEqual(await device.getSettings(), DEFAULT_NUTRITION_SETTINGS);

    const result = await device.importBackup(text, 'restore', { sessions: 0, onboarded: false });
    assert.equal(result.mode, 'restore');
    assert.equal(result.counts.foodEntries, 3);
    assert.equal(result.counts.savedMeals, 1);
    assert.equal(result.replacedSettings, true);

    assert.deepEqual(await device.getSettings(), { targetKcal: 2000, showCard: true });
    assert.equal(await device.countEntries(), 3);
    assert.equal((await device.listByDate('2026-12-10')).length, 2);
    assert.equal((await device.listSavedMeals()).length, 1);
    assert.deepEqual(await device.getEntry('e-1'), stored(entryOf('e-1', REFERENCE_FOOD, { amount: 150, unit: 'g' }, { date: '2026-12-09' })));
});

test('merge on a device with history keeps its own settings and adds only what is new', async () => {
    const { text } = await seeded();
    const { store: device } = freshStore();
    await device.addEntry(entryOf('own-1', PER_100ML_FOOD, { amount: 100, unit: 'ml' }, { date: '2026-12-08' }));
    await device.saveSettings({ targetKcal: 1800, showCard: false });

    const first = await device.importBackup(text, 'merge', { sessions: 4, onboarded: true });
    assert.equal(first.counts.foodEntries, 3);
    assert.equal(first.counts.savedMeals, 1);
    assert.equal(first.replacedSettings, false);
    assert.deepEqual(await device.getSettings(), { targetKcal: 1800, showCard: false }, 'the device keeps its own target');
    assert.equal(await device.countEntries(), 4);

    const second = await device.importBackup(text, 'merge', { sessions: 4, onboarded: true });
    assert.equal(second.counts.foodEntries, 0, 'the same file twice adds nothing');
    assert.equal(second.counts.skippedEntries, 3);
    assert.equal(second.counts.savedMeals, 0);
    assert.equal(await device.countEntries(), 4);
});

test('restore over existing history is refused, and nothing changes', async () => {
    const { text } = await seeded();
    const { store: device } = freshStore();
    await device.addEntry(entryOf('own-1', REFERENCE_FOOD, { amount: 100, unit: 'g' }, { date: '2026-12-01' }));
    await device.saveSettings({ targetKcal: 1500, showCard: true });

    assert.equal(
        await importCode(device.importBackup(text, 'restore', { sessions: 0, onboarded: false })),
        'restore_over_history',
    );
    assert.equal(await device.countEntries(), 1);
    assert.deepEqual(await device.getSettings(), { targetKcal: 1500, showCard: true });
});

test('the preview says what each mode would do before anything is written', async () => {
    const { text } = await seeded();
    const { store: device } = freshStore();

    const restore = await device.previewImport(text, 'restore', { sessions: 0, onboarded: false });
    assert.equal(restore.ok, true);
    if (!restore.ok) return;
    assert.equal(restore.preview.blocked, null);
    assert.equal(restore.preview.entries.total, 3);
    assert.equal(restore.preview.entries.newToDevice, 3);
    assert.equal(restore.preview.entries.firstDate, '2026-12-09');
    assert.equal(restore.preview.entries.lastDate, '2026-12-10');
    assert.equal(restore.preview.settings.result.targetKcal, 2000);
    assert.equal(restore.preview.settings.replaced, true);
    assert.equal(await device.countEntries(), 0, 'a preview writes nothing');

    await device.addEntry(entryOf('own-1', REFERENCE_FOOD, { amount: 100, unit: 'g' }, { date: '2026-12-01' }));
    const blocked = await device.previewImport(text, 'restore', { sessions: 0, onboarded: false });
    assert.equal(blocked.ok, true);
    if (!blocked.ok) return;
    assert.equal(blocked.preview.blocked?.code, 'restore_over_history');

    const merge = await device.previewImport(text, 'merge', { sessions: 2, onboarded: true });
    assert.equal(merge.ok, true);
    if (!merge.ok) return;
    assert.equal(merge.preview.blocked, null);
    assert.equal(merge.preview.settings.replaced, false);
    assert.ok(merge.preview.warnings.includes('file_settings_ignored'));
});

test('a malformed inner record is refused before anything is written', async () => {
    const { text } = await seeded();
    const file = JSON.parse(text) as { data: { foodEntries: Record<string, unknown>[] } };

    const badNutrient = structuredClone(file);
    (badNutrient.data.foodEntries[0].snapshot as { nutrients: Record<string, unknown> }).nutrients.iron = 'lots';
    const { store: one } = freshStore();
    assert.equal(await importCode(one.importBackup(JSON.stringify(badNutrient), 'restore', { sessions: 0, onboarded: false })), 'invalid');
    assert.equal(await one.countEntries(), 0);

    const badUnit = structuredClone(file);
    badUnit.data.foodEntries[0].resolved = { amount: 100, unit: 'ml' };
    const { store: two } = freshStore();
    assert.equal(await importCode(two.importBackup(JSON.stringify(badUnit), 'restore', { sessions: 0, onboarded: false })), 'invalid');
    assert.equal(await two.countEntries(), 0);

    const badDate = structuredClone(file);
    badDate.data.foodEntries[0].date = '2026-13-40';
    const { store: three } = freshStore();
    assert.equal(await importCode(three.importBackup(JSON.stringify(badDate), 'restore', { sessions: 0, onboarded: false })), 'invalid');
    assert.equal(await three.countEntries(), 0);
});

test('a newer file is refused instead of half-read', async () => {
    const { text } = await seeded();
    const file = JSON.parse(text) as Record<string, unknown>;
    const { store } = freshStore();

    assert.equal(await importCode(store.importBackup(JSON.stringify({ ...file, version: 3 }), 'restore', { sessions: 0, onboarded: false })), 'version_newer');
    assert.equal(await importCode(store.importBackup(JSON.stringify({ ...file, nutritionVersion: 2 }), 'restore', { sessions: 0, onboarded: false })), 'nutrition_version_newer');
    assert.equal(await importCode(store.importBackup('{ not json', 'restore', { sessions: 0, onboarded: false })), 'json');
    assert.equal(await importCode(store.importBackup(JSON.stringify({ app: 'other', data: {} }), 'restore', { sessions: 0, onboarded: false })), 'app');
    assert.equal(await store.countEntries(), 0);
});

test('a backup from before nutrition leaves nutrition empty and training untouched', async () => {
    const legacy = JSON.stringify({
        app: 'load',
        version: 2,
        exportedAt: '2026-11-01T00:00:00.000Z',
        data: { settings: { lang: 'ar', unit: 'kg' }, sessions: [{ id: 's-1' }], templates: [] },
    });
    const { store } = freshStore();
    const result = await store.importBackup(legacy, 'restore', { sessions: 0, onboarded: false });
    assert.equal(result.counts.foodEntries, 0);
    assert.equal(result.counts.savedMeals, 0);
    assert.deepEqual(await store.getSettings(), DEFAULT_NUTRITION_SETTINGS);
    assert.equal(await store.countEntries(), 0);
});

test('clearing nutrition empties the log, the meals and the settings in one go', async () => {
    const { store } = await seeded();
    assert.equal(await store.countEntries(), 3);
    await store.clearNutrition();
    assert.equal(await store.countEntries(), 0);
    assert.equal((await store.listSavedMeals()).length, 0);
    assert.deepEqual(await store.getSettings(), DEFAULT_NUTRITION_SETTINGS);
});

test('the whole run uses one connection', async () => {
    const { fake, store } = freshStore();
    await store.addEntry(entryOf('e-1', REFERENCE_FOOD, { amount: 100, unit: 'g' }));
    await store.listByDate('2026-12-10');
    await store.getSettings();
    await store.saveSettings({ targetKcal: 1900, showCard: true });
    await store.countEntries();
    assert.equal(fake.openCount(), 1);
    await store.close();
});

/* ---------------- a file the import refuses out loud ---------------- */

/* The reviewer's finding: a file that claims grams on a per-100 ml record was
   reported as "0 food entries" with no reason. A refusal has to name the record
   and say what is wrong with it, in the summary the person reads. */

function fileOf(text: string): { data: { foodEntries: Record<string, unknown>[]; savedMeals: Record<string, unknown>[] } } {
    return JSON.parse(text) as { data: { foodEntries: Record<string, unknown>[]; savedMeals: Record<string, unknown>[] } };
}

test('a file that says grams on a per-100 ml record is refused, and the summary says which record and why', async () => {
    const { text } = await seeded();
    const file = fileOf(text);
    const index = file.data.foodEntries.findIndex((entry) => entry.id === 'e-3');
    assert.ok(index >= 0, 'the 250 ml entry is in the file');
    file.data.foodEntries[index].quantity = { amount: 250, unit: 'g' };
    file.data.foodEntries[index].resolved = { amount: 250, unit: 'g' };
    const refused = JSON.stringify(file);

    const parsed = parseNutritionBackup(refused);
    assert.equal(parsed.ok, false);
    if (parsed.ok) return;
    assert.equal(parsed.code, 'invalid');
    assert.equal(parsed.refusals.length, 1);
    assert.equal(parsed.refusals[0].path, `foodEntries[${index}]`);
    assert.equal(parsed.refusals[0].kind, 'entry');
    assert.equal(parsed.refusals[0].field, 'resolved.unit');
    assert.match(parsed.refusals[0].reason, /resolved in g but the snapshot is per 100 ml/);
    assert.match(parsed.detail, new RegExp(`foodEntries\\[${index}\\]\\.resolved\\.unit`), 'the summary names the record');

    /* The device is told the same thing, and nothing is written. */
    const { store } = freshStore();
    await assert.rejects(
        store.importBackup(refused, 'restore', { sessions: 0, onboarded: false }),
        /resolved in g but the snapshot is per 100 ml/,
    );
    assert.equal(await store.countEntries(), 0);

    /* The preview carries the same refusals, so the screen can show them before
       anything is committed. */
    const preview = await store.previewImport(refused, 'restore', { sessions: 0, onboarded: false });
    assert.equal(preview.ok, false);
    if (preview.ok) return;
    assert.equal(preview.code, 'invalid');
    assert.equal(preview.refusals[0].path, `foodEntries[${index}]`);
});

test('an entry whose amount says grams but whose resolved amount says millilitres is refused too', async () => {
    const { text } = await seeded();
    const file = fileOf(text);
    const index = file.data.foodEntries.findIndex((entry) => entry.id === 'e-3');
    /* `resolved` still says millilitres, so checking `resolved` against the basis
       alone would have let this through and stored grams on a millilitre record. */
    file.data.foodEntries[index].quantity = { amount: 250, unit: 'g' };

    const parsed = parseNutritionBackup(JSON.stringify(file));
    assert.equal(parsed.ok, false);
    if (parsed.ok) return;
    assert.equal(parsed.refusals[0].path, `foodEntries[${index}]`);
    assert.equal(parsed.refusals[0].field, 'quantity.unit');
});

test('every refused record is listed, not just the first', async () => {
    const { text } = await seeded();
    const file = fileOf(text);
    file.data.foodEntries[0].resolved = { amount: 100, unit: 'ml' };
    file.data.foodEntries[1].date = '2026-13-40';
    file.data.savedMeals[0].name = '';

    const parsed = parseNutritionBackup(JSON.stringify(file));
    assert.equal(parsed.ok, false);
    if (parsed.ok) return;
    assert.deepEqual(parsed.refusals.map((refusal) => refusal.path), ['foodEntries[0]', 'foodEntries[1]', 'savedMeals[0]']);
    assert.deepEqual(parsed.refusals.map((refusal) => refusal.kind), ['entry', 'entry', 'savedMeal']);
    assert.match(parsed.detail, /^3 records were refused/);
});

/* ---------------- the settings block the shell carries ---------------- */

test('the slice the shell splices into its envelope carries the goal the import reads back', async () => {
    const { store } = await seeded();
    const slice = await store.exportBackupSlice();
    assert.deepEqual(slice.settings, { nutrition: { targetKcal: 2000, showCard: true } });
    assert.equal(slice.foodEntries.length, 3);
    assert.equal(slice.savedMeals.length, 1);

    /* The app's envelope: the shell's own settings object, with the nutrition
       block sitting next to the workout fields. */
    const envelope = {
        app: 'load',
        version: 2,
        exportedAt: '2026-12-10T12:00:00.000Z',
        data: {
            settings: { lang: 'ar', unit: 'kg', ...slice.settings },
            sessions: [], templates: [], body: [], checkins: [], cardio: [], active: null,
            foodEntries: slice.foodEntries,
            savedMeals: slice.savedMeals,
            foods: slice.foods,
            updatedAt: 0,
        },
    };
    const { store: device } = freshStore();
    const result = await device.importBackup(JSON.stringify(envelope), 'restore', { sessions: 0, onboarded: false });
    assert.equal(result.counts.foodEntries, 3);
    assert.deepEqual(await device.getSettings(), { targetKcal: 2000, showCard: true });
});

test('an envelope whose settings block has no nutrition key restores the defaults, goal included', async () => {
    /* The shape the shell produced before it carried the block: the log and the
       meals arrive, the goal does not. The import cannot invent one, so the
       block has to travel. */
    const { store } = await seeded();
    const slice = await store.exportBackupSlice();
    const envelope = {
        app: 'load',
        version: 2,
        exportedAt: '2026-12-10T12:00:00.000Z',
        data: {
            settings: { lang: 'ar', unit: 'kg' },
            sessions: [], templates: [], body: [], checkins: [], cardio: [], active: null,
            foodEntries: slice.foodEntries,
            savedMeals: slice.savedMeals,
            foods: slice.foods,
            updatedAt: 0,
        },
    };
    const { store: device } = freshStore();
    await device.importBackup(JSON.stringify(envelope), 'restore', { sessions: 0, onboarded: false });
    assert.deepEqual(await device.getSettings(), DEFAULT_NUTRITION_SETTINGS);
    assert.equal(await device.countEntries(), 3, 'the log still arrives: only the goal is lost');
});
