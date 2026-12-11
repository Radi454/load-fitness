/* Foods the person types in themselves: a label, or calories only (plan §2.3,
 * §3 and §5, path B).
 *
 * §2.3 asks for "أضف من الملصق" and "سعرات فقط", and §3 says a user's own
 * entries stay private in this version. This is the use case that turns a form
 * into a stored `FoodRevision` with `valueStatus: 'manual'`, so the rest of the
 * app can search it, portion it and log it like any catalog food.
 *
 * Rules this file exists to enforce:
 * - A label states its numbers for a portion ("30 g = 120 kcal"), not per 100 g.
 *   `labelAmount` says which portion the person read, and every value it carries
 *   is converted to the 100 basis here, once, before anything is stored. Without
 *   it the numbers are read as a nutrition table's own per-100 column.
 * - Missing values are `null`, never zero. A label that only states calories
 *   produces one known nutrient and 25 unknowns, so the UI can say the rest is
 *   missing instead of showing a day of zeros.
 * - The same validation and the same rebuild-from-known-fields rule as every
 *   other record: unknown nutrient ids, negative or non-finite values, bad
 *   portions and bad densities are refused before anything is written.
 * - A double tap does not create two revisions. The food id is derived from the
 *   label, the basis and the brand, and the content is compared inside the write
 *   transaction: an identical second call returns the revision that already
 *   exists, and only a changed label becomes the next revision.
 * - A manual food carries no `reviewedAt`: a person typed it, and no one
 *   reviewed it against a source.
 *
 * "احفظ وأضف للوجبة" (plan §2.4) is `saveManualFoodAndLog`: the food and the log
 * entry are written in ONE transaction, so a failure leaves neither behind, and
 * the entry's id comes from the caller's attempt id, so a second tap or a retry
 * of the same attempt finds the entry already there instead of logging twice. */
import { NUTRIENT_IDS } from '../contracts/nutrients';
import type { NutrientAmounts, NutrientId } from '../contracts/nutrients';
import type { Basis, Density, FoodRevision, MeasureUnit, Portion, Preparation } from '../contracts/foods';
import { isValidDateKey, resolveQuantity } from '../contracts/log';
import type { FoodLogEntry, MealSlot, Quantity } from '../contracts/log';
import { ENTRIES_STORE, FOODS_STORE, FOOD_ID_INDEX, META_STORE, OUTBOX_STORE, REVISIONS_STORE, requestResult, runTransaction } from './db';
import { applyOutboxChange, planEntryChange } from './outbox';
import type { OpStamp } from './outbox';
import {
    LIMITS, NutritionValidationError, validateBasis, validateDensity, validateEntry, validateLabelAmount,
    validateNutrients, validatePortion,
} from './validate';
import type { SnapshotWithBrand } from './validate';

/** How the person entered the food. */
export type ManualFoodInput = {
    /** What the label says. At least one of the two names. */
    names: { en?: string; ar?: string | null; aliases?: string[] };
    /** The brand printed on the label, when there is one. */
    brand?: string | null;
    preparation?: Preparation;
    /** The basis the numbers are typed on. Defaults to per 100 g. */
    basis?: Basis;
    /** The portion the label's numbers are stated for: `{ amount: 30, unit: 'g' }`
     *  for "30 g = 120 kcal". When it is given, `nutrients` and `caloriesOnly`
     *  are read as amounts for that portion and are converted to the 100 basis
     *  before anything is stored. Leave it out when the person copied a
     *  nutrition table's per-100 column. */
    labelAmount?: { amount: number; unit: MeasureUnit };
    /** Values on `basis`, or on `labelAmount` when that is given. Anything omitted
     *  is unknown, never zero. */
    nutrients?: Partial<NutrientAmounts>;
    /** The "سعرات فقط" form: only the calories are known. */
    caloriesOnly?: { energy_kcal: number };
    /** Portions the person measured themselves. */
    portions?: Portion[];
    density?: Density;
    /** Set to keep a stable id across edits; otherwise it is derived. */
    foodId?: string;
};

