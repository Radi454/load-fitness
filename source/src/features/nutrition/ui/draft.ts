/* The meal being built in the add sheet (plan §3).
 *
 * Items are staged here before anything is written, so the person can add as many
 * as they like, change one, or take one out, and only «خلصت» saves the meal. That
 * is why the list is a plain array with no ceiling: the plan asks for more than
 * three items per meal with no fixed limit in the interface, and the storage
 * layer's own bound (200) is a corruption guard, not a rule the person meets.
 *
 * No nutrition arithmetic lives here. Each item carries the preview path B
 * computed for it, and the running total comes from `ports.portion.total`. */
import type { FoodRevision, Quantity } from '../contracts';
import { basisUnit } from '../contracts';
import type { PortionPreview } from './ports';

export type DraftItem = {
    /** Stable within the sheet: the food can appear twice at different amounts. */
    key: string;
    food: FoodRevision;
    quantity: Quantity;
    /** Path B's numbers for this amount. */
    amounts: PortionPreview;
};

export type DraftCandidate = { food: FoodRevision; quantity: Quantity; amounts: PortionPreview };

/** A key no other item holds, so two portions of one food stay two rows. */
export function draftKey(items: DraftItem[], foodId: string): string {
    let n = items.filter((item) => item.food.foodId === foodId).length + 1;
    let key = `${foodId}#${n}`;
    while (items.some((item) => item.key === key)) {
        n += 1;
        key = `${foodId}#${n}`;
    }
    return key;
}

/** Appends one item. There is no cap and no de-duplication: two portions of the
 *  same food are two rows, which is what a meal with two slices of bread is. */
export function addDraft(items: DraftItem[], next: DraftCandidate): DraftItem[] {
    return [...items, { ...next, key: draftKey(items, next.food.foodId) }];
}

/** Replaces one staged item in place, keeping its position and its key. */
export function replaceDraft(
    items: DraftItem[],
    key: string,
    change: { quantity?: Quantity; amounts?: PortionPreview },
): DraftItem[] {
    return items.map((item) => (item.key === key
        ? { ...item, quantity: change.quantity ?? item.quantity, amounts: change.amounts ?? item.amounts }
        : item));
}

export function removeDraft(items: DraftItem[], key: string): DraftItem[] {
    return items.filter((item) => item.key !== key);
}

/** The grams the staged items add up to, in each food's own basis unit. Used as
 *  the recipe sheet's starting cooked weight, which the person can correct. */
export function draftGrams(items: DraftItem[]): number {
    let total = 0;
    for (const item of items) {
        if (item.amounts.resolved.unit !== 'g') return Number.NaN;
        total += item.amounts.resolved.amount;
    }
    return total;
}

/** The staged items as recipe ingredients, in grams. A millilitre item is not a
 *  recipe ingredient until its own record documents a density, and this returns
 *  null rather than inventing one. */
export function draftIngredients(items: DraftItem[]): { food: FoodRevision; grams: number }[] | null {
    const out: { food: FoodRevision; grams: number }[] = [];
    for (const item of items) {
        if (basisUnit(item.food.basis) !== 'g' || item.amounts.resolved.unit !== 'g') return null;
        out.push({ food: item.food, grams: item.amounts.resolved.amount });
    }
    return out;
}

/** The name a staged row shows in the current language. */
export function draftName(lang: 'ar' | 'en', food: FoodRevision): string {
    if (lang === 'ar') return food.names.ar || food.names.en;
    return food.names.en || food.names.ar || '';
}
