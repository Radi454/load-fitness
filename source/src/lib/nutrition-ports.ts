/* One implementation of the nutrition UI's ports, over path B's store and domain
   and path A's catalog reader.

   The UI calls only these; nothing here computes nutrition. Every number comes
   from domain/calculate or domain/summarize, every store call from
   features/nutrition/storage, and search from features/nutrition/catalog. */
import { buildSearchText, createCatalog, scoreRow, type Catalog } from '../features/nutrition/catalog';
import {
    calculatePortion, macroEnergyKcal, macroEnergyShareOf, parseAmountInput, parseNutrientInput, summarizeDay,
    summarizePortions,
} from '../features/nutrition/domain';
import { scaleNutrients } from '../features/nutrition/contracts/nutrients';
import { basisUnit } from '../features/nutrition/contracts/foods';
import { buildManualRevision, contentKeyOf } from '../features/nutrition/storage/manual';
import type { ManualFoodInput as StoredManualFoodInput } from '../features/nutrition/storage/manual';
import type {
    EntrySnapshot, FoodLogEntry, FoodRevision, MealSlot, Quantity, ResolvedQuantity,
} from '../features/nutrition/contracts';
import type { FoodSummary } from '../features/nutrition/contracts/foods';
import type {
    DayView, FoodRow, LoggedEntry, ManualFoodInput, ManualSaveResult, ManualSaveTarget, MealView, NutritionPorts,
    PortionPreview, PortionTotals, RecipeInput, RecipePreview, SavedMealReview, SavedMealView,
} from '../features/nutrition/ui';
import { buildRecipeRevision } from '../features/nutrition/storage/manual';
import { RECIPE_SERVING_PORTION } from '../features/nutrition/contracts/foods';
import { nutritionStore, todayKey } from './nutrition-bridge';
import { BACKUP_VERSION } from './storage';
import type { NutritionStore } from '../features/nutrition/storage';

const MEALS: MealSlot[] = ['breakfast', 'lunch', 'dinner', 'snack'];

let catalog: Catalog | null = null;

export function nutritionCatalog(): Catalog {
    if (!catalog) {
        catalog = createCatalog({ baseUrl: 'data/nutrition/', storage: window.localStorage });
    }
    return catalog;
}

/* Every write the nutrition half makes announces itself, so a screen that reads
   the record once at mount can follow it instead of showing a stale day. The card
   on Today is the case that matters: the person sets a target and taps through in
   the same breath, and the write lands after the card has already read. */
export const NUTRITION_CHANGED_EVENT = 'load:nutrition-changed';

function announceChanged(): void {
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(NUTRITION_CHANGED_EVENT));
}

