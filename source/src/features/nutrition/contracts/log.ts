/* FoodLogEntry, SavedMeal and DayTotals contracts (plan §4).
 *
 * The log is a set of dated records, not a rewritten document. An entry freezes
 * what it used, so a catalog update never changes yesterday's numbers.
 *
 * Rules this file exists to enforce:
 * - `date` is the user's local calendar day, 'YYYY-MM-DD'. Never a UTC slice.
 * - An entry stores a snapshot of the name, basis, amounts and source it was
 *   logged with, plus the revision it came from.
 * - Re-logging a saved meal creates new entry ids.
 * - Totals say how many entries had a missing value for each nutrient, so the UI
 *   can write "7.5 mg, incomplete in 2 of 5 foods". */
import { UnitError } from './nutrients';
import type { NutrientAmounts, NutrientId } from './nutrients';
import { basisUnit, convertMeasure } from './foods';
import type { Basis, FoodRevision, FoodSource, MeasureUnit, Preparation, ValueStatus } from './foods';

export type MealSlot = 'breakfast' | 'lunch' | 'dinner' | 'snack';

export type QuantityUnit = MeasureUnit | 'portion';

/* What the user entered: an amount in grams, an amount in millilitres, or a
   number of documented portions. The unit is kept as entered. */
export type Quantity =
    | { amount: number; unit: MeasureUnit }
    | { amount: number; unit: 'portion'; portionId: string };

/* What the arithmetic uses: the amount expressed in the food's own basis unit,
   so a per-100 ml drink stays in millilitres. Never converted by assumption. */
export type ResolvedQuantity = { amount: number; unit: MeasureUnit };

/** Turns what the user entered into the food's basis unit.
 *  A portion resolves through its documented amount and unit. Crossing g and ml
 *  needs the food's documented density: without one this throws. */
export function resolveQuantity(food: FoodRevision, quantity: Quantity): ResolvedQuantity {
    const target = basisUnit(food.basis);
    if (quantity.unit === 'portion') {
        const portion = food.portions.find((p) => p.id === quantity.portionId);
        if (!portion) throw new UnitError(`unknown portion ${quantity.portionId} for ${food.foodId}`);
        if (portion.amount === null) {
            throw new UnitError(`portion ${portion.id} has no documented amount; enter grams or millilitres instead`);
        }
        const amount = portion.amount * quantity.amount;
        return { amount: convertMeasure(amount, portion.unit, target, food.density), unit: target };
    }
    return { amount: convertMeasure(quantity.amount, quantity.unit, target, food.density), unit: target };
}

/** Frozen copy of what the entry was logged with. */
export type EntrySnapshot = {
    name: { en: string; ar: string | null };
    preparation: Preparation;
    basis: Basis;
    /** Amounts as logged, on `basis` (not scaled). */
    nutrients: NutrientAmounts;
    valueStatus: ValueStatus;
    source: FoodSource;
};

export type FoodLogEntry = {
    /** UUID. */
    id: string;
    /** Local calendar day, 'YYYY-MM-DD'. */
    date: string;
    /** ISO timestamp of when it was logged. */
    createdAt: string;
    meal: MealSlot;
    foodId: string;
    foodRevision: number;
    quantity: Quantity;
    /** The amount used for arithmetic, in the food's basis unit (g or ml). */
    resolved: ResolvedQuantity;
    snapshot: EntrySnapshot;
};

/* A saved meal must stay repeatable even if the catalog no longer carries the
   revision it was saved from: every item carries the frozen snapshot it was
   saved with, so re-logging never needs a catalog lookup. */
export type SavedMealItem = {
    foodId: string;
    foodRevision: number;
    quantity: Quantity;
    resolved: ResolvedQuantity;
    snapshot: EntrySnapshot;
};

export type SavedMeal = {
    /** UUID. */
    id: string;
    name: string;
    items: SavedMealItem[];
    createdAt: string;
};

/** One nutrient across the day. */
export type NutrientTotal = {
    /** Sum of the known values only. */
    total: number;
    /** Entries that had no value for this nutrient. */
    missingEntries: number;
    /** Entries that contributed a value (zero included). */
    knownEntries: number;
};

export type MacroEnergyShare = { protein: number; carb: number; fat: number };

export type DayTotals = {
    date: string;
    entries: number;
    nutrients: Partial<Record<NutrientId, NutrientTotal>>;
    /** Share of the 4/4/9 energy of the macros, or null when a macro is missing. */
    macroEnergyShare: MacroEnergyShare | null;
    energy: {
        /** Sum of the source kcal values, when the sources have them. */
        kcal: number | null;
        /** True when kcal was estimated from the macros instead of taken from the source. */
        estimatedFromMacros: boolean;
    };
};

/* Local calendar day. `getFullYear/getMonth/getDate` are the local calendar, so
   an entry at 23:40 stays on today's date and a traveller keeps the date they
   chose. Never use toISOString().slice(0, 10) for a log date. */
export function localDateKey(at: Date): string {
    const y = at.getFullYear();
    const m = String(at.getMonth() + 1).padStart(2, '0');
    const d = String(at.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
}

const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;

/** True for a well-formed, real calendar date key. */
export function isValidDateKey(key: string): boolean {
    if (!DATE_KEY.test(key)) return false;
    const [y, m, d] = key.split('-').map(Number);
    const probe = new Date(y, m - 1, d);
    return probe.getFullYear() === y && probe.getMonth() === m - 1 && probe.getDate() === d;
}
