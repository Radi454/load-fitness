/* Validation for everything that reaches the nutrition stores (plan §6, P1).
 *
 * The security review's P1 finding was that import checked the outer shape and
 * let malformed inner records into storage and onto the screen. So every entry,
 * saved meal and settings object is checked field by field here, before it is
 * written, and the validated result is rebuilt from known fields only: unknown
 * keys are rejected rather than stored.
 *
 * Rules this file exists to enforce:
 * - A nutrient value is a finite number or null. A measured zero is a value.
 * - An entry's `resolved` unit must match its snapshot's basis: grams for per
 *   100 g, millilitres for per 100 ml. A mismatch would scale the wrong thing.
 * - Dates are real local calendar days ('YYYY-MM-DD'), never a UTC slice.
 * - Strings and arrays have ceilings, so a hostile or broken file cannot fill
 *   the device. */
import { NUTRIENT_IDS, NUTRIENTS } from '../contracts/nutrients';
import type { NutrientAmounts, NutrientId } from '../contracts/nutrients';
import type { NutritionSettings } from '../contracts/backup';
import { DEFAULT_NUTRITION_SETTINGS } from '../contracts/backup';
import { basisUnit } from '../contracts/foods';
import type { Basis, Density, FoodProvider, FoodRevision, Portion, PortionSource, Preparation, RecipeBlock, RecipeIngredient, ValueStatus } from '../contracts/foods';
import { isValidDateKey } from '../contracts/log';
import type { EntrySnapshot, FoodLogEntry, MealSlot, Quantity, ResolvedQuantity, SavedMeal, SavedMealItem } from '../contracts/log';

export const LIMITS = {
    maxEntries: 200_000,
    maxSavedMeals: 5_000,
    maxItemsPerMeal: 200,
    maxBackupChars: 25_000_000,
    maxManualFoods: 20_000,
    maxNameLength: 300,
    maxIdLength: 100,
    maxSourceFieldLength: 200,
    maxNutrientValue: 1_000_000_000,
    maxAmount: 1_000_000,
} as const;

export type ValidationCode =
    | 'manual'
    | 'shape'
    | 'id'
    | 'date'
    | 'timestamp'
    | 'meal'
    | 'quantity'
    | 'resolved'
    | 'snapshot'
    | 'nutrient'
    | 'unknown_nutrient'
    | 'basis'
    | 'source'
    | 'settings'
    | 'duplicate_id'
    | 'too_many';

export class NutritionValidationError extends Error {
    readonly code: ValidationCode;
    readonly path: string;

    constructor(code: ValidationCode, path: string, detail: string) {
        super(`${path}: ${detail}`);
        this.name = 'NutritionValidationError';
        this.code = code;
        this.path = path;
    }
}

const MEALS: MealSlot[] = ['breakfast', 'lunch', 'dinner', 'snack'];
const PREPARATIONS: Preparation[] = ['raw', 'cooked', 'unspecified'];
const VALUE_STATUSES: ValueStatus[] = ['analyzed', 'label', 'recipe_estimate', 'manual'];
const PROVIDERS: FoodProvider[] = [
    'usda_foundation', 'usda_sr_legacy', 'usda_fndds', 'usda_branded', 'egypt_nni', 'recipe_estimate', 'manual', 'open_food_facts',
];
const MEASURE_UNITS = ['g', 'ml'];
const ID_PATTERN = /^[A-Za-z0-9._:-]+$/;

function fail(code: ValidationCode, path: string, detail: string): never {
    throw new NutritionValidationError(code, path, detail);
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return !!value && typeof value === 'object' && !Array.isArray(value);
}

function text(value: unknown, path: string, max: number = LIMITS.maxNameLength): string {
    if (typeof value !== 'string') fail('shape', path, 'expected a string');
    if (!value.trim()) fail('shape', path, 'expected a non-empty string');
    if (value.length > max) fail('shape', path, `longer than ${max} characters`);
    return value;
}

function optionalText(value: unknown, path: string, max: number = LIMITS.maxNameLength): string | null {
    if (value === null || value === undefined) return null;
    if (typeof value !== 'string') fail('shape', path, 'expected a string or null');
    if (value.length > max) fail('shape', path, `longer than ${max} characters`);
    return value;
}