function newId(): string {
    const c = globalThis.crypto as Crypto | undefined;
    if (c && typeof c.randomUUID === 'function') return c.randomUUID();
    return `e${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

/* A row from the search index. The brand rides along when the index carries it,
   and is null otherwise: a food without a brand is not a food with an empty one. */
function rowOf(summary: FoodSummary, food: FoodRevision | null): FoodRow {
    return {
        foodId: summary.foodId,
        revision: summary.revision,
        name: { en: summary.name.en, ar: summary.name.ar },
        preparation: summary.preparation,
        valueStatus: summary.valueStatus,
        brand: summary.brand ?? food?.brand ?? null,
        unit: food ? basisUnit(food.basis) : 'g',
        kcalPer100: food ? food.nutrients.energy_kcal ?? null : null,
    };
}

/* A portion preview rebuilt from a frozen snapshot, for an entry whose catalog
   revision is gone. Same shape as calculatePortion's, and the same arithmetic. */
function previewFromSnapshot(snapshot: EntrySnapshot, resolved: ResolvedQuantity, quantity: Quantity): PortionPreview {
    const nutrients = scaleNutrients(snapshot.nutrients, 100, resolved.amount);
    const source = nutrients.energy_kcal;
    const macro = macroEnergyKcal(nutrients);
    const estimated = source === null || source === undefined;
    return {
        quantity,
        resolved,
        basis: snapshot.basis,
        nutrients,
        energy: {
            kcal: estimated ? (macro ? macro.protein + macro.carb + macro.fat : null) : source,
            estimatedFromMacros: estimated,
        },
        macroEnergyShare: macroEnergyShareOf(macro),
    };
}

async function amountsOf(entry: FoodLogEntry): Promise<PortionPreview> {
    try {
        const food = await nutritionCatalog().get(entry.foodId, entry.foodRevision);
        if (food) return await calculatePortion(food, entry.quantity);
    } catch { /* the catalog is unreachable or the revision is gone */ }
    return previewFromSnapshot(entry.snapshot, entry.resolved, entry.quantity);
}

function snapshotOf(food: FoodRevision): EntrySnapshot {
    return {
        name: { en: food.names.en, ar: food.names.ar },
        preparation: food.preparation,
        basis: food.basis,
        nutrients: food.nutrients,
        valueStatus: food.valueStatus,
        source: food.source,
    };
}

/* A row built straight from a revision, for foods that are not in the catalog:
   the typed-in ones. Marked with their own value status, so the row says manual
   rather than pretending to be an analysed food. */
function rowFromRevision(food: FoodRevision): FoodRow {
    return {
        foodId: food.foodId,
        revision: food.revision,
        name: { en: food.names.en, ar: food.names.ar },
        preparation: food.preparation,
        valueStatus: food.valueStatus,
        brand: food.brand ?? null,
        unit: basisUnit(food.basis),
        kcalPer100: food.nutrients.energy_kcal ?? null,
    };
}

export type NutritionPortDeps = { store?: NutritionStore; catalog?: Catalog };

/* The UI's typed food, in the shape path B stores: the label's own portion goes
   in as `labelAmount` and every value with it, so path B converts once onto the
   100 basis and keeps the label's portion as a documented portion too. */
function toStoredManual(input: ManualFoodInput): StoredManualFoodInput {
    const nutrients: Record<string, number> = {};
    if (input.kind === 'label') {
        for (const [id, value] of Object.entries(input.nutrients)) {
            if (typeof value === 'number' && Number.isFinite(value)) nutrients[id] = value;
        }
    }
    return {
        names: { en: input.name, ar: input.name },
        brand: input.brand,
        basis: input.basis,
        labelAmount: input.labelAmount && input.labelAmount > 0
            ? { amount: input.labelAmount, unit: basisUnit(input.basis) }
            : undefined,
        nutrients: input.kind === 'label' ? (nutrients as never) : {},
        caloriesOnly: input.kind === 'energy_only'
            ? { energy_kcal: Number(input.nutrients.energy_kcal ?? 0) }
            : undefined,
    };
}

/* The typed-in foods that match a query, scored with the catalog's scorer so they
   can be ranked in one list with the catalog's own hits. */
async function typedRows(
    store: NutritionStore,
    query: string,
    limit: number,
): Promise<{ row: FoodRow; score: number }[]> {
    const typed = await store.listManualFoods().catch(() => []);
    const out: { row: FoodRow; score: number }[] = [];
    for (const food of typed) {
        const summary: FoodSummary = {
            foodId: food.foodId,
            revision: food.revision,
            name: { en: food.names.en, ar: food.names.ar },
            preparation: food.preparation,
            valueStatus: food.valueStatus,
            brand: food.brand ?? null,
            searchText: buildSearchText(food.names),
        };
        const score = scoreRow(summary, query);
        if (score > 0) out.push({ row: rowFromRevision(food), score });
    }
    out.sort((a, b) => b.score - a.score);
    return out.slice(0, limit);
}

/* One serving of a recipe and the whole dish, both read off the revision the
   builder produced: the serving through `calculatePortion`, the dish from the
   recipe block's own ingredient totals. */
async function recipePreviewOf(food: FoodRevision): Promise<RecipePreview> {
    const block = food.recipe;
    if (!block) throw new Error('a recipe revision carries its ingredient list');
    const portion = food.portions.find((p) => p.id === RECIPE_SERVING_PORTION) ?? food.portions[0];
    const perServing = await calculatePortion(food, { amount: 1, unit: 'portion', portionId: portion.id });
    const scale = block.cookedWeightG / 100;
    const dishNutrients = {
        protein_g: food.nutrients.protein_g === null || food.nutrients.protein_g === undefined ? null : food.nutrients.protein_g * scale,
        carb_g: food.nutrients.carb_g === null || food.nutrients.carb_g === undefined ? null : food.nutrients.carb_g * scale,
        fat_g: food.nutrients.fat_g === null || food.nutrients.fat_g === undefined ? null : food.nutrients.fat_g * scale,
    };
    const dishKcal = food.nutrients.energy_kcal === null || food.nutrients.energy_kcal === undefined
        ? null
        : food.nutrients.energy_kcal * scale;
    return {
        food,
        cookedWeightG: block.cookedWeightG,
        gramsPerServing: block.gramsPerServing,
        servings: block.servings,
        cookedWeightFromIngredients: block.cookedWeightFromIngredients,
        perServing,
        total: {
            count: block.ingredients.length,
            kcal: dishKcal,
            protein: dishNutrients.protein_g,
            carb: dishNutrients.carb_g,
            fat: dishNutrients.fat_g,
            unknownEnergy: dishKcal === null ? 1 : 0,
        },
    };
}

export function createNutritionPorts(deps: NutritionPortDeps = {}): NutritionPorts {
    /* Resolved per call, never captured: the store behind this changes when the
       account behind food storage changes, and a captured one would keep reading
       the previous account's database. */
    const store = () => deps.store ?? nutritionStore();
    const cat = () => deps.catalog ?? nutritionCatalog();
    const now = () => new Date();

    return {
        now,

        parseAmount(raw: string): number | null {
            try {
                const n = parseAmountInput(raw);
                return Number.isFinite(n) && n > 0 ? n : null;
            } catch {
                return null;
            }
        },

        /* A label that states "fat 0 g" recorded 0, not "unknown": the two mean
           different things and only one of them is a gap in the day. */
        parseValue(raw: string): number | null {
            if (typeof raw !== 'string' || !raw.trim()) return null;
            try {
                const n = parseNutrientInput(raw);
                return Number.isFinite(n) ? n : null;
            } catch {
                return null;
            }
        },

        settings: {
            get: () => store().getSettings(),
            /* The goal is the one setting that travels: it is dated to the
               person's own local day, and setting or clearing it is an operation
               in the same write. */
            async setTarget(kcal) {
                await store().setTarget(kcal, todayKey());
                announceChanged();
            },
            async setShowCard(show) {
                const current = await store().getSettings();
                await store().saveSettings({ ...current, showCard: show });
                announceChanged();
            },
        },

        search: {
            /* Catalog and typed-in foods are ranked together, by the catalog's own
               scorer, so a food the person typed is found the same way a catalog
               food is: same folding, same word rules, one ordered list. */
            async search(query, limit) {
                const catalog = cat();
                const catalogHits = await catalog.searchWithScores(query, limit).catch(() => []);
                const typed = await typedRows(store(), query, limit);
                const merged: { row: FoodRow; score: number }[] = [];
                for (const hit of catalogHits) {
                    const food = await catalog.get(hit.row.foodId, hit.row.revision).catch(() => null);
                    merged.push({ row: rowOf(hit.row, food), score: hit.score });
                }
                for (const { row, score } of typed) merged.push({ row, score });
                merged.sort((a, b) => b.score - a.score);
                return merged.slice(0, limit).map((m) => m.row);
            },
            /* A typed food has no catalog entry, so the store answers for it. */
            async get(foodId, revision) {
                const fromCatalog = await cat().get(foodId, revision).catch(() => null);
                if (fromCatalog) return fromCatalog;
                return store().getManualFood(foodId, revision).catch(() => null);
            },
            /* «أصنافي»: every food this person made, typed ones and home recipes
               alike, because both live in the foods store. */
            async mine(limit) {
                const typed = await store().listManualFoods().catch(() => []);
                return typed.slice(0, limit).map(rowFromRevision);
            },
            async recent(limit) {
                /* Real calendar days only: the storage layer refuses a bound it
                   cannot read as a date, and that throw used to empty the saved
                   meals beside it in the same Promise.all. */
                const entries = await store().listBetween('1970-01-01', '2999-12-31');
                const seen: string[] = [];
                const out: FoodRow[] = [];
                for (let i = entries.length - 1; i >= 0 && out.length < limit; i -= 1) {
                    const e = entries[i];
                    if (seen.includes(e.foodId)) continue;
                    seen.push(e.foodId);
                    const food = (await cat().get(e.foodId, e.foodRevision).catch(() => null))
                        ?? (await store().getManualFood(e.foodId, e.foodRevision).catch(() => null));
                    if (food) {
                        out.push({
                            ...rowOf({
                                foodId: food.foodId, revision: food.revision, name: { en: food.names.en, ar: food.names.ar },
                                preparation: food.preparation, valueStatus: food.valueStatus, searchText: '',
                            }, food),
                            /* «الأخيرة» carries the amount it was last logged at, so the
                               quantity step opens on it and the person only confirms. */
                            lastQuantity: e.quantity,
                        });
                    }
                }
                return out;
            },
        },

        log: {
            async day(date): Promise<DayView> {
                const entries = await store().listByDate(date);
                const logged: LoggedEntry[] = [];
                for (const entry of entries) logged.push({ entry, amounts: await amountsOf(entry) });
                const meals: MealView[] = MEALS.map((meal) => {
                    const own = logged.filter((l) => l.entry.meal === meal);
                    const known = own.map((l) => l.amounts.energy.kcal).filter((k): k is number => k !== null);
                    return { meal, entries: own, kcal: own.length === 0 ? 0 : known.length === own.length ? known.reduce((a, b) => a + b, 0) : null };
                });
                const totals = summarizeDay(entries, { date });
                return { date, meals, totals };
            },
            async add({ food, quantity, date, meal }) {
                const amounts = await calculatePortion(food, quantity);
                const entry: FoodLogEntry = {
                    id: newId(),
                    date,
                    createdAt: now().toISOString(),
                    meal,
                    foodId: food.foodId,
                    foodRevision: food.revision,
                    quantity,
                    resolved: amounts.resolved,
                    snapshot: snapshotOf(food),
                };
                await store().addEntry(entry);
            },
            async update(id, change) {
                const entry = await store().getEntry(id);
                if (!entry) return;
                let next = { ...entry };
                if (change.date) next.date = change.date;
                if (change.meal) next.meal = change.meal;
                if (change.quantity) {
                    const food = await nutritionCatalog().get(entry.foodId, entry.foodRevision).catch(() => null);
                    /* With the revision gone the snapshot still scales, but only in
                       its own unit: a new unit needs the density the food carried. */
                    const amounts = food
                        ? calculatePortion(food, change.quantity)
                        : previewFromSnapshot(entry.snapshot, {
                            unit: basisUnit(entry.snapshot.basis),
                            amount: change.quantity.unit === basisUnit(entry.snapshot.basis) ? change.quantity.amount : entry.resolved.amount,
                        }, change.quantity);
                    next.quantity = change.quantity;
                    next.resolved = amounts.resolved;
                }
                await store().updateEntry(next);
            },
            remove: (id) => store().deleteEntry(id).then(() => undefined),
            /* Undo is the same entry id coming back, not a copy: a re-added copy
               would be a second record of one meal. Do not "fix" this into a new id. */
            restore: (entry) => store().addEntry(entry).then(() => undefined),
            /* The add sheet's tray: every staged item in one transaction, so a
               five-item meal lands whole or not at all. */
            async addMany(inputs) {
                const built: FoodLogEntry[] = [];
                /* One millisecond apart, in the order they were staged: a meal
                   written in one transaction shares one timestamp otherwise, and
                   the log would then order it by id, which is random. */
                const base = now().getTime();
                for (let index = 0; index < inputs.length; index += 1) {
                    const input = inputs[index];
                    const amounts = await calculatePortion(input.food, input.quantity);
                    built.push({
                        id: newId(),
                        date: input.date,
                        createdAt: new Date(base + index).toISOString(),
                        meal: input.meal,
                        foodId: input.food.foodId,
                        foodRevision: input.food.revision,
                        quantity: input.quantity,
                        resolved: amounts.resolved,
                        snapshot: snapshotOf(input.food),
                    });
                }
                if (!built.length) return;
                await store().addEntries(built);
            },
            async repeatAs(items, target) {
                /* One write for the whole copy: a meal of any length lands whole or
                   not at all, which is what the repeat sheet promises. */
                const built: FoodLogEntry[] = [];
                for (const { entry, quantity } of items) {
                    /* The amount is resolved against the food's own revision, so an
                       edited quantity is scaled by path B's arithmetic. When that
                       revision is gone the entry keeps the amount it was logged with,
                       and the sheet only offers an amount it can resolve. */
                    let resolved = entry.resolved;
                    let settled = false;
                    try {
                        const food = await nutritionCatalog().get(entry.foodId, entry.foodRevision);
                        if (food) {
                            resolved = (await calculatePortion(food, quantity)).resolved;
                            settled = true;
                        }
                    } catch { /* fall through to the snapshot below */ }
                    if (!settled && quantity.unit === basisUnit(entry.snapshot.basis)) {
                        /* A food this person typed lives in the store, not in the
                           catalog, and the catalog's arithmetic refuses a quantity it
                           cannot resolve against a label basis. The amount the sheet
                           offers is already in the food's own basis unit, so the
                           resolved amount is that number and the frozen snapshot
                           scales it exactly. */
                        resolved = { amount: quantity.amount, unit: quantity.unit };
                    }
                    built.push({
                        ...entry,
                        id: newId(),
                        quantity,
                        resolved,
                        date: target.date,
                        meal: target.meal,
                        createdAt: now().toISOString(),
                    });
                }
                await store().addEntries(built);
            },
        },

        saved: {
            async list(): Promise<SavedMealView[]> {
                const meals = await store().listSavedMeals();
                return meals.map((meal) => {
                    const known = meal.items.map((i) => {
                        const n = scaleNutrients(i.snapshot.nutrients, 100, i.resolved.amount);
                        return n.energy_kcal ?? null;
                    });
                    return {
                        meal,
                        itemCount: meal.items.length,
                        kcal: known.length === 0 ? 0 : known.every((k) => k !== null) ? (known as number[]).reduce((a, b) => a + b, 0) : null,
                    };
                });
            },
            async save({ name, entries }) {
                await store().saveMeal({
                    id: newId(),
                    name,
                    createdAt: now().toISOString(),
                    items: entries.map((e) => ({
                        foodId: e.foodId,
                        foodRevision: e.foodRevision,
                        quantity: e.quantity,
                        resolved: e.resolved,
                        snapshot: e.snapshot,
                    })),
                });
            },
            async review(mealId): Promise<SavedMealReview> {
                const meal = await store().getSavedMeal(mealId);
                if (!meal) return { items: [], kcal: 0 };
                const items = [];
                for (const item of meal.items) {
                    const food = await nutritionCatalog().get(item.foodId, item.foodRevision).catch(() => null);
                    const amounts = food
                        ? await calculatePortion(food, item.quantity)
                        : previewFromSnapshot(item.snapshot, item.resolved, item.quantity);
                    items.push({ item, amounts });
                }
                const known = items.map((i) => i.amounts.energy.kcal).filter((k): k is number => k !== null);
                return { items, kcal: items.length === 0 ? 0 : known.length === items.length ? known.reduce((a, b) => a + b, 0) : null };
            },
            async log({ mealId, date, meal, quantities, omit }) {
                const saved = await store().getSavedMeal(mealId);
                if (!saved) return;
                const items = [];
                const dropped = new Set(omit ?? []);
                for (let i = 0; i < saved.items.length; i += 1) {
                    if (dropped.has(i)) continue;
                    const item = saved.items[i];
                    const quantity = quantities[i] ?? item.quantity;
                    const food = await nutritionCatalog().get(item.foodId, item.foodRevision).catch(() => null);
                    const amounts = food
                        ? await calculatePortion(food, quantity)
                        : previewFromSnapshot(item.snapshot, item.resolved, quantity);
                    items.push({ ...item, quantity, resolved: amounts.resolved });
                }
                await store().replayMeal({ ...saved, items }, { date, meal });
            },
            remove: (mealId) => store().deleteSavedMeal(mealId).then(() => undefined),
        },

        /* Exposed for the search path: typed-in foods scored with the catalog's
           own rules, so they sit in the same ranking. */
        portion: {
            async calculate(food, quantity) { return calculatePortion(food, quantity); },
            async scaleFromSnapshot(snapshot, resolved) {
                return previewFromSnapshot(snapshot, resolved, { amount: resolved.amount, unit: resolved.unit });
            },
            total(items: PortionPreview[]): PortionTotals {
                return summarizePortions(items);
            },
        },

        /* A home recipe: the ingredients' totals over the cooked weight, done by
           path B's builder, then read back through the same portion arithmetic a
           logged food goes through, so the serving is not a second calculation. */
        recipe: {
            async preview(input: RecipeInput): Promise<RecipePreview> {
                return recipePreviewOf(buildRecipeRevision({
                    name: input.name,
                    items: input.items,
                    cookedWeightG: input.cookedWeightG,
                    servings: input.servings,
                }));
            },
            async create(input: RecipeInput): Promise<RecipePreview> {
                const stored = await store().createRecipeFood({
                    name: input.name,
                    items: input.items,
                    cookedWeightG: input.cookedWeightG,
                    servings: input.servings,
                });
                return recipePreviewOf(stored.food);
            },
        },

        backup: {
            /* The slice, in a small envelope of its own so the file says what it
               is and carries its version. The same app reads it back: the
               nutrition store accepts the slice shape as well as the app
               envelope, and the shell's import takes a nutrition-only file. */
            async export() {
                const slice = await store().exportBackupSlice({ version: BACKUP_VERSION });
                const json = JSON.stringify({
                    app: 'load',
                    version: BACKUP_VERSION,
                    exportedAt: now().toISOString(),
                    data: slice,
                }, null, 1);
                return { filename: `one-more-nutrition-${todayKey(now())}.json`, json };
            },
            /* clearNutrition clears entries, saved meals, typed foods and the
               settings key in one readwrite transaction, in the nutrition
               database only, and resolves when that transaction completes. */
            async wipe() {
                await store().clearNutrition();
            },
        },

        manual: {
            /* The label's numbers as the person typed them, run through path B's
               own builder and portion arithmetic: the form shows the number that
               will be logged, and this layer computes none of it. The revision
               number here is a placeholder, because the store assigns the real one
               inside the write. */
            async preview(input, quantity) {
                const candidate = buildManualRevision(toStoredManual(input));
                return calculatePortion({ ...candidate, revision: 1 }, quantity);
            },
            async saveOnly(input) {
                const result = await store().createManualFood(toStoredManual(input));
                return { food: result.food, created: result.created };
            },
            async saveAndLog(input, target: ManualSaveTarget): Promise<ManualSaveResult> {
                const result = await store().saveManualFoodAndLog({
                    food: toStoredManual(input),
                    quantity: target.quantity,
                    date: target.date,
                    meal: target.meal,
                    opId: target.opId,
                });
                return { food: result.food, created: result.created, logged: result.logged };
            },
            /* Whether the food this input would store is already there: that is the
               difference between "the food is saved, the log stopped" and "nothing
               was saved" when a write fails. */
            async isStored(input) {
                const candidate = buildManualRevision(toStoredManual(input));
                const existing = await store().getManualFood(candidate.foodId).catch(() => null);
                if (!existing) return false;
                return contentKeyOf(existing) === contentKeyOf({ ...candidate, revision: existing.revision });
            },
        },
    };
}

let sharedPorts: NutritionPorts | null = null;

/* One ports object for the whole app: the store, the catalog and the clock are
   shared, so the card, the page and the settings row see the same state. */
export function nutritionPorts(): NutritionPorts {
    if (!sharedPorts) sharedPorts = createNutritionPorts();
    return sharedPorts;
}
