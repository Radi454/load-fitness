/* TEST DOUBLE for the screenshot harness only.
 *
 * It implements the UI's ports over the sample foods so the screens can be
 * rendered and clicked before paths A and B merge. It is never imported by the
 * app: the main engineer wires the real catalog reader and storage repositories.
 *
 * The scaling and summing below repeat what path B owns (`calculatePortion`,
 * `summarizeDay`) on purpose, so the harness can show numbers at all. They use
 * the contract's own primitives (`resolveQuantity`, `scaleNutrients`) and are
 * replaced wholesale when B lands. */
import {
    KCAL_PER_GRAM, MACRO_IDS, NUTRIENT_IDS, isKnown, resolveQuantity, scaleNutrients,
} from '../../contracts';
import type {
    EntrySnapshot, FoodLogEntry, FoodRevision, MealSlot, NutrientAmounts, NutrientId,
    NutritionSettings, Quantity, ResolvedQuantity, SavedMeal, SavedMealItem,
} from '../../contracts';
import type {
    DayView, DayTotalsView, FoodRow, LoggedEntry, ManualFoodInput, MealView, NutritionPorts, PortionPreview,
    PortionTotals, RecipeInput, RecipePreview, SavedMealView,
} from '../ports';
import { SAMPLE_BRANDS, SAMPLE_FOODS } from './sample-foods';

const snapshotOf = (food: FoodRevision): EntrySnapshot => ({
    name: food.names,
    preparation: food.preparation,
    basis: food.basis,
    nutrients: food.nutrients,
    valueStatus: food.valueStatus,
    source: food.source,
});

const preview = (snapshot: EntrySnapshot, quantity: Quantity, resolved: ResolvedQuantity): PortionPreview => {
    const nutrients = scaleNutrients(snapshot.nutrients, 100, resolved.amount);
    const sourceKcal = isKnown(nutrients.energy_kcal) ? nutrients.energy_kcal : null;
    const macroKcal = MACRO_IDS.every((id) => isKnown(nutrients[id]))
        ? MACRO_IDS.reduce((sum, id) => sum + (nutrients[id] as number) * KCAL_PER_GRAM[id], 0)
        : null;
    const energy = sourceKcal !== null
        ? { kcal: sourceKcal, estimatedFromMacros: false }
        : macroKcal !== null
            ? { kcal: macroKcal, estimatedFromMacros: true }
            : { kcal: null, estimatedFromMacros: false };
    const share = (() => {
        if (!MACRO_IDS.every((id) => isKnown(nutrients[id]))) return null;
        const p = (nutrients.protein_g as number) * 4;
        const c = (nutrients.carb_g as number) * 4;
        const f = (nutrients.fat_g as number) * 9;
        const sum = p + c + f;
        if (!sum) return null;
        const r = (v: number) => Math.round((v / sum) * 1000) / 10;
        return { protein: r(p), carb: r(c), fat: r(f) };
    })();
    return { quantity, resolved, basis: snapshot.basis, nutrients, energy, macroEnergyShare: share };
};

/** The running total the add sheet shows, over the previews it holds. Same rule
 *  as path B's `summarizePortions`: a nutrient one item does not know makes the
 *  total unknown rather than quietly smaller. */
const totalOf = (items: PortionPreview[]): PortionTotals => {
    const sum = (pick: (item: PortionPreview) => number | null | undefined): number | null => {
        let total = 0;
        for (const item of items) {
            const value = pick(item);
            if (!isKnown(value)) return null;
            total += value;
        }
        return items.length ? total : 0;
    };
    return {
        count: items.length,
        kcal: sum((item) => item.energy.kcal),
        protein: sum((item) => item.nutrients.protein_g),
        carb: sum((item) => item.nutrients.carb_g),
        fat: sum((item) => item.nutrients.fat_g),
        unknownEnergy: items.filter((item) => !isKnown(item.energy.kcal)).length,
    };
};

/** A recipe in the harness: the same shape the app's builder produces, so the
 *  sheet can be screenshotted without storage. */