function id(value: unknown, path: string): string {
    const raw = text(value, path, LIMITS.maxIdLength);
    if (!ID_PATTERN.test(raw)) fail('id', path, 'contains characters that are not allowed in an id');
    return raw;
}

function dateKey(value: unknown, path: string): string {
    if (typeof value !== 'string' || !isValidDateKey(value)) fail('date', path, `not a calendar day: ${String(value)}`);
    return value;
}

function timestamp(value: unknown, path: string): string {
    if (typeof value !== 'string' || value.length > 40) fail('timestamp', path, 'expected an ISO timestamp');
    if (!Number.isFinite(Date.parse(value))) fail('timestamp', path, `not a date: ${value}`);
    return value;
}

function amount(value: unknown, path: string): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) fail('quantity', path, 'expected a finite number');
    if (value <= 0) fail('quantity', path, `expected an amount above zero, got ${value}`);
    if (value > LIMITS.maxAmount) fail('quantity', path, `above the ${LIMITS.maxAmount} limit`);
    return value;
}

function measureUnit(value: unknown, path: string): 'g' | 'ml' {
    if (typeof value !== 'string' || !MEASURE_UNITS.includes(value)) fail('quantity', path, `expected g or ml, got ${String(value)}`);
    return value as 'g' | 'ml';
}

function mealSlot(value: unknown, path: string): MealSlot {
    if (typeof value !== 'string' || !MEALS.includes(value as MealSlot)) fail('meal', path, `unknown meal slot: ${String(value)}`);
    return value as MealSlot;
}

export function validateQuantity(raw: unknown, path: string): Quantity {
    if (!isRecord(raw)) fail('quantity', path, 'expected an object');
    const unit = raw.unit;
    const value = amount(raw.amount, `${path}.amount`);
    if (unit === 'portion') {
        return { amount: value, unit: 'portion', portionId: id(raw.portionId, `${path}.portionId`) };
    }
    return { amount: value, unit: measureUnit(unit, `${path}.unit`) };
}

function validateResolved(raw: unknown, path: string): ResolvedQuantity {
    if (!isRecord(raw)) fail('resolved', path, 'expected an object');
    return { amount: amount(raw.amount, `${path}.amount`), unit: measureUnit(raw.unit, `${path}.unit`) };
}

/** The amount a label's own numbers are stated for ("30 g = 120 kcal"), checked
 *  against the basis those numbers will be stored on. A label stated in
 *  millilitres on a per-100 g record is refused rather than converted: nothing
 *  here invents a density. */
export function validateLabelAmount(raw: unknown, basis: Basis, path: string): { amount: number; unit: 'g' | 'ml' } {
    if (!isRecord(raw)) fail('shape', path, 'expected an object');
    const value = amount(raw.amount, `${path}.amount`);
    const unit = measureUnit(raw.unit, `${path}.unit`);
    const expected = basisUnit(basis);
    if (unit !== expected) {
        fail('basis', `${path}.unit`, `the label is stated in ${unit} but the record is per 100 ${expected}`);
    }
    return { amount: value, unit };
}

/** The amount the person entered and the amount the arithmetic used have to be
 *  the same dimension. A portion count is the one case where they differ,
 *  because the portion supplies the grams or millilitres. Without this, a file
 *  could say 100 g on a per-100 ml record and still be accepted, because only
 *  `resolved` was checked. */
function assertSameDimension(
    quantity: Quantity,
    resolved: ResolvedQuantity,
    snapshot: { basis: Basis },
    path: string,
): void {
    const expected = basisUnit(snapshot.basis);
    if (resolved.unit !== expected) {
        fail('resolved', `${path}.resolved.unit`, `resolved in ${resolved.unit} but the snapshot is per 100 ${expected}`);
    }
    if (quantity.unit !== 'portion' && quantity.unit !== resolved.unit) {
        fail('quantity', `${path}.quantity.unit`, `says ${quantity.unit} on a record measured in ${resolved.unit}`);
    }
}

