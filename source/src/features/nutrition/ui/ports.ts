/* The seam between the nutrition UI (path C) and the rest of the feature.
 *
 * The UI never reads the catalog or the store directly (plan §5). Everything it
 * renders arrives through these interfaces, and every number in them was already
 * computed by path B: the UI does no nutrition arithmetic, no searching and no
 * amount parsing.
 *
 * The shapes below deliberately mirror path B's own types so the adapter is a
 * pass-through:
 * - `PortionPreview` is `PortionResult` from `domain/calculate.ts`.
 * - `DayTotalsView` is `DaySummary` from `domain/summarize.ts`.
 * - `parseAmount` is `parseAmountInput` from `domain/quantity.ts`.
 *
 * Who implements what once the branches merge:
 * - `search` wraps path A's reader, `search(query, limit)` and `get(foodId, revision?)`.
 * - `log`, `saved`, `settings` and `manual` wrap path B's `NutritionStore`;
 *   `portion` wraps `calculatePortion`; `parseAmount` wraps `parseAmountInput`.
 * - `manual.saveAndLog` is path B's one-transaction save-and-add, keyed by the
 *   attempt id the form keeps across a retry; `manual.preview` runs path B's own
 *   builder so the form shows the number that will be logged.
 *
 * Until then `dev/ports-fixture.ts` is a stand-in used only by the screenshot
 * harness; it is never imported by the app. */
import type {
    Basis, DayTotals, EntrySnapshot, FoodLogEntry, FoodRevision, MealSlot, MeasureUnit, NutrientAmounts,
    NutrientId, NutritionSettings, Portion, Preparation, Quantity, ResolvedQuantity, SavedMeal,
    SavedMealItem, ValueStatus,
} from '../contracts';

/** A search result row. `FoodSummary` carries no brand, so a brand can only be
 *  shown when the adapter that builds the row has one (see ui/README.md). */
export type FoodRow = {
    foodId: string;
    revision: number;
    name: { en: string; ar: string | null };
    preparation: Preparation;
    valueStatus: ValueStatus;
    brand: string | null;
    /** The unit the food's numbers are quoted in. */
    unit: MeasureUnit;
    /** Energy per 100 g/ml when the index carries it; the row hides the line when null. */
    kcalPer100: number | null;
    /** The amount this food was last logged at, when the row came from «الأخيرة».
     *  The quantity step starts there and the person reviews it before adding. */
    lastQuantity?: Quantity | null;
};

/** One portion of a food, scaled. Path B's `PortionResult`, unchanged. */
export type PortionPreview = {
    /** What was entered, in the unit it was entered in. */
    quantity: Quantity;
    /** The amount the arithmetic used, in the food's own basis unit. */
    resolved: ResolvedQuantity;
    basis: Basis;
    nutrients: NutrientAmounts;
    /** Source kcal after the portion adjustment, or the 4/4/9 estimate, or null. */
    energy: { kcal: number | null; estimatedFromMacros: boolean };
    /** Share of the 4/4/9 energy, already rounded; null when hidden. */
    macroEnergyShare: { protein: number; carb: number; fat: number } | null;
};

export type LoggedEntry = { entry: FoodLogEntry; amounts: PortionPreview };

export type MealView = {
    meal: MealSlot;
    entries: LoggedEntry[];
    /** Energy of the known entries in this meal, or null when none is known. */
    kcal: number | null;
};

/** How the day's energy number is made up (path B's `EnergyBreakdown`). */
export type EnergyBreakdown = { fromSource: number; fromMacros: number; unknown: number };

/** Path B's `DaySummary`: `DayTotals` plus the energy breakdown. */
export type DayTotalsView = DayTotals & { energyBreakdown: EnergyBreakdown };

/** A running total over several portions: the meal as it stands plus what is
 *  staged in the add sheet. Path B's `summarizePortions`, unchanged. */
export type PortionTotals = {
    count: number;
    kcal: number | null;
    protein: number | null;
    carb: number | null;
    fat: number | null;
    /** Items with no energy value, so the sheet can say the total is incomplete. */
    unknownEnergy: number;
};

/** One ingredient of a recipe being built, in grams. */
export type RecipeItemInput = { food: FoodRevision; grams: number };

