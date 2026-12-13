/* The focus screen's contract, mirrored from the screen lane's own `types.ts`
 * (delivered 13 Dec 2026). The screen owns these shapes; this file is the copy
 * the session lane compiles against until the screen's file lands in the tree,
 * at which point this becomes a re-export of it.
 *
 * One addition, agreed with the screen lane on 13 Dec: `primary` on the ready
 * phase, so the single primary action can be «ابدأ» or «سجّل» depending on the
 * set timer setting instead of the screen guessing or showing both.
 */
import type { Lang, Unit } from '../../../lib/types';

export type FocusTarget =
    | { kind: 'weighted'; weight: number; reps: number }
    | { kind: 'bodyweight'; reps: number }
    | { kind: 'timed'; seconds: number };

export type FocusSet = {
    id: string;
    name: string;
    index: number;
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
    totalSeconds: number;
    workSeconds: number;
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

type Shared = {
    lang: Lang;
    unit: Unit;
    title: string;
    plan: readonly FocusPlanRow[];
    progress: { completed: number; total: number };
    technique?: FocusTechnique;
    busy?: boolean;
    /** Localized by the adapter. Rejections keep the original controls visible. */
    error?: string;
    prefs?: FocusPrefs;
    restDefaultEditable?: boolean;
    shortening?: FocusShortening;
    swaps?: { rowId: string; choices: readonly { id: string; name: string; equipment: string }[] };
};

export type FocusView = Shared & (
    | { phase: 'ready'; set: FocusSet; previous?: FocusTarget; usingDefaults?: boolean; primary: 'start' | 'log' }
    | { phase: 'work'; set: FocusSet; elapsedSeconds: number; paused: boolean; rir: number | null }
    | { phase: 'rest'; next?: FocusSet; remainingSeconds: number; durationSeconds: number;
        receipt?: { target: FocusTarget; canUndo: boolean } }
    | { phase: 'summary'; summary: FocusSummary }
);

/** Commands go to the session owner. None save, schedule or decide transitions here. */
export type FocusCommand =
    | { type: 'exit' | 'start' | 'pause' | 'resume' | 'log' | 'extendRest' | 'skipRest' | 'undo' | 'finish' | 'closeSwaps' | 'clearShortening' }
    | { type: 'editTarget'; setId: string; target: FocusTarget }
    | { type: 'rir'; value: number | null }
    | { type: 'editRest'; seconds: number; makeDefault: boolean }
    | { type: 'advance' | 'openSwaps' | 'skipExercise'; rowId: string }
    | { type: 'swap'; rowId: string; exerciseId: string }
    | { type: 'previewShortening'; minutes: number }
    | { type: 'applyShortening'; id: string }
    | { type: 'preference'; key: 'sound' | 'vibration' | 'keepAwake'; value: boolean };