export function validateBasis(raw: unknown, path: string): Basis {
    if (!isRecord(raw)) fail('basis', path, 'expected an object');
    if (raw.kind === 'per_100_g') return { kind: 'per_100_g' };
    if (raw.kind === 'per_100_ml') return { kind: 'per_100_ml' };
    fail('basis', path, `unknown basis: ${String(raw.kind)}`);
}

export function validateNutrients(raw: unknown, path: string): NutrientAmounts {
    if (!isRecord(raw)) fail('nutrient', path, 'expected an object');
    const known = new Set<string>(NUTRIENT_IDS);
    for (const key of Object.keys(raw)) {
        if (!known.has(key)) fail('unknown_nutrient', `${path}.${key}`, 'not a known nutrient id');
    }
    const out: NutrientAmounts = {};
    for (const key of Object.keys(raw) as NutrientId[]) {
        const value = raw[key];
        if (value === null || value === undefined) {
            out[key] = null;
            continue;
        }
        if (typeof value !== 'number' || !Number.isFinite(value)) {
            fail('nutrient', `${path}.${key}`, 'expected a finite number or null');
        }
        if (Math.abs(value) > LIMITS.maxNutrientValue) fail('nutrient', `${path}.${key}`, 'above the value limit');
        if (value < 0) fail('nutrient', `${path}.${key}`, 'a nutrient amount cannot be negative');
        out[key] = value;
    }
    /* An id the record simply omits is unknown, the same as null. */
    for (const nutrientId of NUTRIENT_IDS) {
        if (!(nutrientId in out)) out[nutrientId] = null;
    }
    return out;
}

/** `FoodRevision` carries `brand` now, but the entry snapshot does not yet. Until
 *  it does, a logged snapshot keeps its brand through this extension, so an entry
 *  reopens with the brand it was logged with. No contract file is changed. */
export type SnapshotWithBrand = EntrySnapshot & { brand?: string | null };

/** A brand is a string or nothing. An empty string means no brand. */
export function brandOf(value: unknown, path: string): string | null {
    if (value === null || value === undefined) return null;
    if (typeof value !== 'string') fail('shape', path, 'expected a string or null');
    const trimmed = value.trim();
    if (!trimmed) return null;
    if (trimmed.length > LIMITS.maxNameLength) fail('shape', path, `longer than ${LIMITS.maxNameLength} characters`);
    return trimmed;
}

export function validateSnapshot(raw: unknown, path: string): SnapshotWithBrand {
    if (!isRecord(raw)) fail('snapshot', path, 'expected an object');
    const names = raw.name;
    if (!isRecord(names)) fail('snapshot', `${path}.name`, 'expected an object');
    const source = raw.source;
    if (!isRecord(source)) fail('source', `${path}.source`, 'expected an object');
    if (typeof source.provider !== 'string' || !PROVIDERS.includes(source.provider as FoodProvider)) {
        fail('source', `${path}.source.provider`, `unknown provider: ${String(source.provider)}`);
    }
    if (typeof raw.valueStatus !== 'string' || !VALUE_STATUSES.includes(raw.valueStatus as ValueStatus)) {
        fail('snapshot', `${path}.valueStatus`, `unknown value status: ${String(raw.valueStatus)}`);
    }
    if (typeof raw.preparation !== 'string' || !PREPARATIONS.includes(raw.preparation as Preparation)) {
        fail('snapshot', `${path}.preparation`, `unknown preparation: ${String(raw.preparation)}`);
    }
    return {
        name: { en: text(names.en, `${path}.name.en`), ar: optionalText(names.ar, `${path}.name.ar`) },
        preparation: raw.preparation as Preparation,
        basis: validateBasis(raw.basis, `${path}.basis`),
        nutrients: validateNutrients(raw.nutrients, `${path}.nutrients`),
        valueStatus: raw.valueStatus as ValueStatus,
        brand: brandOf(raw.brand, `${path}.brand`),
        source: {
            provider: source.provider as FoodProvider,
            datasetVersion: text(source.datasetVersion, `${path}.source.datasetVersion`, LIMITS.maxSourceFieldLength),
            recordId: text(source.recordId, `${path}.source.recordId`, LIMITS.maxSourceFieldLength),
            license: text(source.license, `${path}.source.license`, LIMITS.maxSourceFieldLength),
        },
    };
}