export type ManualFoodResult = {
    food: FoodRevision;
    /** False when the same content was already stored: a double tap, not an edit. */
    created: boolean;
};

export const MANUAL_DATASET_VERSION = 'user';

function manualError(path: string, detail: string): never {
    throw new NutritionValidationError('manual', path, detail);
}

/** Lowercased, without diacritics or tatweel, with the alef, ya and ta marbuta
 *  forms unified. Used only to derive an id, never for display or search. */
export function normalizeForId(text: string): string {
    return text
        .normalize('NFKC')
        .toLowerCase()
        .replace(/[\u064b-\u0652\u0670\u0640]/g, '')
        .replace(/[\u0623\u0625\u0622]/g, '\u0627')
        .replace(/\u0649/g, '\u064a')
        .replace(/\u0629/g, '\u0647')
        .replace(/\s+/g, ' ')
        .trim();
}

function fnv1a(text: string, seed: number): string {
    let hash = seed >>> 0;
    for (let i = 0; i < text.length; i += 1) {
        hash ^= text.charCodeAt(i);
        hash = Math.imul(hash, 16777619) >>> 0;
    }
    return hash.toString(16).padStart(8, '0');
}

function shortHash(text: string): string {
    return `${fnv1a(text, 2166136261)}${fnv1a(text, 1099511628)}`;
}

/** The stable id for a typed food: the same label, basis and brand always land on
 *  the same food, so a second save is a revision of it and not a second food. */
export function manualFoodId(input: { names: { en?: string; ar?: string | null }; basis: Basis; brand?: string | null }): string {
    const label = normalizeForId(input.names.en || input.names.ar || '');
    const brand = normalizeForId(input.brand ?? '');
    return `manual-${shortHash(`${label}|${input.basis.kind}|${brand}`)}`;
}

/** A canonical description of a revision's content, used to tell a double tap
 *  from a real edit. The revision number is deliberately not part of it. */
export function contentKeyOf(food: FoodRevision): string {
    const nutrients: Record<string, number | null> = {};
    for (const id of NUTRIENT_IDS) nutrients[id] = food.nutrients[id] ?? null;
    return JSON.stringify({
        names: { en: food.names.en, ar: food.names.ar, aliases: [...food.names.aliases] },
        brand: food.brand ?? null,
        preparation: food.preparation,
        basis: food.basis,
        nutrients,
        portions: food.portions.map((portion) => ({
            id: portion.id,
            en: portion.label.en,
            ar: portion.label.ar,
            amount: portion.amount,
            unit: portion.unit,
            source: portion.source,
        })),
        density: food.density ? { gramsPerMl: food.density.gramsPerMl, source: food.density.source } : null,
    });
}

/** The frozen copy an entry or a saved meal carries, brand included. Use this
 *  instead of the contracts' `snapshotOf` for a manual food until the contracts
 *  carry `brand` themselves. */
export function snapshotForRevision(food: FoodRevision): SnapshotWithBrand {
    return {
        name: { en: food.names.en, ar: food.names.ar },
        preparation: food.preparation,
        basis: food.basis,
        nutrients: { ...food.nutrients },
        valueStatus: food.valueStatus,
        brand: food.brand ?? null,
        source: { ...food.source },
    };
}

const PREPARATIONS: Preparation[] = ['raw', 'cooked', 'unspecified'];

function cleanName(value: unknown, path: string): string | null {
    if (value === null || value === undefined) return null;
    if (typeof value !== 'string') manualError(path, 'expected a string');
    const trimmed = value.trim();
    if (!trimmed) return null;
    if (trimmed.length > LIMITS.maxNameLength) manualError(path, `longer than ${LIMITS.maxNameLength} characters`);
    return trimmed;
}