/** What the recipe sheet collects. `cookedWeightG` null means "use the sum of the
 *  ingredients", which the record then says out loud. */
export type RecipeInput = {
    name: string;
    items: RecipeItemInput[];
    cookedWeightG: number | null;
    servings: number | null;
};

/** A recipe before it is saved, and after: the food it becomes, what one serving
 *  of it is worth, and what the whole dish is worth. Every number is path B's. */
export type RecipePreview = {
    food: FoodRevision;
    cookedWeightG: number;
    gramsPerServing: number;
    servings: number;
    /** True when the weight is the ingredients' own sum, not a weighing. */
    cookedWeightFromIngredients: boolean;
    /** One serving, as a portion preview. */
    perServing: PortionPreview;
    /** The whole dish. */
    total: PortionTotals;
};

/** Everything one day needs, computed once by path B. */
export type DayView = {
    date: string;
    meals: MealView[];
    totals: DayTotalsView;
};

export type SavedMealView = { meal: SavedMeal; itemCount: number; kcal: number | null };

export type SavedMealReview = {
    items: { item: SavedMealItem; amounts: PortionPreview }[];
    kcal: number | null;
};

/** A food typed in by the user: a label, or calories alone. */
export type ManualFoodInput = {
    /** 'label' keeps whatever the label states; 'energy_only' records energy and says the rest is missing. */
    kind: 'label' | 'energy_only';
    name: string;
    /** The brand printed on the label, or null. Optional on the form, never invented. */
    brand: string | null;
    basis: Basis;
    /** The portion the label states its numbers for, in the basis unit: `40` for
     *  "40 g = 200 kcal". Null means the numbers are a per-100 column. */
    labelAmount: number | null;
    /** The values as typed, keyed by NutrientId: for `labelAmount` when it is set,
     *  otherwise per 100. Missing fields are left out. */
    nutrients: NutrientAmounts;
};

/** What one save-and-add attempt is, and what it did. */
export type ManualSaveTarget = {
    date: string;
    meal: MealSlot;
    /** How much was eaten, in the unit it was typed in. */
    quantity: Quantity;
    /** Stable for one attempt, so a double tap or a retry logs once. */
    opId: string;
};

export type ManualSaveResult = {
    food: FoodRevision;
    created: boolean;
    logged: 'added' | 'already';
};