/** Checks one log entry and returns a clean copy built from known fields only. */
export function validateEntry(raw: unknown, path = 'entry'): FoodLogEntry {
    if (!isRecord(raw)) fail('shape', path, 'expected an object');
    const quantity = validateQuantity(raw.quantity, `${path}.quantity`);
    const resolved = validateResolved(raw.resolved, `${path}.resolved`);
    const snapshot = validateSnapshot(raw.snapshot, `${path}.snapshot`);
    assertSameDimension(quantity, resolved, snapshot, path);
    const revision = raw.foodRevision;
    if (typeof revision !== 'number' || !Number.isInteger(revision) || revision < 1) {
        fail('shape', `${path}.foodRevision`, 'expected an integer revision of at least 1');
    }
    return {
        id: id(raw.id, `${path}.id`),
        date: dateKey(raw.date, `${path}.date`),
        createdAt: timestamp(raw.createdAt, `${path}.createdAt`),
        meal: mealSlot(raw.meal, `${path}.meal`),
        foodId: id(raw.foodId, `${path}.foodId`),
        foodRevision: revision,
        quantity,
        resolved,
        snapshot,
    };
}

export function validateSavedMealItem(raw: unknown, path: string): SavedMealItem {
    if (!isRecord(raw)) fail('shape', path, 'expected an object');
    const quantity = validateQuantity(raw.quantity, `${path}.quantity`);
    const resolved = validateResolved(raw.resolved, `${path}.resolved`);
    const snapshot = validateSnapshot(raw.snapshot, `${path}.snapshot`);
    assertSameDimension(quantity, resolved, snapshot, path);
    const revision = raw.foodRevision;
    if (typeof revision !== 'number' || !Number.isInteger(revision) || revision < 1) {
        fail('shape', `${path}.foodRevision`, 'expected an integer revision of at least 1');
    }
    return {
        foodId: id(raw.foodId, `${path}.foodId`),
        foodRevision: revision,
        quantity,
        resolved,
        snapshot,
    };
}

export function validateSavedMeal(raw: unknown, path = 'savedMeal'): SavedMeal {
    if (!isRecord(raw)) fail('shape', path, 'expected an object');
    if (!Array.isArray(raw.items)) fail('shape', `${path}.items`, 'expected an array');
    if (raw.items.length === 0) fail('shape', `${path}.items`, 'a saved meal needs at least one item');
    if (raw.items.length > LIMITS.maxItemsPerMeal) {
        fail('too_many', `${path}.items`, `more than ${LIMITS.maxItemsPerMeal} items`);
    }
    return {
        id: id(raw.id, `${path}.id`),
        name: text(raw.name, `${path}.name`),
        items: raw.items.map((item, index) => validateSavedMealItem(item, `${path}.items[${index}]`)),
        createdAt: timestamp(raw.createdAt, `${path}.createdAt`),
    };
}

