/* Adding a food from the search screen (plan §2.1, §2.3 and §2.4).
 *
 * The row these tests measure, with test data only:
 *   search a food the catalog does not have, open the form with that name, type a
 *   40 g label basis and eat 20 g, see half the values, save and add, reopen and
 *   find the food and its entry once, Arabic and Latin digits, the button pressed
 *   twice, a refused write and the retry, and two storage scopes that never see
 *   each other's personal foods.
 *
 * What lives here is the storage half of that flow, run against the real store
 * code: `saveManualFoodAndLog` is one transaction over the typed food and the log
 * entry, keyed by the attempt id the form keeps across a retry. */
import test from 'node:test';
import assert from 'node:assert/strict';

import { createFakeIndexedDb } from './fake-idb';
import { createNutritionStore } from '../src/features/nutrition/storage/index';
import type { NutritionStore } from '../src/features/nutrition/storage/index';
import { setNutritionDbName } from '../src/features/nutrition/storage/db';
import { createNutritionPorts } from '../src/lib/nutrition-ports';
import type { Catalog } from '../src/features/nutrition/catalog';
import type { ManualFoodInput } from '../src/features/nutrition/ui';

const DAY = '2026-12-11';

function storeOn(fake: ReturnType<typeof createFakeIndexedDb>): NutritionStore {
    let counter = 0;
    return createNutritionStore({
        indexedDB: fake.factory,
        keyRange: fake.keyRange,
        now: () => new Date('2026-12-11T09:00:00.000Z'),
        makeId: () => `gen-${++counter}`,
    });
}

/* A catalog that answers nothing: the typed food has to be found without it. */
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

/** The label the person reads: 40 g carries 200 kcal and 8 g protein. */
const HALWA: ManualFoodInput = {
    kind: 'label',
    name: 'حلاوة سمسم بيتي',
    brand: null,
    basis: { kind: 'per_100_g' },
    labelAmount: 40,
    nutrients: { energy_kcal: 200, protein_g: 8 },
};

const EATEN_20 = { amount: 20, unit: 'g' as const };

test("the label's 40 g portion and a 20 g entry give half the values, and the food is stored per 100", async () => {
    const fake = createFakeIndexedDb();
    const store = storeOn(fake);
    const ports = createNutritionPorts({ store, catalog: emptyCatalog() });

    const result = await ports.manual.saveAndLog(HALWA, { date: DAY, meal: 'breakfast', quantity: EATEN_20, opId: 'attempt-1' });
    assert.equal(result.logged, 'added');
    assert.equal(result.created, true);

    /* Stored per 100 g, because that is the basis every other food is on. */
    const stored = await store.getManualFood(result.food.foodId);
    assert.equal(stored?.nutrients.energy_kcal, 500);
    assert.equal(stored?.nutrients.protein_g, 20);

    /* The entry keeps the amount eaten, and the values are that share of the label. */
    const [entry] = await store.listByDate(DAY);
    assert.equal(entry.quantity.amount, 20);
    assert.equal(entry.quantity.unit, 'g');
    assert.equal(entry.resolved.amount, 20);
    assert.equal(entry.meal, 'breakfast');
    assert.equal(entry.foodId, result.food.foodId);

    const day = await ports.log.day(DAY);
    const row = day.meals.find((m) => m.meal === 'breakfast')?.entries[0];
    assert.equal(row?.amounts.energy.kcal, 100, 'half of the 200 kcal on the 40 g label');
    assert.equal(row?.amounts.nutrients.protein_g, 4, 'half of the 8 g on the label');
    assert.equal(day.totals.entries, 1);
});

test('a second tap on save and add leaves one food and one entry', async () => {
    const fake = createFakeIndexedDb();
    const store = storeOn(fake);
    const ports = createNutritionPorts({ store, catalog: emptyCatalog() });

    const target = { date: DAY, meal: 'lunch' as const, quantity: EATEN_20, opId: 'attempt-2' };
    const first = await ports.manual.saveAndLog(HALWA, target);
    const second = await ports.manual.saveAndLog(HALWA, target);

    assert.equal(first.logged, 'added');
    assert.equal(second.logged, 'already', 'the same attempt is not logged twice');
    assert.equal((await store.listManualFoods()).length, 1);
    const entries = await store.listByDate(DAY);
    assert.equal(entries.length, 1);
    assert.equal(entries[0].id, `add-attempt-2`, 'the entry id is the attempt, so a retry finds it');
});

