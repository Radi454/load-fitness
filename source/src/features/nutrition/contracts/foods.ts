/* FoodRevision contract (plan §4 and §3).
 *
 * A food is a stable id plus a revision. Every number is stored on a known basis
 * (per 100 g or per 100 ml) with its own provenance and a value status, so the UI
 * can say where a number came from and whether the record is complete.
 *
 * Rules this file exists to enforce:
 * - Values are per a named basis. Nothing is stored per serving without saying so.
 * - A missing nutrient is `null`; zero is a value.
 * - A portion carries grams, and its source. A portion with no documented grams
 *   stays `null` and the entry is made in grams instead of guessing a cup weight.
 * - The catalog is versioned: a revision never changes in place. */
import { UnitError } from './nutrients';
import type { NutrientAmounts } from './nutrients';

/** How the numbers were obtained. Shown in the food card, per the plan. */
export type ValueStatus =
    | 'analyzed'        /* lab analysis, e.g. USDA Foundation / SR Legacy */
    | 'label'           /* from a product label */
    | 'recipe_estimate' /* computed from the recipe's ingredients */
    | 'manual';         /* typed in by the user */

export type Preparation = 'raw' | 'cooked' | 'unspecified';

export type Basis = { kind: 'per_100_g' } | { kind: 'per_100_ml' };

export type FoodProvider =
    | 'usda_foundation'
    | 'usda_sr_legacy'
    | 'usda_fndds'
    | 'usda_branded'
    | 'egypt_nni'
    | 'recipe_estimate'
    | 'manual'
    | 'open_food_facts';

export type FoodSource = {
    provider: FoodProvider;
    /** Dataset release the record came from, e.g. 'Foundation 2024-10'. */
    datasetVersion: string;
    /** Provider's own id: an FDC id, an NNI table row, a user record id. */
    recordId: string;
    /** SPDX id or the license text's name, e.g. 'CC0-1.0'. */
    license: string;
};

export type PortionSource = 'usda' | 'label' | 'recipe' | 'user';

/** A measured unit. A drink is measured in millilitres, a solid in grams. */
export type MeasureUnit = 'g' | 'ml';

export type Portion = {
    id: string;
    label: { en: string; ar: string | null };
    /** Documented amount in `unit`, or null when the source gives none. */
    amount: number | null;
    /** The unit the amount is stated in. A cup of milk is 250 ml, not 250 g. */
    unit: MeasureUnit;
    source: PortionSource;
};

/** Only a documented density allows a gram/millilitre conversion. There is no
 *  default, and a missing one is an error rather than a guess. */
export type Density = { gramsPerMl: number; source: string };

/** The unit a food's amounts are quoted in, from its basis. */
export function basisUnit(basis: Basis): MeasureUnit {
    return basis.kind === 'per_100_ml' ? 'ml' : 'g';
}

/** Converts between grams and millilitres, and only when the density is known. */
export function convertMeasure(value: number, from: MeasureUnit, to: MeasureUnit, density?: Density): number {
    if (!Number.isFinite(value)) throw new UnitError(`not a finite number: ${value}`);
    if (from === to) return value;
    if (!density) throw new UnitError(`no documented density: cannot convert ${from} to ${to}`);
    if (!(density.gramsPerMl > 0)) throw new UnitError(`density must be positive, got ${density.gramsPerMl}`);
    return from === 'ml' ? value * density.gramsPerMl : value / density.gramsPerMl;
}

export type FoodRevision = {
    /** Stable across revisions and providers. Survives a catalog update. */
    foodId: string;
    /** Monotonic per foodId. A logged entry pins the revision it used. */
    revision: number;
    names: {
        en: string;
        ar: string | null;
        /** Egyptian spellings and synonyms, e.g. عيش / خبز. */
        aliases: string[];
    };
    preparation: Preparation;
    source: FoodSource;
    valueStatus: ValueStatus;
    /** Brand for a product, null for a general food. A logged entry keeps the
     *  brand it was logged with in its own snapshot. */
    brand?: string | null;
    basis: Basis;
    /** Amounts on `basis`. `null` = unknown for this food. */
    nutrients: NutrientAmounts;
    /** Present only when the source documents it. Needed to cross g and ml. */
    density?: Density;
    portions: Portion[];
    /** Present only on a home recipe: what it was built from and what it yielded. */
    recipe?: RecipeBlock;
    /** Set when a human reviewed the record; required for hand-added local dishes. */
    reviewedAt?: string;
};

/** One ingredient of a home recipe, in grams: the amount that went into the pot.
 *  A recipe is a dish, so every ingredient is weighed; a count of eggs or spoons
 *  of oil was resolved to grams when the recipe was built, by the food's own
 *  documented portion, and is never re-guessed here. */
export type RecipeIngredient = {
    foodId: string;
    foodRevision: number;
    name: { en: string; ar: string | null };
    grams: number;
};

/** What a home recipe was built from and what it made.
 *
 *  The recipe is stored as a `FoodRevision` with `valueStatus: 'recipe_estimate'`
 *  and `basis: per_100_g`, whose numbers are the ingredients' totals divided by
 *  the cooked weight. This block is the trace of that arithmetic: the ingredient
 *  list, the weight the dish came out at, and how many servings it was split
 *  into. Without it a recipe would be a number nobody can check or change.
 *
 *  `cookedWeightFromIngredients` says the person did not weigh the finished dish
 *  and the weight is the sum of the ingredients. The UI has to say so: cooking
 *  water off makes the real weight lower and every portion denser. */
export type RecipeBlock = {
    ingredients: RecipeIngredient[];
    cookedWeightG: number;
    servings: number;
    /** `cookedWeightG / servings`, stored so a reader does not recompute it. */
    gramsPerServing: number;
    cookedWeightFromIngredients: boolean;
};

/** The documented portion a home recipe offers: one serving of the dish. */
export const RECIPE_SERVING_PORTION = 'serving';

/** What the search index carries. Details are loaded per food on demand. */
export type FoodSummary = {
    foodId: string;
    revision: number;
    name: { en: string; ar: string | null };
    preparation: Preparation;
    valueStatus: ValueStatus;
    /** Brand for a product, null for a general food. Absent is read as null. */
    brand?: string | null;
    /** The approved synonyms, as written. An exact synonym is a name for the food,
     *  so the ranking can score it as one instead of only as text. */
    aliases?: string[];
    /** Canonical search text: names, aliases, digits normalised, no diacritics. */
    searchText: string;
};

export function isPerHundred(basis: Basis): boolean {
    return basis.kind === 'per_100_g' || basis.kind === 'per_100_ml';
}