/** A complete `FoodRevision`, rebuilt from known fields only. */
export function validateFoodRevision(raw: unknown, path = 'food'): FoodRevision {
    if (!isRecord(raw)) fail('shape', path, 'expected an object');
    const names = raw.names;
    if (!isRecord(names)) fail('shape', `${path}.names`, 'expected an object');
    const aliasesIn = names.aliases ?? [];
    if (!Array.isArray(aliasesIn)) fail('shape', `${path}.names.aliases`, 'expected a list');
    if (aliasesIn.length > 20) fail('too_many', `${path}.names.aliases`, 'more than 20 aliases');

    const revision = raw.revision;
    if (typeof revision !== 'number' || !Number.isInteger(revision) || revision < 1 || revision > 1_000_000) {
        fail('shape', `${path}.revision`, `expected an integer revision from 1 to 1000000, got ${String(revision)}`);
    }
    const source = raw.source;
    if (!isRecord(source)) fail('source', `${path}.source`, 'expected an object');
    if (typeof source.provider !== 'string' || !PROVIDERS.includes(source.provider as FoodProvider)) {
        fail('source', `${path}.source.provider`, `unknown provider: ${String(source.provider)}`);
    }
    if (typeof raw.valueStatus !== 'string' || !VALUE_STATUSES.includes(raw.valueStatus as ValueStatus)) {
        fail('shape', `${path}.valueStatus`, `unknown value status: ${String(raw.valueStatus)}`);
    }
    if (typeof raw.preparation !== 'string' || !PREPARATIONS.includes(raw.preparation as Preparation)) {
        fail('shape', `${path}.preparation`, `unknown preparation: ${String(raw.preparation)}`);
    }
    const portionsIn = raw.portions ?? [];
    if (!Array.isArray(portionsIn)) fail('shape', `${path}.portions`, 'expected a list');
    if (portionsIn.length > 50) fail('too_many', `${path}.portions`, 'more than 50 portions');

    return {
        foodId: id(raw.foodId, `${path}.foodId`),
        revision,
        names: {
            en: text(names.en, `${path}.names.en`),
            ar: optionalText(names.ar, `${path}.names.ar`),
            aliases: aliasesIn.map((alias, index) => text(alias, `${path}.names.aliases[${index}]`)),
        },
        preparation: raw.preparation as Preparation,
        source: {
            provider: source.provider as FoodProvider,
            datasetVersion: text(source.datasetVersion, `${path}.source.datasetVersion`, LIMITS.maxSourceFieldLength),
            recordId: text(source.recordId, `${path}.source.recordId`, LIMITS.maxSourceFieldLength),
            license: text(source.license, `${path}.source.license`, LIMITS.maxSourceFieldLength),
        },
        valueStatus: raw.valueStatus as ValueStatus,
        brand: brandOf(raw.brand, `${path}.brand`),
        basis: validateBasis(raw.basis, `${path}.basis`),
        nutrients: validateNutrients(raw.nutrients, `${path}.nutrients`),
        ...(raw.density === undefined || raw.density === null ? {} : { density: validateDensity(raw.density, `${path}.density`) }),
        portions: portionsIn.map((portion, index) => validatePortion(portion, `${path}.portions[${index}]`)),
        ...(raw.recipe === undefined || raw.recipe === null ? {} : { recipe: validateRecipeBlock(raw.recipe, `${path}.recipe`) }),
        ...(raw.reviewedAt === undefined || raw.reviewedAt === null ? {} : { reviewedAt: timestamp(raw.reviewedAt, `${path}.reviewedAt`) }),
    };
}

/** The trace a home recipe carries: its ingredients, the weight it cooked down
 *  to, and how many servings that was split into.
 *
 *  Rebuilt from known fields like everything else, and the derived numbers are
 *  recomputed rather than trusted: `gramsPerServing` is `cookedWeightG /
 *  servings`, so a hand-edited file cannot claim a serving size its own weight
 *  and serving count contradict. */
export function validateRecipeBlock(raw: unknown, path = 'recipe'): RecipeBlock {
    if (!isRecord(raw)) fail('shape', path, 'expected an object');
    if (!Array.isArray(raw.ingredients)) fail('shape', `${path}.ingredients`, 'expected a list');
    if (raw.ingredients.length === 0) fail('shape', `${path}.ingredients`, 'a recipe needs at least one ingredient');
    if (raw.ingredients.length > LIMITS.maxItemsPerMeal) {
        fail('too_many', `${path}.ingredients`, `more than ${LIMITS.maxItemsPerMeal} ingredients`);
    }
    const ingredients: RecipeIngredient[] = raw.ingredients.map((item, index) => {
        const at = `${path}.ingredients[${index}]`;
        if (!isRecord(item)) fail('shape', at, 'expected an object');
        if (!isRecord(item.name)) fail('shape', `${at}.name`, 'expected an object');
        const revision = item.foodRevision;
        if (typeof revision !== 'number' || !Number.isInteger(revision) || revision < 1) {
            fail('shape', `${at}.foodRevision`, 'expected an integer revision of at least 1');
        }
        const grams = item.grams;
        if (typeof grams !== 'number' || !Number.isFinite(grams) || grams <= 0 || grams > LIMITS.maxAmount) {
            fail('shape', `${at}.grams`, `expected grams in (0, ${LIMITS.maxAmount}], got ${String(grams)}`);
        }
        return {
            foodId: id(item.foodId, `${at}.foodId`),
            foodRevision: revision,
            name: { en: text(item.name.en, `${at}.name.en`), ar: optionalText(item.name.ar, `${at}.name.ar`) },
            grams,
        };
    });

    const weight = raw.cookedWeightG;
    if (typeof weight !== 'number' || !Number.isFinite(weight) || weight <= 0 || weight > LIMITS.maxAmount) {
        fail('shape', `${path}.cookedWeightG`, `expected a cooked weight in (0, ${LIMITS.maxAmount}], got ${String(weight)}`);
    }
    const servings = raw.servings;
    if (typeof servings !== 'number' || !Number.isInteger(servings) || servings < 1 || servings > 1000) {
        fail('shape', `${path}.servings`, `expected a whole number of servings from 1 to 1000, got ${String(servings)}`);
    }
    if (typeof raw.cookedWeightFromIngredients !== 'boolean') {
        fail('shape', `${path}.cookedWeightFromIngredients`, 'expected a boolean');
    }
    return {
        ingredients,
        cookedWeightG: weight,
        servings,
        gramsPerServing: weight / servings,
        cookedWeightFromIngredients: raw.cookedWeightFromIngredients,
    };
}

