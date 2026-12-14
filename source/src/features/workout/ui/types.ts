/* The gym-mode session screen's contract, written against the state lane's
 * interface (see README.md for the mapping to db.startSet/finishSet/confirmSet/
 * skipRest/extendRest/saveSetFast and db.patchActive({ draft })).
 *
 * Path C owns this folder. The screen is presentational: it takes one `GymView`
 * (what the person sees) and one `GymActions` (what a tap does). It never reads
 * the store, never writes a set, and never decides when a set is saved.
 *
 * Nothing here is stored: every time on screen is derived from a stamp the
 * state lane keeps (elapsed = now - setStartedAt, remaining rest = endsAt - now),
 * so a locked tab lands on the same step with the same numbers. */
import type { Lang, Unit } from '../../../lib/types';

/** The state lane's SetDraft, as the screen reads it.
 *
 *  `weight` is in the unit on screen here; the stored draft keeps kilograms. The
 *  caller converts on the way back in, so a screen that shows 45 lb writes
 *  20.4 kg. */
export type GymDraft = {
    weight: number | null;
    reps: number | null;
    bodyweight: boolean;
    source: 'draft' | 'lastSet' | 'lastSession' | 'settings';
};

export type GymSet = {
    /** 1-based position in this exercise, and how many sets it has. */
    index: number;
    count: number;
    kind: 'warmup' | 'work';
    done: boolean;
};

/** The same exercise's last logged set in an earlier session, in kilograms: the
 *  one-tap choice. */
export type GymLast = { weight: number; reps: number; bodyweight: boolean } | null;

export type GymClock = {
    /** 'up' is the measured set stopwatch, 'down' is the rest countdown. */
    mode: 'up' | 'down';
    /** Seconds run (up) or seconds left (down), already floored at zero. */
    value: number;
    expired: boolean;
};

/** A set that beat every earlier session for its exercise. */
export type GymRecord = { name: string; text: string };

export type GymSummary = {
    sessionMs: number;
    /** Sum of the sets that were actually measured. */
    measuredMs: number;
    /** Rest that ran to its end or was skipped, from the stamps. */
    restMs: number;
    measuredSets: number;
    unmeasuredSets: number;
    workSets: number;
    warmupSets: number;
    volume: number;
    exercises: number;
};

/** One row in the session's own list of exercises. */
export type GymPlanRow = {
    entryIndex: number;
    name: string;
    current: boolean;
    sets: { reps: number; done: boolean; warmup: boolean }[];
};

export type GymView = {
    lang: Lang;
    unit: Unit;
    /** The exercise's own unit: seconds for a hold, reps otherwise. */
    exUnit: 'reps' | 'sec';
    exerciseName: string;
    groupLabel: string;
    /** «مجموعة 2 من 4» */
    set: GymSet;
    /** What the set's two numbers are right now, and where they came from. */
    draft: GymDraft;
    last: GymLast;
    /** The last work set already logged for this exercise today. */
    lastInSession: { weight: number; reps: number; bodyweight: boolean } | null;
    target: [number, number];
    restSec: number;
    phase: 'ready' | 'work' | 'confirm' | 'rest';
    clock: GymClock | null;
    paused: boolean;
    /** Wall clock at render, so a clock is drawn from one reading of `now`. */
    now: number;
    /** The set's own clock as the screen showed it. Zero until the set starts. */
    setClock: { seconds: number; running: boolean; paused: boolean };
    /** Sets in this session that beat everything before them. */
    records: GymRecord[];
    /** Settings → workout: measurement is on for this session. */
    measured: boolean;
    saving: boolean;
    canUndo: boolean;
    isLastSet: boolean;
    /** True when the movement can be logged as bodyweight (no added load). */
    allowBodyweight: boolean;
    /** «التمرين التالي: بنش» or null when this is the last exercise. */
    nextName: string | null;
    rows: GymPlanRow[];
    progress: { done: number; total: number; workDone: number; workTotal: number; warmDone: number };
    sessionMs: number;
    summary: GymSummary;
};

/** A draft edit: only what the person changed, merged onto the stored draft. */
export type GymDraftPatch = { weight?: number; reps?: number; bodyweight?: boolean };

export type GymActions = {
    /** A draft edit. Not a save: the state lane debounces it. */
    onDraft: (patch: GymDraftPatch) => void;
    /** «آخر مرة»: the last session's values, as one tap. */
    onPickLast: () => void;
    /** Measured path: start the set's stopwatch. */
    onStartSet: () => void;
    /** Measured path: stop the stopwatch, start the rest, ask for the numbers. */
    onFinishSet: () => void;
    /** Measured path: write the set. Resolves false when the store refused it. */
    onConfirmSet: () => void;
    /** Fast path: write the set and start the rest in one tap. */
    onLogSet: () => void;
    onPause: () => void;
    onResume: () => void;
    onExtendRest: () => void;
    onSkipRest: () => void;
    onUndo: () => void;
    /** The one action on the last set, and the plan card's: show the numbers. */
    onFinishSession: () => void;
    /** The summary sheet's own button: close the session, once the numbers were seen. */
    onConfirmFinish: () => void;
    onSwap: () => void;
    onInfo: () => void;
    onSkipExercise: () => void;
    /** Jump to an exercise in the session list. */
    onOpenSet: (entryIndex: number) => void;
    onCloseSummary: () => void;
    onDiscard: () => void;
    /** The summary's «التفاصيل في السجل»: the history screen. */
    onHistory: () => void;
};
