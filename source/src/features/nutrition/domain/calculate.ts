/* Portion arithmetic for the nutrition domain (plan §4 and §5, path B).
 *
 * `calculatePortion(food, quantity)` is the only place a food's per-100 values
 * become what a person actually ate. It wraps the contract's `scaleNutrients`
 * instead of re-implementing the division, and it owns the two labelling rules
 * the plan asks for:
 *
 * - Energy is the source's kcal after the portion adjustment. The 4/4/9 sum is
 *   used only when the source has no kcal, the three macros are all known, and
 *   they sit on the same basis (they always do: one FoodRevision has one basis).
 *   When it is used, `energy.estimatedFromMacros` is true and the UI has to say
 *   so.
 * - The macro energy share is a share of the 4/4/9 energy, so it is labelled
 *   "من طاقة الماكروز". It is null when any macro is missing or the 4/4/9 total
 *   is zero: a share of nothing is not a number worth showing.
 *
 * Nothing here is rounded. Rounding is a display decision, and the plan asks
 * for full precision while summing.
 */
import { KCAL_PER_GRAM, isKnown, scaleNutrients } from '../contracts/nutrients';
import type { NutrientAmounts } from '../contracts/nutrients';
import { basisUnit, isPerHundred } from '../contracts/foods';
import type { Basis, FoodRevision } from '../contracts/foods';
import { resolveQuantity } from '../contracts/log';
import type { Quantity, ResolvedQuantity } from '../contracts/log';
import { assertValidQuantity } from './quantity';

/** Energy from protein, carbohydrate and fat at 4/4/9 kcal per gram. */
export type MacroEnergy = { protein: number; carb: number; fat: number };

export type PortionEnergy = {
    /** Source kcal after the portion adjustment, or the 4/4/9 estimate, or null. */
    kcal: number | null;
    /** True only when `kcal` came from 4/4/9 because the source had no kcal. */
    estimatedFromMacros: boolean;
};

export type PortionResult = {
    foodId: string;
    foodRevision: number;
    /** What was entered, in the unit it was entered in. */
    quantity: Quantity;
    /** The amount the arithmetic used, in the food's own basis unit (g or ml). */
    resolved: ResolvedQuantity;
    basis: Basis;
    /** Values scaled to the portion, on the food's basis. null stays null. */
    nutrients: NutrientAmounts;
    energy: PortionEnergy;
    /** 4/4/9 energy of the scaled macros, or null when a macro is unknown. */
    macroKcal: MacroEnergy | null;
    /** Percentage of the 4/4/9 energy per macro, one decimal; null when hidden. */
    macroEnergyShare: MacroEnergy | null;
};

export class FoodRevisionError extends Error {
    readonly code: 'bad_basis' | 'bad_revision' | 'no_nutrients';

    constructor(code: FoodRevisionError['code'], message: string) {
        super(message);
        this.name = 'FoodRevisionError';
        this.code = code;
    }
}

/** Rounds only at the edge, for values that are shown as a percentage. */
export function roundShare(value: number): number {
    return Math.round(value * 10) / 10;
}

/** 4/4/9 energy of a set of amounts, or null when any macro is unknown. */
export function macroEnergyKcal(nutrients: NutrientAmounts): MacroEnergy | null {
    const protein = nutrients.protein_g;
    const carb = nutrients.carb_g;
    const fat = nutrients.fat_g;
    if (!isKnown(protein) || !isKnown(carb) || !isKnown(fat)) return null;
    return {
        protein: protein * KCAL_PER_GRAM.protein_g,
        carb: carb * KCAL_PER_GRAM.carb_g,
        fat: fat * KCAL_PER_GRAM.fat_g,
    };
}

/** The macro share of the 4/4/9 energy, as percentages rounded to one decimal.
 *  Null when a macro is unknown or the 4/4/9 total is zero. */
export function macroEnergyShareOf(macro: MacroEnergy | null): MacroEnergy | null {
    if (!macro) return null;
    const total = macro.protein + macro.carb + macro.fat;
    if (!Number.isFinite(total) || total <= 0) return null;
    return {
        protein: roundShare((macro.protein / total) * 100),
        carb: roundShare((macro.carb / total) * 100),
        fat: roundShare((macro.fat / total) * 100),
    };
}

function assertFood(food: FoodRevision): void {
    if (!food || typeof food !== 'object') throw new FoodRevisionError('bad_basis', 'no food revision');
    if (!isPerHundred(food.basis)) throw new FoodRevisionError('bad_basis', `unsupported basis for ${food.foodId}`);
    if (!Number.isInteger(food.revision) || food.revision < 1) {
        throw new FoodRevisionError('bad_revision', `${food.foodId} has no usable revision`);
    }
    if (!food.nutrients || typeof food.nutrients !== 'object') {
        throw new FoodRevisionError('no_nutrients', `${food.foodId} carries no nutrients`);
    }
}

/** Scales one food revision to a portion and labels its energy.
 *
 *  Throws `UnitError` when the quantity cannot be expressed in the food's basis
 *  unit: a gram amount for a per-100 ml drink with no documented density, or a
 *  portion whose amount the source never documented. It never invents a density
 *  or a portion weight. */
export function calculatePortion(food: FoodRevision, quantity: Quantity): PortionResult {
    assertFood(food);
    assertValidQuantity(quantity);

    const resolved = resolveQuantity(food, quantity);
    if (resolved.unit !== basisUnit(food.basis)) {
        /* resolveQuantity already guarantees this; the check keeps a future
           change from silently scaling the wrong dimension. */
        throw new FoodRevisionError('bad_basis', `${food.foodId}: resolved ${resolved.unit} against ${food.basis.kind}`);
    }

    const nutrients = scaleNutrients(food.nutrients, 100, resolved.amount);
    const macroKcal = macroEnergyKcal(nutrients);

    const sourceKcal = nutrients.energy_kcal;
    let energy: PortionEnergy;
    if (isKnown(sourceKcal)) {
        energy = { kcal: sourceKcal, estimatedFromMacros: false };
    } else if (macroKcal) {
        energy = { kcal: macroKcal.protein + macroKcal.carb + macroKcal.fat, estimatedFromMacros: true };
    } else {
        energy = { kcal: null, estimatedFromMacros: false };
    }

    return {
        foodId: food.foodId,
        foodRevision: food.revision,
        quantity,
        resolved,
        basis: food.basis,
        nutrients,
        energy,
        macroKcal,
        macroEnergyShare: macroEnergyShareOf(macroKcal),
    };
}
