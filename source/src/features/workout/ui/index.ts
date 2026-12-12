/* The gym-mode session screen's public surface.
 *
 * The main engineer wires two things from here:
 *   1. <GymSession> as the body of the in-progress workout screen, fed by
 *      buildView() and the db.startSet/finishSet/confirmSet/saveSetFast methods,
 *   2. <GymDefaultsCard> inside Settings, under the existing rest card.
 * See README.md for the exact wiring and the one line style.css needs. */
export { GymSession } from './GymSession';
export { GymDefaultsCard } from './GymDefaultsCard';
export { PickSheet } from './PickSheet';
export { SummarySheet } from './SummarySheet';
export { InfoSheet } from './InfoSheet';
export { buildView, lastWorkSetInSession, allowsBodyweight } from './adapter';
export type { BuildInput } from './adapter';
export { draftFor } from './adapter';
export { buildRows, nextExerciseName } from './rows';
export { commonReps, commonWeights, setText, trimNum, validReps, validWeight, weightStep } from './gym';
export { gt, gtFill, GYM_KEYS } from './i18n';
export type {
    GymActions, GymClock, GymDraft, GymDraftPatch, GymLast, GymPlanRow, GymSet, GymSummary, GymView,
} from './types';
