/* The session lane's public contract: what the running session is, and what a
 * tap does to it.
 *
 * The screen draws these; it never derives them. Every number here comes from a
 * stamp the state holds (`setStartedAt`, `setEndsAt`, `endsAt`, `restStartedAt`)
 * or from what was written to the log, so a locked tab, a reload or a return
 * from the background lands on the same second with the same numbers.
 *
 * Nothing in this file is stored. The stored shapes are in `lib/types.ts`.
 */
import type { Session } from '../../../lib/types';
import type { SetPatch } from '../../../lib/session-state';

export type Stage = 'ready' | 'work' | 'rest' | 'summary';

/** What a set asks for: a load and reps, reps only, or a duration. */
export type SetMode = 'weight' | 'bodyweight' | 'time';

/** The inputs a set of this mode shows, in the order the screen draws them. */
export type Field = 'weight' | 'reps' | 'duration';

/** The one clock on screen. `up` counts a set, `down` counts a rest or a timed
 *  set. Seconds are already floored and never negative. */
export type Clock = {
    source: 'set' | 'rest';
    mode: 'up' | 'down';
    seconds: number;
    /** The full length of a countdown, for the ring. Zero when counting up. */
    totalSec: number;
    /** 0 to 1, how much of the countdown has run. Zero when counting up. */
    fraction: number;
    expired: boolean;
    paused: boolean;
};

export type SetView = {
    /** 0-based position in the exercise, and the 1-based number on screen. */
    index: number;
    number: number;
    count: number;
    kind: 'warmup' | 'work';
    done: boolean;
};

export type DraftView = {
    /** Kilograms, the unit the log keeps. The screen converts for display. */
    weightKg: number;
    reps: number;
    rir: number;
    bodyweight: boolean;
    source: 'draft' | 'lastSet' | 'lastSession' | 'settings';
};

/** The same exercise's last completed set of the same kind, from the newest
 *  earlier session that has one. `null` means this is the first time. */
export type LastTime = { weightKg: number; reps: number; at: number; bodyweight: boolean } | null;

export type EntryStatus = 'done' | 'partial' | 'skipped' | 'pending' | 'dropped';

/** One row of the session's own list, and of the summary. */
export type RowView = {
    index: number;
    exId: string;
    current: boolean;
    status: EntryStatus;
    setsDone: number;
    setsTotal: number;
    workDone: number;
    workTotal: number;
    warmupDone: number;
    warmupTotal: number;
    volume: number;
    skippedAt: number | null;
    swappedFrom: string | null;
};

export type SummaryView = {
    rows: RowView[];
    exercisesPlanned: number;
    exercisesDone: number;
    exercisesSkipped: number;
    exercisesDropped: number;
    setsDone: number;
    setsTotal: number;
    workSets: number;
    warmupSets: number;
    volume: number;
    /** From the first stamp to `end`, which is the summary's own moment. */
    totalMs: number;
    /** The sets that were actually measured. A set nobody started is not 0:00. */
    workMs: number;
    /** The rest actually taken, up to each deadline or the skip. */
    restMs: number;
    measuredSets: number;
    unmeasuredSets: number;
    shortened: { sets: number; entries: number } | null;
};

/** The one action the screen offers, named by what it does rather than by its
 *  words: the screen owns the language, this owns the step. */
export type PrimaryId =
    | 'start'
    | 'startNext'
    | 'finishSet'
    | 'confirmSet'
    | 'log'
    | 'skipRest'
    | 'openSummary'
    | 'finishSession';

export type SessionState = {
    stage: Stage;
    sessionId: string;
    /** The running session the state was built from. Carried here so a view can
     *  never be built against a different session than the numbers came from. */
    session: Session;
    mode: 'weights' | 'interval';
    /** The exercise the person is on, and the row for it. */
    exId: string;
    exIndex: number;
    set: SetView;
    setMode: SetMode;
    fields: Field[];
    draft: DraftView;
    last: LastTime;
    /** The last work set already logged for this exercise in this session. */
    lastInSession: { weightKg: number; reps: number } | null;
    target: [number, number];
    /** The exercise's own rest, in seconds, for the set that is coming. */
    restSec: number;
    /** How long the set is planned to take, in seconds (the exercise's own work
     *  time). The ready screen draws its ring against it instead of 0:00. */
    plannedSetSeconds: number;
    clock: Clock | null;
    primary: PrimaryId | null;
    /** During a rest: the set the rest is leading to. */
    next: { exId: string; setNumber: number; setCount: number } | null;
    /** The exercise after this one that still has work in it, when there is one. */
    nextExId: string | null;
    rows: RowView[];
    progress: { done: number; total: number; workDone: number; workTotal: number; warmupDone: number; warmupTotal: number };
    summary: SummaryView;
    allDone: boolean;
    canUndo: boolean;
    saving: boolean;
    error: 'set' | 'save' | 'close' | 'start' | null;
    sessionMs: number;
    now: number;
};

/** A draft edit. Everything is optional: only what the person changed is sent. */
export type DraftPatch = { weightKg?: number; reps?: number; rir?: number; bodyweight?: boolean };

export type SetWriteResult = { ok: boolean; duplicate: boolean; refused: string | null };

export type SessionActions = {
    /** Start the set's clock. A timed set gets its target from the draft. */
    startSet: () => Promise<void>;
    /** «خلصت المجموعة»: fix the duration and ask for the numbers. */
    finishSet: () => Promise<void>;
    /** Write the set with the numbers on screen. The rest starts with the write. */
    confirmSet: (patch?: SetPatch) => Promise<SetWriteResult>;
    /** The one-tap path: write the set and start the rest. */
    logSet: (patch?: SetPatch) => Promise<SetWriteResult>;
    pauseSet: () => void;
    resumeSet: () => void;
    extendRest: (ms?: number) => void;
    skipRest: () => Promise<void>;
    /** «عدّل الراحة»: the running rest gets a new length. */
    setRest: (seconds: number) => void;
    /** «احفظها كافتراضي»: the same length becomes the default for new sets. */
    saveRestDefault: (seconds: number) => void;
    setDraft: (patch: DraftPatch) => void;
    /** «آخر مرة»: the last session's numbers, one tap. */
    pickLast: () => void;
    undo: () => Promise<void>;
    /** «قدّم التمرين»: move an exercise one place earlier. */
    moveUp: (index: number) => void;
    /** «بدّل حسب المعدات»: replace an exercise, keeping what was already done. */
    swap: (index: number, exId: string) => void;
    /** «تخطّي»: move past an exercise without finishing it. */
    skip: (index: number) => void;
    /** «اختصر الحصة»: fit what has not started into the time that is left. */
    shorten: (budgetMs: number) => void;
    proposeShorten: (budgetMs: number) => import('./plan-ops').ShortenProposal | null;
    openSummary: () => void;
    closeSummary: () => void;
    /** Close the session into the log. Resolves false when the write was refused. */
    finishSession: () => Promise<boolean>;
    discard: () => void;
};