const recipePreview = (input: RecipeInput, stored: boolean): RecipePreview => {
    const grams = input.items.reduce((sum, item) => sum + item.grams, 0);
    const cookedWeightG = input.cookedWeightG ?? grams;
    const servings = input.servings ?? 1;
    const gramsPerServing = cookedWeightG / servings;
    const nutrients: NutrientAmounts = {};
    for (const id of NUTRIENT_IDS) {
        let total = 0;
        let known = true;
        for (const item of input.items) {
            const value = scaleNutrients(item.food.nutrients, 100, item.grams)[id];
            if (!isKnown(value)) { known = false; break; }
            total += value;
        }
        nutrients[id] = known ? (total * 100) / cookedWeightG : null;
    }
    const food: FoodRevision = {
        foodId: stored ? `recipe-${input.name}` : 'recipe-preview',
        revision: stored ? 1 : 0,
        names: { en: input.name, ar: input.name, aliases: [] },
        preparation: 'cooked',
        source: { provider: 'recipe_estimate', datasetVersion: 'user', recordId: 'recipe-preview', license: 'n/a' },
        valueStatus: 'recipe_estimate',
        basis: { kind: 'per_100_g' },
        nutrients,
        portions: [{ id: 'serving', label: { en: 'serving', ar: 'حصة' }, amount: gramsPerServing, unit: 'g', source: 'recipe' }],
        recipe: {
            ingredients: input.items.map((item) => ({
                foodId: item.food.foodId, foodRevision: item.food.revision, name: item.food.names, grams: item.grams,
            })),
            cookedWeightG, servings, gramsPerServing, cookedWeightFromIngredients: input.cookedWeightG === null,
        },
    };
    const perServing = preview(snapshotOf(food), { amount: 1, unit: 'portion', portionId: 'serving' }, { amount: gramsPerServing, unit: 'g' });
    return {
        food,
        cookedWeightG,
        gramsPerServing,
        servings,
        cookedWeightFromIngredients: input.cookedWeightG === null,
        perServing,
        total: totalOf([preview(snapshotOf(food), { amount: cookedWeightG, unit: 'g' }, { amount: cookedWeightG, unit: 'g' })]),
    };
};

const rowOf = (food: FoodRevision): FoodRow => ({
    foodId: food.foodId,
    revision: food.revision,
    name: food.names,
    preparation: food.preparation,
    valueStatus: food.valueStatus,
    brand: SAMPLE_BRANDS[food.foodId] ?? null,
    unit: food.basis.kind === 'per_100_ml' ? 'ml' : 'g',
    kcalPer100: isKnown(food.nutrients.energy_kcal) ? food.nutrients.energy_kcal : null,
});

