/* The interval session: work, rest, rounds.
 *
 * The rules here are the same ones the weights lane lives by, because the device
 * is the same device: a phase's end is a stamp in the state (`endsAt`), never a
 * counter in a component. A phone that was locked for three minutes, a reload, a
 * tab that was backgrounded, an offline hour — all of them come back to the phase
 * the stamps say is running now, and `settleInterval` walks the rounds that
 * passed while nobody was looking, one round log at a time, so no round is lost
 * and none is counted twice.
 *
 * An interval round is not a set. It has no weight, no reps and no RIR, and the
 * log that carries those is `SetLog`. So a round is written to
 * `Session.intervalLog`, which is what the summary and the history read, and the
 * session's single entry stays empty on purpose.
 *
 * Nothing here reads the clock: `now` comes in, and every function returns the
 * next `Active`. A render never advances a round.
 */
import type { Active, IntervalRound, IntervalRounds, Session } from '../../../lib/types';

/** The presets the ready screen offers. A preset is only a starting point: it is
 *  applied through `editIntervalPlan` before the first round, never carried in the
 *  view, so the screen never has to know which one was picked. */
export const INTERVAL_PRESETS: Record<'tabata', IntervalRounds> = {
    tabata: { workSec: 20, restSec: 10, rounds: 8, template: 'tabata' },
};

export type IntervalPhase = 'ready' | 'work' | 'rest' | 'summary';

export type IntervalRoundView = { n: number; workSeconds: number; restSeconds: number; skipped: boolean };

export type IntervalSummary = {
    /** Rounds that were run: the log's length. A round cut short by «تخطّي» or by
     *  «إنهاء» is in it, and `skipped` says how many of those there were. */
    rounds: number;
    /** Time actually spent working, from the rounds' own stamps. */
    workSeconds: number;
    /** Rest actually taken after each round, up to its deadline or the skip. */
    restSeconds: number;
    /** The session's own length: from the first round's stamp to the last one, or
     *  to now when it is still running. Work and rest are parts of it, not its sum. */
    totalSeconds: number;
    skipped: number;
    perRound?: IntervalRoundView[];
};

export type IntervalView = {
    phase: IntervalPhase;
    /** The session's own name: the movement or the cardio the person opened. */
    title: string;
    /** 1-based round in front of the person; the last round on the summary. */
    round: number;
    rounds: number;
    workSeconds: number;
    restSeconds: number;
    /** What is left of the running phase, read from its deadline. */
    remainingSeconds: number;
    /** How long the running phase was set for: what the ring is drawn against. */
    durationSeconds: number;
    paused: boolean;
    progress: { completed: number; total: number };
    summary: IntervalSummary;
    busy: boolean;
    error: string | null;
};

export type IntervalViewOptions = {
    busy?: boolean;
    error?: string | null;
    now: number;
};

const ms = (sec: number) => Math.max(0, Math.round(sec)) * 1000;
/* A plan is a session a person can hold in their head and a device can walk through
   in one settle: one round at least, ninety-nine at most. The cap is here, in the
   rule, not in a screen's picker. */
const clampRounds = (n: number) => Math.min(99, Math.max(1, Math.round(n)));
const secs = (msec: number) => Math.max(0, Math.round(msec / 1000));

/** What an interval session is called when it is opened from a suggestion.
 *
 *  Only a movement that is cardio or timed can name it: an interval session asks for
 *  time, and a bench press is not that. When the suggestion has neither, the session
 *  is called what it is, and no exercise's name is borrowed for it. */
export function intervalTitleName(
    entries: { exId: string }[],
    lang: 'ar' | 'en',
    fallback: string,
    lookup: (id: string) => { name: { en: string; ar: string }; group: string; unit: string } | undefined,
): string {
    for (const entry of entries) {
        const ex = lookup(entry.exId);
        if (ex && (ex.group === 'cardio' || ex.unit === 'sec')) return ex.name[lang];
    }
    return fallback;
}

export function isInterval(a: Active | null | undefined): boolean {
    return !!a && a.session.mode === 'interval' && !!a.session.rounds;
}

export function planOf(a: Active): IntervalRounds | null {
    return a.session.rounds ?? null;
}

export function intervalLogOf(a: Active): IntervalRound[] {
    return a.session.intervalLog ?? [];
}

/** The round the person is on. Older states and a fresh session both start at 1. */
export function roundOf(a: Active): number {
    const plan = planOf(a);
    const n = a.round ?? 1;
    return plan ? Math.min(Math.max(1, n), Math.max(1, plan.rounds)) : Math.max(1, n);
}

