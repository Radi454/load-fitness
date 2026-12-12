/* The nutrition UI's public surface.
 *
 * The main engineer wires three things from here:
 *   1. <NutritionCard> under the workout card on Today,
 *   2. <NutritionPage> as the nutrition route,
 *   3. <NutritionSettingsRow> inside Settings.
 * All three take a `NutritionPorts` object (see ports.ts) and the app's `lang`.
 * See README.md for the integration notes and the one line style.css needs. */
export { NutritionCard } from './NutritionCard';
export { NutritionPage } from './NutritionPage';
export { NutritionSettingsRow } from './NutritionSettingsRow';
export type { NutritionPageProps } from './NutritionPage';
export type {
    DayView, FoodRow, LoggedEntry, ManualFoodInput, ManualSaveResult, ManualSaveTarget, MealView, NutritionPorts,
    PortionPreview, PortionTotals, RecipeInput, RecipeItemInput, RecipePreview, SavedMealReview, SavedMealView,
} from './ports';
export { nt, countPhrase, countWord, missingInFoodsText } from './i18n';
export { dateLong, dayLabel, digits, keyOf, latin, mealLabel, quantityLabel } from './format';
