import type { Lang } from '../../../lib/types';

/** The round-by-round detail the host may attach to a finished interval block. */
export type IntervalRound = { round: number; workSeconds: number; restSeconds: number };

/** Totals always come from the host. Weight, reps and records never appear here: an
 *  interval block records rounds and time, not resistance work. */
export type IntervalSummary = {
    rounds: number;
    totalSeconds: number;
    workSeconds: number;
    restSeconds: number;
    skipped: number;
    perRound?: IntervalRound[];
};

type Shared = {
    lang: Lang;
    /** Supplied by whatever opened the block: a timed exercise's name, or the cardio kind. */
    title: string;
    /** The round in play, one-based. In `rest` it is the round that just finished. */
    round: number;
    rounds: number;
    /** The plan's values, in seconds and rounds. */
    workSeconds: number;
    restSeconds: number;
    busy?: boolean;
    error?: string;
};

/** Controlled by the host. The view holds no timer: `remainingSeconds` is the host's
 *  count of the deadline it saved, so a reload or a background return lands correctly. */
export type IntervalView = Shared & (
    | { phase: 'ready' }
    | { phase: 'work'; remainingSeconds: number; durationSeconds: number; paused: boolean }
    | { phase: 'rest'; remainingSeconds: number; durationSeconds: number; paused: boolean }
    | { phase: 'summary'; summary: IntervalSummary }
);

/** Commands go to the block owner. None of them save, schedule or decide a transition here. */
export type IntervalCommand =
    | { type: 'start' | 'pause' | 'resume' | 'skip' | 'finish' }
    | { type: 'editPlan'; workSeconds: number; restSeconds: number; rounds: number };
