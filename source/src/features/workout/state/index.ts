/* The session lane's public surface: the running session as a hook, the pure
 * rules behind it, and the operations on the plan.
 *
 * The screen imports `useSession` and draws `state`; it never derives a number
 * and never writes a set. See README.md for the mapping from each stage to the
 * one action, and for what the hook guarantees across a reload. */
export { useSession } from './useSession';
export { useFocusSession } from './useFocusSession';
export type { FocusSession } from './useFocusSession';
/* The interval lane (work, rest, rounds): the pure rules, and the hook the screen
   draws. Its commands are `IntervalCommand`, and leaving is the host's `onExit`. */
export { toScreenView, useIntervalSession } from './useIntervalSession';
export type { IntervalSessionApi } from './useIntervalSession';
/* The screen's own contract lives with the screen; re-exported here so a host has
   one import for the hook and the types it passes. */
export type { IntervalCommand, IntervalRound, IntervalSummary as ScreenIntervalSummary, IntervalView as IntervalScreenView } from '../interval/types';
export {
    INTERVAL_PRESETS, editIntervalPlan, intervalTitleName, finishInterval, intervalLogOf, intervalView, isInterval,
    newIntervalSession, pauseInterval, planOf, resumeInterval, roundOf, settleInterval, skipInterval, startInterval,
} from './interval';
export type { IntervalPhase, IntervalRoundView, IntervalSummary, IntervalView, IntervalViewOptions } from './interval';
export { buildFocusView, draftOf, rowIdOf, rowIndex, shorteningView, swapChoices, targetOf } from './focus';
export type { FocusContext } from './focus';
export type {
    FocusCommand, FocusPlanRow, FocusPrefs, FocusSet, FocusShortening, FocusSummary, FocusTarget, FocusTechnique, FocusView,
} from './focus-contract';
export type { UseSessionOptions } from './useSession';
export { buildSessionState, lastWorkSetInSession } from './build';
export type { BuildInput } from './build';
export { clockOf, fieldsOf, primaryOf, seedFor, setModeOf } from './stage';
export { draftFromLast, lastCompletedSet } from './last-time';
export { entryStatus, rowOf, rowsOf, summaryViewOf } from './summary';
export {
    applyShorten, entryHasDone, firstOpenSet, moveUp, nextOpenEntry, proposeShorten, remainingMs, reorder, skip, swap,
} from './plan-ops';
export type { OpResult, ShortenDrop, ShortenProposal } from './plan-ops';
export type {
    Clock, DraftPatch, DraftView, EntryStatus, Field, LastTime, PrimaryId, RowView, SessionActions,
    SessionState, SetMode, SetView, SetWriteResult, Stage, SummaryView,
} from './types';