export type NutritionPorts = {
    /** Injected clock: the UI never reads `Date.now()` for "today". */
    now(): Date;

    /** Path B's `parseAmountInput`, minus the throw: null means the text is not
     *  a usable amount (empty, zero, negative, not a number). */
    parseAmount(raw: string): number | null;

    /** Path B's `parseNutrientInput`: the same reading, but a zero the label states
     *  is a value ("fat 0 g"), and only an empty or unusable field is null. */
    parseValue(raw: string): number | null;

    settings: {
        get(): Promise<NutritionSettings>;
        setTarget(kcal: number | null): Promise<void>;
        setShowCard(show: boolean): Promise<void>;
    };

    search: {
        /** Path A's reader. The query is passed exactly as typed; normalization is A's job. */
        search(query: string, limit: number): Promise<FoodRow[]>;
        get(foodId: string, revision?: number): Promise<FoodRevision | null>;
        /** Foods this user logged most recently. */
        recent(limit: number): Promise<FoodRow[]>;
        /** The foods this user made themselves: typed from a label, calories only,
         *  or a home recipe. This is what «أصنافي» lists. */
        mine(limit: number): Promise<FoodRow[]>;
    };

    log: {
        day(date: string): Promise<DayView>;
        /** The adapter builds the entry: new id, `resolveQuantity`, frozen snapshot. */
        add(input: { food: FoodRevision; quantity: Quantity; date: string; meal: MealSlot }): Promise<void>;
        update(id: string, change: { quantity?: Quantity; meal?: MealSlot; date?: string }): Promise<void>;
        remove(id: string): Promise<void>;
        /** Undo a delete: the same entry id comes back, not a copy. */
        restore(entry: FoodLogEntry): Promise<void>;
        /** Repeat entries on another day and/or meal in one transaction, each at
         *  the quantity the person confirmed in the repeat sheet. The adapter
         *  re-resolves every amount against the food's own revision, so an edited
         *  quantity is scaled by path B's arithmetic and not by the screen. */
        repeatAs(items: { entry: FoodLogEntry; quantity: Quantity }[], target: { date: string; meal: MealSlot }): Promise<void>;
        /** Write several new entries in one transaction: the add sheet's tray, so a
         *  meal of any length lands whole or not at all. */
        addMany(inputs: { food: FoodRevision; quantity: Quantity; date: string; meal: MealSlot }[]): Promise<void>;
    };

    saved: {
        list(): Promise<SavedMealView[]>;
        /** Save the entries of one meal under a name, with their frozen snapshots. */
        save(input: { name: string; entries: FoodLogEntry[] }): Promise<void>;
        review(mealId: string): Promise<SavedMealReview>;
        /** Re-log a saved meal; `quantities` is indexed like `review().items`, null keeps the saved amount.
         *  The adapter rebuilds the meal with the new quantities and calls `replayMeal`. */
        /** `omit` drops items by their index in `review().items`, so a saved meal can
         *  be logged without the item the person took out. */
        log(input: { mealId: string; date: string; meal: MealSlot; quantities: (Quantity | null)[]; omit?: number[] }): Promise<void>;
        remove(mealId: string): Promise<void>;
    };

    portion: {
        /** Path B's `calculatePortion(food, quantity)`. */
        calculate(food: FoodRevision, quantity: Quantity): Promise<PortionPreview>;
        /** Scale a frozen snapshot to another amount in its own basis unit, for
         *  editing an entry whose catalog revision is no longer available. */
        scaleFromSnapshot(snapshot: EntrySnapshot, resolved: ResolvedQuantity): Promise<PortionPreview>;
        /** The running total of several portions, for the meal being built. */
        total(items: PortionPreview[]): PortionTotals;
    };

    /** A home recipe: ingredients and a yield in, a food with per-portion values
     *  out. `preview` writes nothing; `create` stores it. */
    recipe: {
        preview(input: RecipeInput): Promise<RecipePreview>;
        create(input: RecipeInput): Promise<RecipePreview>;
    };

    /** Export and erase, for the settings row. Both are the store's job; the UI
     *  only names the file and shows what happened. */
    backup: {
        /** The person's nutrition data as a file they can keep. Return path B's
         *  backup text as it is, and the filename it should be saved under. */
        export(): Promise<{ filename: string; json: string }>;
        /** Remove the nutrition data and nothing else. Resolve only after the
         *  store has confirmed it; a rejection is shown as a failure. */
        wipe(): Promise<void>;
    };
    manual: {
        /** The label's numbers scaled to what was eaten, computed by path B's own
         *  builder and portion arithmetic before anything is stored. */
        preview(input: ManualFoodInput, quantity: Quantity): Promise<PortionPreview>;
        /** "احفظ الصنف بس": store the typed food, log nothing. */
        saveOnly(input: ManualFoodInput): Promise<{ food: FoodRevision; created: boolean }>;
        /** "احفظ وأضف للوجبة": the food and the entry in one storage operation. */
        saveAndLog(input: ManualFoodInput, target: ManualSaveTarget): Promise<ManualSaveResult>;
        /** Whether this input's food is already stored, so a failure can say whether
         *  the food was kept and only the log stopped. */
        isStored(input: ManualFoodInput): Promise<boolean>;
    };
};

/** Portions a quantity editor may offer: only the ones with a documented amount.
 *  A portion without one is refused at resolve time, so it is never offered. */
export function usablePortions(portions: Portion[]): Portion[] {
    return portions.filter((p) => p.amount !== null && p.amount > 0);
}

/** Nutrients this portion has no value for, so the UI can name them. A filter
 *  over path B's output, not a calculation. */
export function missingIn(amounts: NutrientAmounts, ids: NutrientId[]): NutrientId[] {
    return ids.filter((id) => amounts[id] === null || amounts[id] === undefined);
}

/** A day total is a number only when something in the day knew it. Path B
 *  reports `total: 0` with `knownEntries: 0` for a nutrient nobody recorded, and
 *  showing that as 0 g claims more than the day knows; the entry rows show it as
 *  unknown, so the day has to as well. */
export function knownTotal(totals: DayTotals, id: NutrientId): number | null {
    const cell = totals.nutrients[id];
    return cell && cell.knownEntries > 0 ? cell.total : null;
}