/** A typed-in food arriving in a backup file.
 *
 *  Deliberately stricter than `validateFoodRevision`: a file may only put back
 *  what the typed-input path could have produced. It must be a manual record,
 *  from the manual provider, naming itself as its own source record, on the user
 *  dataset, with at least one known value. A file cannot inject an "analyzed"
 *  USDA record, an empty food, or a revision the typed path would never create. */
export function validateImportedTypedFood(raw: unknown, path = 'food'): FoodRevision {
    const food = validateFoodRevision(raw, path);
    if (food.valueStatus !== 'manual') {
        fail('manual', `${path}.valueStatus`, `a typed food must be manual, got ${food.valueStatus}`);
    }
    if (food.source.provider !== 'manual') {
        fail('manual', `${path}.source.provider`, `a typed food must come from the manual provider, got ${food.source.provider}`);
    }
    if (food.source.recordId !== food.foodId) {
        fail('manual', `${path}.source.recordId`, 'a manual food records its own id as the source record');
    }
    if (food.source.datasetVersion !== 'user') {
        fail('manual', `${path}.source.datasetVersion`, `a typed food is on the user dataset, got ${food.source.datasetVersion}`);
    }
    const known = NUTRIENT_IDS.filter((nutrientId) => food.nutrients[nutrientId] !== null && food.nutrients[nutrientId] !== undefined);
    if (known.length === 0) fail('manual', `${path}.nutrients`, 'a typed food needs at least one known value');
    if (food.recipe) fail('manual', `${path}.recipe`, 'a typed food is not a recipe');
    return food;
}

/** A home recipe arriving in a backup file. A recipe is a food the person built
 *  on this device, so it is held to the same "only what the app could have
 *  produced" rule: a recipe_estimate record, from the recipe provider, naming
 *  itself as its source, on the user dataset, carrying its ingredient list. A
 *  file cannot turn a catalog record into a recipe, or ship a recipe whose
 *  ingredients are missing. */
export function validateImportedRecipeFood(raw: unknown, path = 'food'): FoodRevision {
    const food = validateFoodRevision(raw, path);
    if (food.valueStatus !== 'recipe_estimate') {
        fail('manual', `${path}.valueStatus`, `a recipe must be a recipe estimate, got ${food.valueStatus}`);
    }
    if (food.source.provider !== 'recipe_estimate') {
        fail('manual', `${path}.source.provider`, `a recipe must come from the recipe provider, got ${food.source.provider}`);
    }
    if (food.source.recordId !== food.foodId) {
        fail('manual', `${path}.source.recordId`, 'a recipe records its own id as the source record');
    }
    if (food.source.datasetVersion !== 'user') {
        fail('manual', `${path}.source.datasetVersion`, `a recipe is on the user dataset, got ${food.source.datasetVersion}`);
    }
    if (!food.recipe) fail('manual', `${path}.recipe`, 'a recipe carries the ingredients it was built from');
    if (food.basis.kind !== 'per_100_g') fail('manual', `${path}.basis`, 'a recipe is weighed in grams');
    return food;
}