/** A round is over: its stamp goes into the session's log, where the summary and
 *  the history read it, and never into a `SetLog`. */
function logRound(a: Active, round: IntervalRound): Active {
    const log = intervalLogOf(a);
    return { ...a, session: { ...a.session, intervalLog: [...log, round] } };
}

/** The rest actually taken after the round that just ended. */
function closeRest(a: Active, restMs: number): Active {
    const log = intervalLogOf(a);
    if (!log.length) return a;
    const last = log[log.length - 1];
    const next = log.slice(0, -1).concat([{ ...last, restMs: Math.max(0, Math.round(restMs)) }]);
    return { ...a, session: { ...a.session, intervalLog: next } };
}

/** The session is over, from `end`. The summary is the fourth stage, and a reload
 *  lands back on it instead of on a round nobody is doing. */
function toSummary(a: Active, end: number): Active {
    return { ...a, phase: 'ready', endsAt: null, pausedLeft: null, summaryAt: end, round: planOf(a)?.rounds ?? roundOf(a) };
}

/** After a work round ended at `end`: the rest, the next round, or the summary. */
function afterRound(a: Active, end: number): Active {
    const plan = planOf(a);
    if (!plan) return toSummary(a, end);
    const round = roundOf(a);
    if (round >= plan.rounds) return toSummary(a, end);
    if (plan.restSec > 0) {
        return { ...a, phase: 'rest', endsAt: end + ms(plan.restSec), pausedLeft: null };
    }
    /* No rest in the plan: the next round starts where this one ended. */
    return closeRest({ ...a, phase: 'work', round: round + 1, endsAt: end + ms(plan.workSec), pausedLeft: null }, 0);
}

/** From ready: the first round starts now. */
export function startInterval(a: Active, now: number): Active {
    const plan = planOf(a);
    if (!plan || a.summaryAt) return a;
    if (a.phase === 'work' || a.phase === 'rest') return a;
    return { ...a, phase: 'work', round: roundOf(a), endsAt: now + ms(plan.workSec), pausedLeft: null, startedAt: a.startedAt || now };
}

/** Walks the deadlines that passed while nobody was looking.
 *
 *  Every completed phase is one step, and the next phase begins exactly when the
 *  previous one ended — so a phone that slept through four Tabata rounds comes
 *  back with four rounds in the log and the rest of the fifth already counting,
 *  which is what happened. Nothing is invented and nothing is counted twice. */
export function settleInterval(a: Active, now: number): Active {
    if (!isInterval(a) || a.summaryAt) return a;
    let cur = a;
    /* A guard, not a rule: a corrupted deadline must not spin the tick forever. */
    for (let i = 0; i < 512; i += 1) {
        if (cur.endsAt === null || cur.endsAt === undefined) return cur;
        const end = cur.endsAt;
        if (now < end) return cur;
        if (cur.phase === 'work') {
            const startedAt = roundStart(cur, end);
            cur = afterRound(logRound(cur, { n: roundOf(cur), startedAt, finishedAt: end }), end);
            continue;
        }
        if (cur.phase === 'rest') {
            const plan = planOf(cur);
            const log = intervalLogOf(cur);
            const last = log[log.length - 1];
            cur = closeRest(cur, last ? end - last.finishedAt : 0);
            if (!plan) return toSummary(cur, end);
            const round = roundOf(cur);
            if (round >= plan.rounds) return toSummary(cur, end);
            cur = { ...cur, phase: 'work', round: round + 1, endsAt: end + ms(plan.workSec), pausedLeft: null };
            continue;
        }
        return cur;
    }
    return cur;
}

/** When the running round started, from the deadline it is counting towards: the
 *  round began exactly its work time before it. A paused round began that long
 *  before the pause, which is what keeps a skipped round's time honest. */
function roundStart(a: Active, now: number): number {
    const total = ms(planOf(a)?.workSec ?? 0);
    if (a.pausedLeft !== null && a.pausedLeft !== undefined) return now - Math.max(0, total - a.pausedLeft);
    if (a.endsAt !== null && a.endsAt !== undefined) return a.endsAt - total;
    return a.startedAt;
}

/** «وقفة»: the deadline is put aside and what is left of it is kept, so a paused
 *  interval neither runs on nor loses its place. */
export function pauseInterval(a: Active, now: number): Active {
    if (!isInterval(a) || a.summaryAt) return a;
    if (a.phase !== 'work' && a.phase !== 'rest') return a;
    if (a.endsAt === null || a.endsAt === undefined) return a;
    return { ...a, pausedLeft: Math.max(0, a.endsAt - now), endsAt: null };
}