test('a fresh attempt of the same food logs a second portion and keeps one revision', async () => {
    const fake = createFakeIndexedDb();
    const store = storeOn(fake);
    const ports = createNutritionPorts({ store, catalog: emptyCatalog() });

    await ports.manual.saveAndLog(HALWA, { date: DAY, meal: 'lunch', quantity: EATEN_20, opId: 'attempt-a' });
    const later = await ports.manual.saveAndLog(HALWA, { date: DAY, meal: 'lunch', quantity: EATEN_20, opId: 'attempt-b' });

    assert.equal(later.logged, 'added');
    assert.equal(later.created, false, 'the label is the same food, so no second revision');
    assert.equal((await store.listManualFoods()).length, 1);
    assert.equal((await store.listByDate(DAY)).length, 2, 'two deliberate portions are two entries');
});

test('a refused entry write leaves neither the food nor the entry, and the retry lands once', async () => {
    let refuseEntry = true;
    const fake = createFakeIndexedDb({
        failWhen: (context) => refuseEntry && context.store === 'entries' && context.op === 'add',
    });
    const store = storeOn(fake);
    const ports = createNutritionPorts({ store, catalog: emptyCatalog() });

    const target = { date: DAY, meal: 'dinner' as const, quantity: EATEN_20, opId: 'attempt-3' };
    await assert.rejects(ports.manual.saveAndLog(HALWA, target));

    /* One transaction: the food was not kept either, so nothing has to be undone. */
    assert.equal((await store.listManualFoods()).length, 0);
    assert.equal((await store.listByDate(DAY)).length, 0);
    assert.equal(await ports.manual.isStored(HALWA), false, 'the form can say nothing was saved');

    refuseEntry = false;
    const retry = await ports.manual.saveAndLog(HALWA, target);
    assert.equal(retry.logged, 'added');
    assert.equal((await store.listManualFoods()).length, 1);
    assert.equal((await store.listByDate(DAY)).length, 1);
});

test('when the food is already in my foods, a refused log keeps it and the retry logs once', async () => {
    let refuseEntry = false;
    const fake = createFakeIndexedDb({
        failWhen: (context) => refuseEntry && context.store === 'entries' && context.op === 'add',
    });
    const store = storeOn(fake);
    const ports = createNutritionPorts({ store, catalog: emptyCatalog() });

    /* "احفظ الصنف بس" first: the food is in «أصنافي» and the log is empty. */
    await ports.manual.saveOnly(HALWA);
    assert.equal(await ports.manual.isStored(HALWA), true);

    refuseEntry = true;
    const target = { date: DAY, meal: 'snack' as const, quantity: EATEN_20, opId: 'attempt-4' };
    await assert.rejects(ports.manual.saveAndLog(HALWA, target));

    /* The food the person saved is still there; only the entry is missing, which is
       what the form's message says. */
    assert.equal((await store.listManualFoods()).length, 1);
    assert.equal((await store.listByDate(DAY)).length, 0);
    assert.equal(await ports.manual.isStored(HALWA), true, 'the form can say the food is saved');

    refuseEntry = false;
    await ports.manual.saveAndLog(HALWA, target);
    assert.equal((await store.listManualFoods()).length, 1, 'the retry did not add a second food');
    assert.equal((await store.listByDate(DAY)).length, 1);
});

test('Arabic and Latin digits read as the same amount', async () => {
    const store = storeOn(createFakeIndexedDb());
    const ports = createNutritionPorts({ store, catalog: emptyCatalog() });

    assert.equal(ports.parseAmount('٢٠'), 20);
    assert.equal(ports.parseAmount('20'), 20);
    assert.equal(ports.parseAmount('٤٠'), 40);
    assert.equal(ports.parseAmount('٤٠٫٥'), 40.5);
    assert.equal(ports.parseAmount('٠'), null, 'zero is refused, not clamped');
    assert.equal(ports.parseAmount(''), null);

    /* The same label with Arabic-digit amounts is the same food as with Latin ones. */
    const arabic = await ports.manual.saveAndLog(
        { ...HALWA, labelAmount: ports.parseAmount('٤٠') as number, nutrients: { energy_kcal: ports.parseAmount('٢٠٠') as number, protein_g: 8 } },
        { date: DAY, meal: 'breakfast', quantity: { amount: ports.parseAmount('٢٠') as number, unit: 'g' }, opId: 'attempt-ar' },
    );
    const latin = await ports.manual.saveAndLog(
        { ...HALWA, labelAmount: 40, nutrients: { energy_kcal: 200, protein_g: 8 } },
        { date: DAY, meal: 'breakfast', quantity: { amount: 20, unit: 'g' }, opId: 'attempt-latin' },
    );
    assert.equal(latin.food.foodId, arabic.food.foodId);
    assert.equal((await store.listManualFoods()).length, 1, 'the digits do not make a second food');
    assert.equal((await store.listByDate(DAY)).length, 2, 'but they are two deliberate portions');
});