/** Either kind of food the person created on this device. */
export function validateImportedUserFood(raw: unknown, path = 'food'): FoodRevision {
    const status = isRecord(raw) ? raw.valueStatus : undefined;
    return status === 'recipe_estimate' ? validateImportedRecipeFood(raw, path) : validateImportedTypedFood(raw, path);
}

/** Nutrition settings, with a null target meaning "no goal set". */
export function validateNutritionSettings(raw: unknown, path = 'settings.nutrition'): NutritionSettings {
    if (!isRecord(raw)) fail('settings', path, 'expected an object');
    const target = raw.targetKcal;
    let targetKcal: number | null;
    if (target === null || target === undefined) {
        targetKcal = null;
    } else if (typeof target === 'number' && Number.isFinite(target) && target > 0 && target <= 20_000) {
        targetKcal = target;
    } else {
        fail('settings', `${path}.targetKcal`, `expected null or a number in (0, 20000], got ${String(target)}`);
    }
    if (typeof raw.showCard !== 'boolean') fail('settings', `${path}.showCard`, 'expected a boolean');
    return { targetKcal, showCard: raw.showCard };
}

/** Settings for a device that has none stored yet. */
export function settingsOrDefaults(raw: unknown, path = 'settings.nutrition'): NutritionSettings {
    if (raw === undefined || raw === null) return { ...DEFAULT_NUTRITION_SETTINGS };
    return validateNutritionSettings(raw, path);
}

/** Rejects a list that repeats an id: a corrupt file must not half-write. */
export function assertUniqueIds(items: { id: string }[], path: string): void {
    const seen = new Set<string>();
    for (const item of items) {
        if (seen.has(item.id)) fail('duplicate_id', path, `id ${item.id} appears more than once`);
        seen.add(item.id);
    }
}

const PORTION_SOURCES: PortionSource[] = ['usda', 'label', 'recipe', 'user'];

/** A measured portion. `amount: null` is allowed: the source documented no
 *  weight, and resolving it is refused rather than guessed. */
export function validatePortion(raw: unknown, path: string): Portion {
    if (!isRecord(raw)) fail('shape', path, 'expected an object');
    const label = raw.label;
    if (!isRecord(label)) fail('shape', `${path}.label`, 'expected an object');
    let amount: number | null;
    if (raw.amount === null || raw.amount === undefined) {
        amount = null;
    } else {
        if (typeof raw.amount !== 'number' || !Number.isFinite(raw.amount) || raw.amount <= 0) {
            fail('shape', `${path}.amount`, 'expected a positive number or null');
        }
        if (raw.amount > LIMITS.maxAmount) fail('shape', `${path}.amount`, 'above the amount limit');
        amount = raw.amount;
    }
    if (typeof raw.unit !== 'string' || !MEASURE_UNITS.includes(raw.unit)) {
        fail('shape', `${path}.unit`, `expected g or ml, got ${String(raw.unit)}`);
    }
    if (typeof raw.source !== 'string' || !PORTION_SOURCES.includes(raw.source as PortionSource)) {
        fail('shape', `${path}.source`, `unknown portion source: ${String(raw.source)}`);
    }
    return {
        id: id(raw.id, `${path}.id`),
        label: { en: text(label.en, `${path}.label.en`), ar: optionalText(label.ar, `${path}.label.ar`) },
        amount,
        unit: raw.unit as 'g' | 'ml',
        source: raw.source as PortionSource,
    };
}

/** A documented density. Without one, grams and millilitres cannot cross. */
export function validateDensity(raw: unknown, path: string): Density {
    if (!isRecord(raw)) fail('shape', path, 'expected an object');
    const gramsPerMl = raw.gramsPerMl;
    if (typeof gramsPerMl !== 'number' || !Number.isFinite(gramsPerMl) || gramsPerMl <= 0 || gramsPerMl > 100) {
        fail('shape', `${path}.gramsPerMl`, `expected a positive number up to 100, got ${String(gramsPerMl)}`);
    }
    return { gramsPerMl, source: text(raw.source, `${path}.source`, LIMITS.maxSourceFieldLength) };
}

/** A nutrient id is only meaningful with its unit; used by tests and the UI. */
export function unitOf(nutrient: NutrientId): string {
    return NUTRIENTS[nutrient].unit;
}