/** Builds the revision a save would store. Pure: no database, no clock. */
export function buildManualRevision(input: ManualFoodInput): FoodRevision {
    if (!input || typeof input !== 'object') manualError('manual', 'expected an input object');

    const en = cleanName(input.names?.en, 'manual.names.en');
    const ar = cleanName(input.names?.ar, 'manual.names.ar');
    if (!en && !ar) manualError('manual.names', 'a typed food needs a name');

    const aliasesIn = input.names?.aliases ?? [];
    if (!Array.isArray(aliasesIn)) manualError('manual.names.aliases', 'expected a list');
    if (aliasesIn.length > 20) manualError('manual.names.aliases', 'more than 20 aliases');
    const aliases = aliasesIn.map((alias, index) => {
        const clean = cleanName(alias, `manual.names.aliases[${index}]`);
        if (!clean) manualError(`manual.names.aliases[${index}]`, 'an empty alias');
        return clean;
    });

    const basis = input.basis ? validateBasis(input.basis, 'manual.basis') : { kind: 'per_100_g' as const };
    const brand = input.brand === null || input.brand === undefined ? null : cleanName(input.brand, 'manual.brand');
    const labelAmount = input.labelAmount ? validateLabelAmount(input.labelAmount, basis, 'manual.labelAmount') : null;

    if (input.caloriesOnly && input.nutrients && Object.keys(input.nutrients).length > 0) {
        manualError('manual', 'a calories-only entry cannot also carry a nutrient set');
    }
    let rawNutrients: Partial<NutrientAmounts> = input.nutrients ?? {};
    if (input.caloriesOnly) {
        const kcal = input.caloriesOnly.energy_kcal;
        if (typeof kcal !== 'number' || !Number.isFinite(kcal) || kcal <= 0) {
            manualError('manual.caloriesOnly.energy_kcal', 'expected a positive number of calories');
        }
        rawNutrients = { energy_kcal: kcal };
    }

    /* Every nutrient the person did not type becomes null: a label that says
       nothing about iron is unknown for iron, not zero iron. */
    let nutrients = validateNutrients(rawNutrients, 'manual.nutrients');

    /* "30 g = 120 kcal" is 400 kcal per 100 g. The label's portion is the basis
       the person actually read, so every number it carries is converted here,
       once, before anything is stored: energy and the rest alike. Storing the
       label's numbers as if they were per 100 g would log a third of the real
       energy on a 30 g portion. */
    if (labelAmount) {
        const factor = 100 / labelAmount.amount;
        const scaled: NutrientAmounts = {};
        for (const id of NUTRIENT_IDS) {
            const value = nutrients[id];
            if (value === null || value === undefined) {
                scaled[id] = null;
                continue;
            }
            const converted = value * factor;
            if (converted > LIMITS.maxNutrientValue) {
                manualError(`manual.nutrients.${id}`, `per 100 ${labelAmount.unit} is above the value limit`);
            }
            scaled[id] = converted;
        }
        nutrients = scaled;
    }

    const known = NUTRIENT_IDS.filter((id) => nutrients[id] !== null && nutrients[id] !== undefined);
    if (known.length === 0) manualError('manual.nutrients', 'a typed food needs at least one known value');

    const portionsIn = input.portions ?? [];
    if (!Array.isArray(portionsIn)) manualError('manual.portions', 'expected a list');
    if (portionsIn.length > 50) manualError('manual.portions', 'more than 50 portions');
    const portions = portionsIn.map((portion, index) => validatePortion(portion, `manual.portions[${index}]`));

    /* The portion the label states is part of what the person read, so it is kept
       as a documented portion: logging "one label portion" then gives back the
       numbers printed on the label, and the per-100 figures are not the only
       trace of where they came from. */
    if (
        labelAmount
        && !portions.some((portion) => portion.id === 'label-portion'
            || (portion.amount === labelAmount.amount && portion.unit === labelAmount.unit))
    ) {
        portions.push({
            id: 'label-portion',
            label: { en: 'the portion on the label', ar: null },
            amount: labelAmount.amount,
            unit: labelAmount.unit,
            source: 'label',
        });
    }

    const preparation = input.preparation ?? 'unspecified';
    if (!PREPARATIONS.includes(preparation)) manualError('manual.preparation', `unknown preparation: ${String(preparation)}`);

    const foodId = input.foodId ?? manualFoodId({ names: { en: en ?? undefined, ar }, basis, brand });
    if (typeof foodId !== 'string' || !/^[A-Za-z0-9._:-]+$/.test(foodId) || foodId.length > LIMITS.maxIdLength) {
        manualError('manual.foodId', 'not a usable food id');
    }

    return {
        foodId,
        /* Assigned by the store inside the write transaction. */
        revision: 0,
        names: { en: en ?? (ar as string), ar: ar ?? null, aliases },
        preparation,
        source: {
            provider: 'manual',
            datasetVersion: MANUAL_DATASET_VERSION,
            recordId: foodId,
            license: 'n/a',
        },
        valueStatus: 'manual',
        basis,
        nutrients,
        ...(input.density ? { density: validateDensity(input.density, 'manual.density') } : {}),
        portions,
        brand,
    };
}