test('personal foods stay inside their own storage scope: a second scope sees none of them', async () => {
    /* Two accounts in one profile, as two scopes of the nutrition database. This
       is the layer the account will key on: the sync branch owns binding a
       session to a scope, and this test measures that the binding cannot leak. */
    const fake = createFakeIndexedDb();

    setNutritionDbName('load-nutrition-acct-a');
    const a = storeOn(fake);
    const portsA = createNutritionPorts({ store: a, catalog: emptyCatalog() });
    await portsA.manual.saveAndLog(HALWA, { date: DAY, meal: 'breakfast', quantity: EATEN_20, opId: 'acct-a-1' });
    assert.equal((await a.listManualFoods()).length, 1);
    await a.close();

    setNutritionDbName('load-nutrition-acct-b');
    const b = storeOn(fake);
    const portsB = createNutritionPorts({ store: b, catalog: emptyCatalog() });
    assert.equal((await b.listManualFoods()).length, 0, "B has none of A's foods");
    assert.equal((await b.listByDate(DAY)).length, 0, "B has none of A's log");
    assert.equal((await portsB.search.mine(20)).length, 0, '«أصنافي» is empty for B');
    assert.equal((await portsB.search.search('حلاوة', 20)).length, 0, 'and the search finds nothing of A');
    await b.close();

    /* A is where it was: one food, one entry, untouched by B's session. */
    setNutritionDbName('load-nutrition-acct-a');
    const back = storeOn(fake);
    assert.equal((await back.listManualFoods()).length, 1);
    assert.equal((await back.listByDate(DAY)).length, 1);
    await back.close();
    setNutritionDbName('load-nutrition');
});

test('a zero the label states is a value, and an empty field stays unknown', async () => {
    const store = storeOn(createFakeIndexedDb());
    const ports = createNutritionPorts({ store, catalog: emptyCatalog() });

    assert.equal(ports.parseValue('0'), 0, 'zero is a value on a label');
    assert.equal(ports.parseValue('٠'), 0);
    assert.equal(ports.parseValue(''), null, 'an empty field is unknown, not zero');
    assert.equal(ports.parseValue('-1'), null);
    assert.equal(ports.parseAmount('0'), null, 'a quantity of zero is still refused');

    /* "40 g: 200 kcal, fat 0 g" stores fat as 0 and leaves carb unknown. */
    const result = await ports.manual.saveAndLog(
        { ...HALWA, nutrients: { energy_kcal: 200, protein_g: 8, fat_g: 0 } },
        { date: DAY, meal: 'breakfast', quantity: EATEN_20, opId: 'attempt-zero' },
    );
    const stored = await store.getManualFood(result.food.foodId);
    assert.equal(stored?.nutrients.fat_g, 0, 'a measured zero is kept as zero');
    assert.equal(stored?.nutrients.carb_g, null, 'a field nobody typed is unknown');

    const day = await ports.log.day(DAY);
    const row = day.meals.find((m) => m.meal === 'breakfast')?.entries[0];
    assert.equal(row?.amounts.nutrients.fat_g, 0, 'and half of zero is still zero');
    assert.equal(row?.amounts.nutrients.carb_g, null);
});

test('a food typed from search is in my foods and is found by search afterwards', async () => {
    const fake = createFakeIndexedDb();
    const store = storeOn(fake);
    const ports = createNutritionPorts({ store, catalog: emptyCatalog() });

    assert.equal((await ports.search.search('حلاوة سمسم', 20)).length, 0, 'the catalog has no such food');

    await ports.manual.saveAndLog(HALWA, { date: DAY, meal: 'breakfast', quantity: EATEN_20, opId: 'attempt-5' });

    const mine = await ports.search.mine(20);
    assert.equal(mine.length, 1);
    assert.equal(mine[0].name.ar, 'حلاوة سمسم بيتي');
    assert.equal(mine[0].valueStatus, 'manual', 'a typed food says it was entered by hand');

    const hits = await ports.search.search('حلاوة سمسم', 20);
    assert.equal(hits.length, 1);
    assert.equal(hits[0].foodId, mine[0].foodId);
    assert.equal(hits[0].kcalPer100, 500);
});
