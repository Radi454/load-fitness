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

export type Portion = {
    id: string;
    label: { en: string; ar: string | null };
    /** Documented weight in grams, or null when the source gives none. */
    grams: number | null;
    source: PortionSource;
};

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
    basis: Basis;
    /** Amounts on `basis`. `null` = unknown for this food. */
    nutrients: NutrientAmounts;
    portions: Portion[];
    /** Set when a human reviewed the record; required for hand-added local dishes. */
    reviewedAt?: string;
};

/** What the search index carries. Details are loaded per food on demand. */
export type FoodSummary = {
    foodId: string;
    revision: number;
    name: { en: string; ar: string | null };
    preparation: Preparation;
    valueStatus: ValueStatus;
    /** Canonical search text: names, aliases, digits normalised, no diacritics. */
    searchText: string;
};

export function isPerHundred(basis: Basis): boolean {
    return basis.kind === 'per_100_g' || basis.kind === 'per_100_ml';
}