const normalize = (text: string): string => text
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .replace(/\u0640/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .toLowerCase();

let seq = 0;
const uid = (prefix: string) => `${prefix}-${(seq += 1).toString(36)}`;

function entryOf(food: FoodRevision, quantity: Quantity, date: string, meal: MealSlot): FoodLogEntry {
    const resolved = resolveQuantity(food, quantity);
    return {
        id: uid('entry'),
        date,
        createdAt: new Date().toISOString(),
        meal,
        foodId: food.foodId,
        foodRevision: food.revision,
        quantity,
        resolved,
        snapshot: snapshotOf(food),
    };
}

const foodById = (id: string): FoodRevision | undefined => SAMPLE_FOODS.find((f) => f.foodId === id);
const g = (foodId: string, amount: number): Quantity => ({ amount, unit: foodById(foodId)?.basis.kind === 'per_100_ml' ? 'ml' : 'g' });

export type FixtureOptions = {
    /** Fixed clock, so the screenshots and the day keys are stable. */
    today?: Date;
    targetKcal?: number | null;
    showCard?: boolean;
    /** Makes the next search call fail, to show the failure state. */
    failSearch?: boolean;
    /** Makes the next write fail, to show the honest save failure. */
    failWrite?: boolean;
    /** Reports path B's no_indexeddb, to show the storage-unavailable state. */
    storageUnavailable?: boolean;
    /** Makes the wipe reject, to show the failure instead of a false success. */
    failWipe?: boolean;
};

export function createFixturePorts(options: FixtureOptions = {}): NutritionPorts & { seed(): void; entriesFor(date: string): FoodLogEntry[] } {
    const now = options.today ?? new Date(2026, 11, 10, 13, 20, 0);
    const todayKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const yesterdayKey = (() => {
        const d = new Date(now);
        d.setDate(d.getDate() - 1);
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    })();

    let settings: NutritionSettings = {
        targetKcal: options.targetKcal === undefined ? 2000 : options.targetKcal,
        showCard: options.showCard ?? true,
    };
    let entries: FoodLogEntry[] = [];
    let saved: SavedMeal[] = [];
    const failSearch = !!options.failSearch;
    let failWrite = !!options.failWrite;
    const unavailable = !!options.storageUnavailable;
    const refuse = <T,>(): Promise<T> => Promise.reject(Object.assign(new Error('no_indexeddb: device storage is unavailable'), { code: 'no_indexeddb' }));

    const seed = () => {
        entries = [];
        saved = [];
        const add = (foodId: string, amount: number, meal: MealSlot, date = todayKey) => {
            const food = foodById(foodId);
            if (!food) return;
            entries.push(entryOf(food, g(foodId, amount), date, meal));
        };
        add('sample-foul', 150, 'breakfast');
        add('sample-baladi-bread', 100, 'breakfast');
        add('sample-tea', 200, 'breakfast');
        add('sample-mango', 200, 'breakfast');
        add('sample-koshari', 250, 'lunch');
        add('sample-chicken', 150, 'lunch');
        add('sample-yoghurt', 150, 'dinner');
        add('sample-banana', 120, 'snack');

        add('sample-egg', 100, 'breakfast', yesterdayKey);
        add('sample-cheese', 30, 'breakfast', yesterdayKey);
        add('sample-baladi-bread', 90, 'breakfast', yesterdayKey);
        add('sample-rice', 200, 'lunch', yesterdayKey);
        add('sample-chicken', 180, 'lunch', yesterdayKey);

        const itemsOf = (ids: [string, number][]): SavedMealItem[] => ids.map(([id, amount]) => {
            const food = foodById(id) as FoodRevision;
            const quantity = g(id, amount);
            return {
                foodId: food.foodId,
                foodRevision: food.revision,
                quantity,
                resolved: resolveQuantity(food, quantity),
                snapshot: snapshotOf(food),
            };
        });
        saved = [
            { id: 'saved-breakfast', name: 'فطاري المعتاد', createdAt: now.toISOString(), items: itemsOf([['sample-foul', 150], ['sample-baladi-bread', 100], ['sample-tea', 200]]) },
            { id: 'saved-work-lunch', name: 'غدا الشغل', createdAt: now.toISOString(), items: itemsOf([['sample-koshari', 250], ['sample-chicken', 150]]) },
        ];
    };
    seed();

    const dayTotals = (date: string): DayTotalsView => {
        const dayEntries = entries.filter((e) => e.date === date);
        const totals = {} as Record<NutrientId, { total: number; missingEntries: number; knownEntries: number }>;
        for (const id of NUTRIENT_IDS) totals[id] = { total: 0, missingEntries: dayEntries.length, knownEntries: 0 };
        const breakdown = { fromSource: 0, fromMacros: 0, unknown: 0 };
        let energyKcal = 0;
        let energyKnown = true;
        for (const entry of dayEntries) {
            const p = preview(entry.snapshot, entry.quantity, entry.resolved);
            for (const id of NUTRIENT_IDS) {
                const value = p.nutrients[id];
                if (isKnown(value)) {
                    totals[id].total += value;
                    totals[id].knownEntries += 1;
                    totals[id].missingEntries -= 1;
                }
            }
            if (isKnown(p.nutrients.energy_kcal)) {
                energyKcal += p.nutrients.energy_kcal as number;
                breakdown.fromSource += 1;
            } else if (MACRO_IDS.every((id) => isKnown(p.nutrients[id]))) {
                energyKcal += MACRO_IDS.reduce((sum, id) => sum + (p.nutrients[id] as number) * KCAL_PER_GRAM[id], 0);
                breakdown.fromMacros += 1;
            } else {
                breakdown.unknown += 1;
                energyKnown = false;
            }
        }
        const macroShare = (() => {
            if (!dayEntries.length) return null;
            if (!MACRO_IDS.every((id) => totals[id].knownEntries === dayEntries.length)) return null;
            const p = totals.protein_g.total * 4;
            const c = totals.carb_g.total * 4;
            const f = totals.fat_g.total * 9;
            const sum = p + c + f;
            if (!sum) return null;
            const r = (v: number) => Math.round((v / sum) * 1000) / 10;
            return { protein: r(p), carb: r(c), fat: r(f) };
        })();
        return {
            date,
            entries: dayEntries.length,
            nutrients: totals,
            macroEnergyShare: macroShare,
            energy: {
                kcal: dayEntries.length === 0 ? 0 : energyKnown ? energyKcal : null,
                estimatedFromMacros: dayEntries.length > 0 && energyKnown && breakdown.fromMacros > 0,
            },
            energyBreakdown: breakdown,
        };
    };

    const dayView = (date: string): DayView => {
        const meals: MealView[] = (['breakfast', 'lunch', 'dinner', 'snack'] as MealSlot[]).map((meal) => {
            const list: LoggedEntry[] = entries
                .filter((e) => e.date === date && e.meal === meal)
                .map((entry) => ({ entry, amounts: preview(entry.snapshot, entry.quantity, entry.resolved) }));
            const known = list.map((l) => l.amounts.energy.kcal).filter(isKnown);
            return { meal, entries: list, kcal: known.length ? known.reduce((a, b) => a + b, 0) : null };
        });
        return { date, meals, totals: dayTotals(date) };
    };

    const savedView = (meal: SavedMeal): SavedMealView => {
        const known = meal.items.map((i) => preview(i.snapshot, i.quantity, i.resolved).energy.kcal).filter(isKnown);
        return { meal, itemCount: meal.items.length, kcal: known.length === meal.items.length ? known.reduce((a, b) => a + b, 0) : null };
    };

    return {
        seed,
        entriesFor: (date: string) => entries.filter((e) => e.date === date),
        now: () => now,
        /* Stand-in for path B's parseAmountInput: Arabic-Indic and Persian digits,
           a decimal comma, thousands separators; refuses zero, negatives and junk. */
        parseAmount: (raw: string): number | null => {
            let text = raw
                .replace(/[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069\u064b-\u0652]/g, '')
                .replace(/[\u0660-\u0669\u06f0-\u06f9]/g, (ch) => {
                    const code = ch.charCodeAt(0);
                    return String(code - (code >= 0x06f0 ? 0x06f0 : 0x0660));
                })
                .replace(/\u066b/g, '.')
                .replace(/\u066c/g, ',')
                .trim();
            if (!text) return null;
            if (text.includes('.')) text = text.replace(/,/g, '');
            else if (/^\d{1,3}(,\d{3})+$/.test(text)) text = text.replace(/,/g, '');
            else text = text.replace(/,/g, '.');
            if (!/^\d+(\.\d*)?$|^\.\d+$/.test(text)) return null;
            const n = Number(text);
            if (!Number.isFinite(n) || n <= 0 || n > 1_000_000) return null;
            return n;
        },
        /* The same reading, but zero is allowed: a label can state "fat 0 g". */
        parseValue: (raw: string): number | null => {
            const zeroOk = raw.trim();
            if (!zeroOk) return null;
            const n = Number(zeroOk.replace(/[\u0660-\u0669\u06f0-\u06f9]/g, (ch) => {
                const code = ch.charCodeAt(0);
                return String(code - (code >= 0x06f0 ? 0x06f0 : 0x0660));
            }).replace(/\u066b/g, '.').replace(/,/g, '.'));
            return Number.isFinite(n) && n >= 0 && n <= 1_000_000 ? n : null;
        },
        settings: {
            get: async () => (unavailable ? refuse<NutritionSettings>() : settings),
            setTarget: async (kcal) => { settings = { ...settings, targetKcal: kcal }; },
            setShowCard: async (show) => { settings = { ...settings, showCard: show }; },
        },
        search: {
            search: async (query, limit) => {
                if (failSearch) throw new Error('sample search failure');
                const q = normalize(query.trim());
                const all = SAMPLE_FOODS.filter((f) => {
                    if (!q) return true;
                    const hay = normalize([f.names.en, f.names.ar ?? '', ...f.names.aliases, SAMPLE_BRANDS[f.foodId] ?? ''].join(' '));
                    return hay.includes(q);
                });
                return all.slice(0, limit).map(rowOf);
            },
            get: async (foodId, revision) => {
                const food = foodById(foodId);
                if (!food) return null;
                return revision === undefined || food.revision === revision ? food : null;
            },
            /* The harness has no typed foods or recipes of its own; the samples
               stand in for them so «أصنافي» has something to show. */
            recent: async (limit) => entries
                .slice()
                .reverse()
                .map((e) => foodById(e.foodId))
                .filter((f): f is FoodRevision => !!f)
                .filter((f, i, list) => list.findIndex((x) => x.foodId === f.foodId) === i)
                .slice(0, limit)
                .map(rowOf),
            mine: async (limit) => SAMPLE_FOODS
                .filter((f) => f.valueStatus === 'manual' || f.valueStatus === 'label')
                .slice(0, limit)
                .map(rowOf),
        },
        log: {
            day: async (date) => (unavailable ? refuse<DayView>() : dayView(date)),
            add: async ({ food, quantity, date, meal }) => {
                if (unavailable) await refuse<never>();
                if (failWrite) { failWrite = false; throw new Error('sample write failure'); }
                entries = [...entries, entryOf(food, quantity, date, meal)];
            },
            update: async (id, change) => {
                entries = entries.map((e) => {
                    if (e.id !== id) return e;
                    const quantity = change.quantity ?? e.quantity;
                    const resolved = change.quantity
                        ? (() => {
                            const food = foodById(e.foodId);
                            return food ? resolveQuantity(food, quantity) : { amount: quantity.amount, unit: e.resolved.unit };
                        })()
                        : e.resolved;
                    return { ...e, quantity, resolved, meal: change.meal ?? e.meal, date: change.date ?? e.date };
                });
            },
            addMany: async (list) => {
                if (unavailable) await refuse<never>();
                if (failWrite) { failWrite = false; throw new Error('sample write failure'); }
                entries = [...entries, ...list.map(({ food, quantity, date, meal }) => entryOf(food, quantity, date, meal))];
            },
            remove: async (id) => { entries = entries.filter((e) => e.id !== id); },
            restore: async (entry) => { if (!entries.some((e) => e.id === entry.id)) entries = [...entries, entry]; },
            repeatAs: async (items, target) => {
                for (const { entry: source, quantity } of items) {
                    entries = [...entries, { ...source, id: uid('entry'), quantity, date: target.date, meal: target.meal, createdAt: new Date().toISOString() }];
                }
            },
        },
        saved: {
            list: async () => saved.map(savedView),
            save: async ({ name, entries: list }) => {
                saved = [...saved, {
                    id: uid('saved'),
                    name,
                    createdAt: new Date().toISOString(),
                    items: list.map((e) => ({
                        foodId: e.foodId, foodRevision: e.foodRevision, quantity: e.quantity, resolved: e.resolved, snapshot: e.snapshot,
                    })),
                }];
            },
            review: async (mealId) => {
                const meal = saved.find((m) => m.id === mealId);
                if (!meal) throw new Error('no such saved meal');
                const items = meal.items.map((item) => ({ item, amounts: preview(item.snapshot, item.quantity, item.resolved) }));
                const known = items.map((i) => i.amounts.energy.kcal).filter(isKnown);
                return { items, kcal: known.length === items.length ? known.reduce((a, b) => a + b, 0) : null };
            },
            log: async ({ mealId, date, meal, quantities }) => {
                const found = saved.find((m) => m.id === mealId);
                if (!found) throw new Error('no such saved meal');
                found.items.forEach((item, index) => {
                    const quantity = quantities[index] ?? item.quantity;
                    const resolved: ResolvedQuantity = quantities[index]
                        ? { amount: quantity.amount, unit: item.resolved.unit }
                        : item.resolved;
                    entries = [...entries, {
                        id: uid('entry'), date, createdAt: new Date().toISOString(), meal,
                        foodId: item.foodId, foodRevision: item.foodRevision, quantity, resolved, snapshot: item.snapshot,
                    }];
                });
            },
            remove: async (mealId) => { saved = saved.filter((m) => m.id !== mealId); },
        },
        portion: {
            calculate: async (food, quantity) => preview(snapshotOf(food), quantity, resolveQuantity(food, quantity)),
            scaleFromSnapshot: async (snapshot, resolved) => preview(snapshot, { amount: resolved.amount, unit: resolved.unit }, resolved),
            total: (items) => totalOf(items),
        },
        recipe: {
            preview: async (input) => recipePreview(input, false),
            create: async (input) => recipePreview(input, true),
        },
        backup: {
        export: async () => {
            if (unavailable) await refuse<never>();
            return {
                filename: `one-more-nutrition-${todayKey}.json`,
                json: JSON.stringify({
                    app: 'load', version: 2, exportedAt: now.toISOString(),
                    data: { settings: { nutrition: settings }, foodEntries: entries, savedMeals: saved },
                }, null, 2),
            };
        },
        wipe: async () => {
            if (unavailable) await refuse<never>();
            if (options.failWipe) throw new Error('sample wipe failure');
            entries = [];
            saved = [];
            settings = { ...settings, targetKcal: null };
        },
    },
    manual: {
            /* The harness's stand-in for path B's builder: the label's own portion
               is converted once onto the 100 basis, the same rule the store keeps. */
            preview: async (input: ManualFoodInput, quantity: Quantity) => {
                const food = manualRevisionOf(input);
                return preview(snapshotOf(food), quantity, resolveQuantity(food, quantity));
            },
            saveOnly: async (input: ManualFoodInput) => {
                if (unavailable) await refuse<never>();
                if (failWrite) { failWrite = false; throw new Error('sample write failure'); }
                const food = manualRevisionOf(input);
                SAMPLE_FOODS.push(food);
                return { food, created: true };
            },
            saveAndLog: async (input: ManualFoodInput, target) => {
                if (unavailable) await refuse<never>();
                if (failWrite) { failWrite = false; throw new Error('sample write failure'); }
                const food = manualRevisionOf(input);
                SAMPLE_FOODS.push(food);
                const entry = entryOf(food, target.quantity, target.date, target.meal);
                entries.push(entry);
                return { food, created: true, logged: 'added' as const };
            },
            isStored: async (input: ManualFoodInput) =>
                SAMPLE_FOODS.some((f) => f.names.en === input.name && f.basis.kind === input.basis.kind),
        },
    };

    function manualRevisionOf(input: ManualFoodInput): FoodRevision {
        const per100: NutrientAmounts = {};
        const factor = input.labelAmount && input.labelAmount > 0 ? 100 / input.labelAmount : 1;
        for (const [id, value] of Object.entries(input.nutrients) as [NutrientId, number | null][]) {
            per100[id] = value === null ? null : value * factor;
        }
        return {
            foodId: uid('manual'),
            revision: 1,
            names: { en: input.name, ar: input.name, aliases: [] },
            preparation: 'unspecified',
            source: { provider: 'manual', datasetVersion: 'harness', recordId: uid('m'), license: 'n/a' },
            valueStatus: input.kind === 'label' ? 'label' : 'manual',
            basis: input.basis,
            nutrients: per100,
            portions: [],
            brand: input.brand,
        };
    }
}