export function resumeInterval(a: Active, now: number): Active {
    if (!isInterval(a) || a.summaryAt) return a;
    const left = a.pausedLeft;
    if (left === null || left === undefined) return a;
    return { ...a, endsAt: now + Math.max(0, left), pausedLeft: null };
}

/** What a screen drew when the person pressed a phase-ending control: the phase, the
 *  round in play and the deadline that round was counting to. A command carries it
 *  back, so the state can tell a press made against this phase from a press made
 *  against one that has already ended. */
export type IntervalStamp = { phase: 'work' | 'rest'; round: number; endsAt: number | null };

export function stampOf(a: Active): IntervalStamp {
    return { phase: a.phase === 'rest' ? 'rest' : 'work', round: roundOf(a), endsAt: a.endsAt ?? null };
}

function sameStamp(a: IntervalStamp, b: IntervalStamp): boolean {
    return a.phase === b.phase && a.round === b.round && a.endsAt === b.endsAt;
}

/** «تخطّي»: the phase in front of the person ends here.
 *
 *  A work round that is skipped is logged as skipped and keeps the time it
 *  actually ran: the summary must not claim a round that was not done, and must
 *  not pretend it never happened either. A rest that is skipped just ends, and the
 *  next round starts now.
 *
 *  `drawn` is the phase the button was drawn against. A counter that ran out while
 *  the button was still on screen has already moved the session on, and a press
 *  meant for the phase before it is refused: the round that finished stays a round
 *  that finished, and the rest it began keeps its own seconds. */
export function skipInterval(a: Active, now: number, drawn?: IntervalStamp): Active {
    if (!isInterval(a) || a.summaryAt) return a;
    /* The deadlines that passed are walked first, so the press lands on the phase
       that is really in front of the person - and is refused when that is not the
       one it was drawn against. */
    a = settleInterval(a, now);
    if (a.summaryAt) return a;
    if (drawn && !sameStamp(stampOf(a), drawn)) return a;
    if (a.phase === 'work') {
        const startedAt = roundStart(a, now);
        const logged = logRound({ ...a, pausedLeft: null }, { n: roundOf(a), startedAt, finishedAt: now, skipped: true });
        return afterRound(logged, now);
    }
    if (a.phase === 'rest') {
        const log = intervalLogOf(a);
        const last = log[log.length - 1];
        const closed = closeRest({ ...a, pausedLeft: null }, last ? now - last.finishedAt : 0);
        const plan = planOf(closed);
        const round = roundOf(closed);
        if (!plan || round >= plan.rounds) return toSummary(closed, now);
        return { ...closed, phase: 'work', round: round + 1, endsAt: now + ms(plan.workSec) };
    }
    return a;
}

/** How many rounds the session has run by `now`, once the deadlines that passed are
 *  walked. What a screen reads before it decides whether a session is worth keeping. */
export function roundsRun(a: Active, now: number): number {
    return intervalLogOf(settleInterval(a, now)).length;
}

/** «إنهاء»: the session ends here. A round that was running keeps the time it ran
 *  and is marked skipped, so the log never claims a round that was not finished.
 *
 *  Same rule as «تخطّي»: the deadlines that passed are walked first, and a command
 *  drawn against a phase that has already ended changes nothing. */
export function finishInterval(a: Active, now: number, drawn?: IntervalStamp): Active {
    if (!isInterval(a) || a.summaryAt) return a;
    a = settleInterval(a, now);
    if (a.summaryAt) return a;
    if (drawn && !sameStamp(stampOf(a), drawn)) return a;
    if (a.phase === 'work') {
        const startedAt = roundStart(a, now);
        return toSummary(logRound({ ...a, pausedLeft: null }, { n: roundOf(a), startedAt, finishedAt: now, skipped: true }), now);
    }
    if (a.phase === 'rest') {
        const log = intervalLogOf(a);
        const last = log[log.length - 1];
        return toSummary(closeRest({ ...a, pausedLeft: null }, last ? now - last.finishedAt : 0), now);
    }
    return toSummary({ ...a, pausedLeft: null }, now);
}

/** «تعديل الخطة»: the plan the person is about to start. Only before the first
 *  round: a plan changed under a running round would rewrite rounds that already
 *  happened. A preset (Tabata) arrives here too, as plain numbers. */