export type StoredFoodRevision = { id: string; foodId: string; revision: number; food: FoodRevision };

/** The record the `foods` store keeps: the revision itself, plus the compound key
 *  the store is keyed by. Shared with the backup path so both write one shape. */
export function foodRecord(food: FoodRevision): StoredFoodRevision {
    return { id: `${food.foodId}@${food.revision}`, foodId: food.foodId, revision: food.revision, food };
}

type StoredRevision = StoredFoodRevision;

function newest(rows: StoredRevision[]): StoredRevision | null {
    return rows.reduce<StoredRevision | null>(
        (best, row) => (!best || row.food.revision > best.food.revision ? row : best),
        null,
    );
}

/** The revision a save would store, inside a transaction the caller already owns.
 *
 *  The read and the write happen in the same transaction as whatever else the
 *  caller is writing, so two taps in a row, or two calls at once, leave one
 *  revision behind, not two. */
async function createManualFoodInTx(tx: IDBTransaction, candidate: FoodRevision): Promise<ManualFoodResult> {
    const store = tx.objectStore(FOODS_STORE);
    const rows = (await requestResult(store.index(FOOD_ID_INDEX).getAll(candidate.foodId))) as StoredRevision[];
    const latest = newest(rows);
    if (latest && contentKeyOf(latest.food) === contentKeyOf(candidate)) {
        return { food: latest.food, created: false };
    }
    const revision = (latest?.food.revision ?? 0) + 1;
    const food: FoodRevision = { ...candidate, revision };
    store.add(foodRecord(food));
    return { food, created: true };
}

/** Creates the typed food, or returns the revision that already matches it. */
export async function createManualFood(db: IDBDatabase, input: ManualFoodInput): Promise<ManualFoodResult> {
    const candidate = buildManualRevision(input);
    return runTransaction(db, [FOODS_STORE], 'readwrite', (tx) => createManualFoodInTx(tx, candidate));
}

/* --------------------------- save and add to a meal ---------------------- */

/** The entry id one attempt writes. The caller keeps its attempt id across a
 *  retry, so the retry lands on the same record instead of a second one. */
export function manualEntryId(opId: string): string {
    const clean = typeof opId === 'string' ? opId.trim() : '';
    if (!clean || !/^[A-Za-z0-9._:-]{1,60}$/.test(clean)) {
        throw new NutritionValidationError('manual', 'manual.opId', 'not a usable attempt id');
    }
    return `add-${clean}`;
}

export type SaveManualAndLogInput = {
    /** The food as the form typed it. */
    food: ManualFoodInput;
    /** How much was eaten, in the unit the person entered it in. */
    quantity: Quantity;
    date: string;
    meal: MealSlot;
    /** Stable for one attempt: a double tap or a retry never logs twice. */
    opId: string;
};

export type SaveManualAndLogResult = {
    food: FoodRevision;
    /** False when the same label was already stored. */
    created: boolean;
    entry: FoodLogEntry;
    /** 'already' means this attempt had logged it before; nothing was written. */
    logged: 'added' | 'already';
};

const MEALS: MealSlot[] = ['breakfast', 'lunch', 'dinner', 'snack'];

/** "احفظ وأضف للوجبة": the typed food and its log entry, in one transaction.
 *
 *  One transaction over both stores is what the plan asks for when the layer
 *  allows it: a refused write leaves neither the food nor the entry behind, so a
 *  retry starts from the state the person saw. The entry id is the attempt's, so
 *  the same attempt never logs the same portion twice. */
