import type { Lang, Unit } from '../../../lib/types';

export type FocusTarget =
    | { kind: 'weighted'; weight: number; reps: number }
    | { kind: 'bodyweight'; reps: number }
    | { kind: 'timed'; seconds: number };

export type FocusSet = {
    id: string;
    name: string;
    /** Zero-based persistence index. `number` is the human-facing position. */
    index: number;
    number: number;
    total: number;
    warmup: boolean;
    target: FocusTarget;
};

export type FocusTechnique = {
    steps: readonly string[];
    mistakes: readonly string[];
    muscles?: string;
    /** An approved, static image of this exact exercise. No cross-exercise fallback. */
    stills?: readonly { src: string; alt: string; caption?: string }[];
};

export type FocusPlanRow = {
    id: string;
    name: string;
    completed: number;
    total: number;
    status: 'current' | 'next' | 'done' | 'skipped';
    /** The host, not the view, decides what's still mutable. */
    canAdvance?: boolean;
    canSwap?: boolean;
    canSkip?: boolean;
};

export type FocusShortening = {
    id: string;
    estimatedMinutes: number;
    changes: readonly { id: string; name: string; before: string; after: string }[];
};

export type FocusSummary = {
    exercises: number;
    workSets: number;
    warmupSets: number;
    skipped: number;
    /** Elapsed session time across its first and last recorded timestamps. */
    totalSeconds: number;
    /** Omit unless timing was on and at least one set was measured. */
    workSeconds?: number;
    restSeconds: number;
    sets: readonly { id: string; exercise: string; warmup: boolean; target: FocusTarget }[];
    records: readonly { id: string; exercise: string; detail: string }[];
};

export type FocusPrefs = {
    sound: boolean;
    vibration: boolean;
    keepAwake: boolean;
    supportsVibration: boolean;
    supportsKeepAwake: boolean;
};

export type FocusReceipt = { target: FocusTarget; canUndo: boolean };

type Shared = {
    lang: Lang;
    unit: Unit;
    title: string;
    plan: readonly FocusPlanRow[];
    progress: { completed: number; total: number };
    /** Technique for the visible exercise: `next` during rest, `set` during ready/work. */
    technique?: FocusTechnique;
    busy?: boolean;
    /** Localized by the adapter. Rejections keep the original controls visible. */
    error?: string;
    /** Supply only when real timer effects are wired and can be controlled. */
    prefs?: FocusPrefs;
    restDefaultEditable?: boolean;
    shortening?: FocusShortening;
    swaps?: { rowId: string; choices: readonly { id: string; name: string; equipment: string }[] };
};

export type FocusView = Shared & (
    | { phase: 'ready'; primary: 'start' | 'log'; set: FocusSet; previous?: FocusTarget; usingDefaults?: boolean; receipt?: FocusReceipt | null }
    | { phase: 'work'; set: FocusSet; elapsedSeconds: number; paused: boolean; rir: number | null }
    | { phase: 'rest'; next?: FocusSet; remainingSeconds: number; durationSeconds: number;
        receipt?: FocusReceipt | null }
    | { phase: 'summary'; summary: FocusSummary }
);

/** Commands go to the session owner. None save, schedule or decide transitions here. */
export type FocusCommand =
    | { type: 'exit' | 'start' | 'pause' | 'resume' | 'log' | 'extendRest' | 'skipRest' | 'undo' | 'finish' | 'closeSwaps' | 'clearShortening' | 'openSummary' | 'closeSummary' }
    | { type: 'editTarget'; setId: string; target: FocusTarget }
    | { type: 'rir'; value: number | null }
    | { type: 'editRest'; seconds: number; makeDefault: boolean }
    | { type: 'advance' | 'openSwaps' | 'skipExercise'; rowId: string }
    | { type: 'swap'; rowId: string; exerciseId: string }
    | { type: 'previewShortening'; minutes: number }
    | { type: 'applyShortening'; id: string }
    | { type: 'preference'; key: 'sound' | 'vibration' | 'keepAwake'; value: boolean };