export function editIntervalPlan(a: Active, patch: Partial<IntervalRounds>): Active {
    const plan = planOf(a);
    if (!plan || a.summaryAt || a.phase !== 'ready') return a;
    if (intervalLogOf(a).length) return a;
    const workSec = Math.max(1, Math.round(patch.workSec ?? plan.workSec));
    const restSec = Math.max(0, Math.round(patch.restSec ?? plan.restSec));
    const rounds = clampRounds(patch.rounds ?? plan.rounds);
    /* A preset's name belongs to the preset's own numbers. The moment the person
       changes them, the plan is theirs and no longer Tabata: a 10/0 x 2 session that
       still says «تاباتا» in the log would be a lie about what was run. */
    const preset = INTERVAL_PRESETS.tabata;
    const isPreset = workSec === preset.workSec && restSec === preset.restSec && rounds === preset.rounds;
    const named = patch.template ?? plan.template ?? 'tabata';
    const next: IntervalRounds = {
        workSec,
        restSec,
        rounds,
        ...(isPreset && named ? { template: named } : {}),
    };
    return { ...a, session: { ...a.session, rounds: next }, round: Math.min(roundOf(a), next.rounds) };
}

/** A new interval session, ready to start. One entry with no sets: the session
 *  rule that drops an open session with no entries never sees an empty one, and
 *  the weights screen has an exercise to name. */
export function newIntervalSession(input: { plan: IntervalRounds; name: string; exId: string; at: number; id?: string }): Active {
    const { plan, name, exId, at } = input;
    const session: Session = {
        id: input.id ?? `interval-${at}`,
        at,
        name,
        mode: 'interval',
        rounds: {
            workSec: Math.max(1, Math.round(plan.workSec)),
            restSec: Math.max(0, Math.round(plan.restSec)),
            rounds: clampRounds(plan.rounds),
            ...(plan.template ? { template: plan.template } : {}),
        },
        entries: [{ exId, sets: [], target: [plan.workSec, plan.workSec], rest: plan.restSec, active: plan.workSec }],
    };
    return {
        session,
        ex: 0,
        set: 0,
        phase: 'ready',
        round: 1,
        endsAt: null,
        pausedLeft: null,
        startedAt: at,
        summaryAt: null,
    };
}

function summaryOf(a: Active, now: number): IntervalSummary {
    const log = intervalLogOf(a);
    const workMs = log.reduce((n, r) => n + Math.max(0, r.finishedAt - r.startedAt), 0);
    const restMs = log.reduce((n, r) => n + Math.max(0, r.restMs ?? 0), 0);
    const first = log.length ? log[0].startedAt : a.session.at;
    const lastStamp = log.length ? log[log.length - 1].finishedAt + (log[log.length - 1].restMs ?? 0) : null;
    const end = a.summaryAt ?? (lastStamp ?? now);
    return {
        rounds: log.length,
        workSeconds: secs(workMs),
        restSeconds: secs(restMs),
        /* The session's own length, from its first stamp to its last: work and rest
           are two parts under it, not the sum of the total. */
        totalSeconds: secs(Math.max(0, end - first)),
        skipped: log.filter((r) => r.skipped).length,
        perRound: log.map((r) => ({ n: r.n, workSeconds: secs(r.finishedAt - r.startedAt), restSeconds: secs(r.restMs ?? 0), skipped: !!r.skipped })),
    };
}

/** What the interval screen draws. Read-only: it never advances a phase, and a
 *  screen that renders twice gets the same numbers both times. */
export function intervalView(a: Active | null, opts: IntervalViewOptions): IntervalView | null {
    if (!a || !isInterval(a)) return null;
    const plan = planOf(a);
    if (!plan) return null;
    const { now } = opts;
    const paused = a.pausedLeft !== null && a.pausedLeft !== undefined;
    const running = a.phase === 'work' || a.phase === 'rest';
    const remainingMs = paused
        ? Math.max(0, a.pausedLeft as number)
        : a.endsAt !== null && a.endsAt !== undefined
            ? Math.max(0, a.endsAt - now)
            : 0;
    const durationMs = a.phase === 'rest' ? ms(plan.restSec) : ms(plan.workSec);
    const summary = summaryOf(a, now);
    const phase: IntervalPhase = a.summaryAt ? 'summary' : a.phase === 'work' ? 'work' : a.phase === 'rest' ? 'rest' : 'ready';
    return {
        phase,
        title: a.session.name,
        round: phase === 'summary' ? Math.max(1, summary.rounds || roundOf(a)) : roundOf(a),
        rounds: plan.rounds,
        workSeconds: plan.workSec,
        restSeconds: plan.restSec,
        remainingSeconds: phase === 'summary' || phase === 'ready' ? 0 : secs(remainingMs),
        durationSeconds: secs(durationMs),
        paused: running && paused,
        progress: { completed: summary.rounds, total: plan.rounds },
        summary,
        busy: !!opts.busy,
        error: opts.error ?? null,
    };
}
