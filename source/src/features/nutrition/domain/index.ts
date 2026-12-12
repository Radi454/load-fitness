/* Path B's domain layer (plan §5): the arithmetic, with no React and no storage.
 *
 * Everything here works on the frozen contracts in ../contracts. The storage
 * layer and the UI both call these functions; neither re-implements them. */
export {
    FoodRevisionError,
    calculatePortion,
    macroEnergyKcal,
    macroEnergyShareOf,
    roundShare,
} from './calculate';
export type { MacroEnergy, PortionEnergy, PortionResult } from './calculate';

export { DaySummaryError, summarizeDay, summarizePortions } from './summarize';
export type { DaySummary, EnergyBreakdown, PortionLike, PortionTotals, SummarizeOptions } from './summarize';

export {
    MAX_AMOUNT,
    QuantityInputError,
    assertAmount,
    assertValidQuantity,
    makeQuantity,
    normalizeDigits,
    parseAmountInput,
    parseNutrientInput,
} from './quantity';
export type { QuantityInputErrorCode } from './quantity';