export async function saveManualFoodAndLog(
    db: IDBDatabase,
    input: SaveManualAndLogInput,
    options: { now?: Date } = {},
    sync?: OpStamp | null,
): Promise<SaveManualAndLogResult> {
    const candidate = buildManualRevision(input.food);
    const entryId = manualEntryId(input.opId);
    if (!isValidDateKey(input.date)) {
        throw new NutritionValidationError('manual', 'manual.date', 'not a calendar day');
    }
    if (!MEALS.includes(input.meal)) {
        throw new NutritionValidationError('manual', 'manual.meal', 'unknown meal slot');
    }
    const createdAt = (options.now ?? new Date()).toISOString();

    /* With a stamp this is a sync write like any other: the entry and its outbox
       operation are written in one transaction, so a meal typed from the label form
       reaches the account the same way a tap on a catalog food does. */
    const stores = sync
        ? [FOODS_STORE, ENTRIES_STORE, OUTBOX_STORE, REVISIONS_STORE, META_STORE]
        : [FOODS_STORE, ENTRIES_STORE];
    return runTransaction(db, stores, 'readwrite', async (tx) => {
        const { food, created } = await createManualFoodInTx(tx, candidate);
        const entries = tx.objectStore(ENTRIES_STORE);
        const existing = await requestResult(entries.get(entryId));
        if (existing) {
            return { food, created, entry: existing as FoodLogEntry, logged: 'already' as const };
        }
        const entry = validateEntry({
            id: entryId,
            date: input.date,
            createdAt,
            meal: input.meal,
            foodId: food.foodId,
            foodRevision: food.revision,
            quantity: input.quantity,
            resolved: resolveQuantity(food, input.quantity),
            snapshot: snapshotForRevision(food),
        });
        entries.add(entry);
        if (sync) await applyOutboxChange(tx, await planEntryChange(tx, entry, 'insert', sync));
        return { food, created, entry, logged: 'added' as const };
    });
}

/** One revision, or the newest one when no revision is named. */
export async function getManualFood(
    db: IDBDatabase,
    foodId: string,
    revision?: number,
): Promise<FoodRevision | null> {
    return runTransaction(db, [FOODS_STORE], 'readonly', async (tx) => {
        const store = tx.objectStore(FOODS_STORE);
        if (revision !== undefined) {
            const row = (await requestResult(store.get(`${foodId}@${revision}`))) as StoredRevision | undefined;
            return row ? row.food : null;
        }
        const rows = (await requestResult(store.index(FOOD_ID_INDEX).getAll(foodId))) as StoredRevision[];
        return newest(rows)?.food ?? null;
    });
}

/** Every stored revision, oldest first. The backup carries all of them, because a
 *  log entry names the revision it was logged from. */
export async function allManualFoodRevisions(db: IDBDatabase): Promise<FoodRevision[]> {
    return runTransaction(db, [FOODS_STORE], 'readonly', async (tx) => {
        const rows = (await requestResult(tx.objectStore(FOODS_STORE).getAll())) as StoredFoodRevision[];
        return rows
            .map((row) => row.food)
            .sort((a, b) => (a.foodId === b.foodId ? a.revision - b.revision : a.foodId < b.foodId ? -1 : 1));
    });
}

/** Every typed food, newest revision of each, by name. */
export async function listManualFoods(db: IDBDatabase): Promise<FoodRevision[]> {
    return runTransaction(db, [FOODS_STORE], 'readonly', async (tx) => {
        const rows = (await requestResult(tx.objectStore(FOODS_STORE).getAll())) as StoredRevision[];
        const latest = new Map<string, FoodRevision>();
        for (const row of rows) {
            const current = latest.get(row.foodId);
            if (!current || row.food.revision > current.revision) latest.set(row.foodId, row.food);
        }
        return [...latest.values()].sort((a, b) => a.names.en.localeCompare(b.names.en, 'ar'));
    });
}
