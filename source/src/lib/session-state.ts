/* The running session's state machine (gym mode, §2 and §3 of his spec).
 *
 * Everything here is pure: it takes the current `Active`, a wall-clock `now`, and
 * what the person pressed, and returns the next `Active`. No React, no
 * IndexedDB, no timer. That is the whole point: the state carries stamps and
 * deadlines, never a ticking number, so the screen can be closed, the tab
 * locked, or the same step reopened from «اليوم» or «خططي» and it lands on the
 * same set with the same draft, the same measured set time and the same rest
 * remaining. A counter that lived in a component would be a number that silently
 * restarts from zero.
 *
 * The rules, in the order they matter:
 *
 * 1. A set's duration is `finishedAt - startedAt`, both written by the measured
 *    path. The fast path writes neither, and the set reads as «غير مقاس»: an
 *    unmeasured set never borrows a duration from anywhere.
 * 2. Rest is a deadline (`endsAt`), and the rest actually taken is
 *    `min(now, endsAt) - restStartedAt`, so a deadline that passed while the tab
 *    was locked counts as the rest that was prescribed, not as the time since.
 *    The rest belongs to the set it followed (`restingEx`, `restingSet`) and is
 *    written onto that set, once, when the rest is settled.
 * 3. Finishing a set and recording it are two steps. «خلصت المجموعة» fixes the
 *    duration and starts the rest; the set is written on confirmation, which is
 *    the only thing that can fail. Until then the person can still change the
 *    weight, the reps or the rest, and a reload brings the same draft back.
 * 4. Every transition is idempotent. A set is identified by its exercise and
 *    index, and confirming one that is already written with the same numbers
 *    returns `duplicate` and changes nothing, so a retry after a refused write
 *    cannot log the set twice.
 * 5. The numbers come from the draft, then from the last work set logged in this
 *    session, then from the settings. A set from a previous session is offered
 *    as «آخر مرة», one tap away, and is never applied on its own.
 * 6. A warmup seeds from warmup values, never from a work set, and never writes
 *    back into the work values.
 */
import type { Active, Session, SessionEntry, SetDraft, SetLog } from './types';

/** What the person changed on the set they are recording. Everything is optional:
 *  the rest comes from the draft and the timing from the state.
 *
 *  The weight is in kilograms, the unit the log keeps and the unit every number
 *  in `SetLog` is in. `weightKg` is the name to use: it says the unit at the call
 *  site, which is what stops a number read off a screen set to pounds from being
 *  written into the log as kilograms. `weight` still works, for callers written
 *  before the name existed, and `weightKg` wins when both are given. */
export type SetPatch = {
    weightKg?: number;
    /** @deprecated Pass `weightKg`. This name carries no unit, which is how a
     *  number read off a pounds screen reached a log that keeps kilograms. It is
     *  kept only until every call site is on `weightKg`, and then it goes. */
    weight?: number;
    reps?: number;
    rir?: number;
    bodyweight?: boolean;
};

/** The weight a patch carries, in kilograms. */
export function patchWeightKg(patch: SetPatch): number | undefined {
    return patch.weightKg ?? patch.weight;
}

/** How close a tap has to be to the set just recorded, with the same numbers, to
 *  be the same intent rather than a second set.
 *
 *  A double tap is two presses 100 to 300 ms apart, and a pointer press and its
 *  click can arrive together. A real next set cannot: the person has to do the
 *  set first. This is the guard the write needs, because the in-flight guard in
 *  the save queue only covers the 10 to 30 ms a write takes. */
export const DUPLICATE_TAP_MS = 800;

/** The last set actually recorded in the session, and where it is. A set that was
 *  undone is not recorded, which is why `at` is checked. */
function lastRecorded(a: Active): { ex: number; set: number; log: SetLog } | null {
    for (let i = a.session.entries.length - 1; i >= 0; i -= 1) {
        const sets = a.session.entries[i].sets;
        for (let k = sets.length - 1; k >= 0; k -= 1) {
            const set = sets[k];
            if (set.done && set.at > 0) return { ex: i, set: k, log: set };
        }
    }
    return null;
}

/** Where a set sits in the session. */
export type SetPosition = { ex: number; set: number; finished: boolean };

/** Why a set was not written, when the numbers themselves are wrong.
 *
 *  Reps are whole. A typed 13.5 is refused rather than rounded: quietly turning
 *  what the person typed into something else is the failure mode the spec names,
 *  and a rounded rep in the log is a number nobody entered. */
export type SetRefusal = 'fractional_reps' | 'invalid_reps';

/** What is wrong with this rep count, or null when it is a whole number. */
export function repsRefusal(reps: number | undefined): SetRefusal | null {
    if (reps === undefined) return null;
    if (typeof reps !== 'number' || !Number.isFinite(reps)) return 'invalid_reps';
    if (reps < 0) return 'invalid_reps';
    return Number.isInteger(reps) ? null : 'fractional_reps';
}

/** The result of a transition that writes a set. `refused` says the numbers were
 *  not a set at all, so nothing was written and nothing moved. */
export type SetWrite = {
    active: Active;
    set: SetLog | null;
    duplicate: boolean;
    refused: SetRefusal | null;
};

/** Everything the screen needs for one render, all of it derived from `now`. */
export type SessionView = {
    phase: Active['phase'];
    ex: number;
    set: number;
    /** 1-based, for «مجموعة 2 من 4». */
    setNumber: number;
    setCount: number;
    kind: 'warmup' | 'work';
    /** True when this is the last set of the last exercise. */
    lastSet: boolean;
    /** Measured duration of the current set, or null when it is not measured. */
    elapsedSetMs: number | null;
    /** Rest left on the deadline, zero when there is none or it has passed. */
    restRemainingMs: number;
    restExpired: boolean;
    /** Rest taken so far in the rest that is running, capped at its deadline. */
    restTakenMs: number;
    /** How long the running rest was prescribed for, after any «+30» or edit. */
    restTotalMs: number;
    measured: boolean;
    /** The four stages the screen draws: ready, work, rest, summary. */
    stage: SessionStage;
    /** True while the set's clock is stopped by the person. */
    paused: boolean;
    /** Left on a timed set's deadline, zero on a rep set or once it passed. */
    setRemainingMs: number;
    setExpired: boolean;
};

export type SessionSummary = {
    /** The whole session, from its first stamp to the end. */
    totalMs: number;
    /** The sum of the set durations that were actually measured. */
    measuredSetMs: number;
    /** The sum of the rest actually taken, up to the deadline or the skip. */
    restMs: number;
    measuredSets: number;
    /** Sets that carry no duration at all, which the screen shows as «غير مقاس». */
    unmeasuredSets: number;
};

function clamp(value: number, min: number, max: number): number {
    return Math.min(Math.max(value, min), max);
}

function entryAt(a: Active, index: number): SessionEntry | undefined {
    return a.session.entries[index];
}

/** The set the person is on, or null when the session has no such set. */
export function currentSet(a: Active): { entry: SessionEntry; set: SetLog } | null {
    const entry = entryAt(a, a.ex);
    const set = entry?.sets[a.set];
    return entry && set ? { entry, set } : null;
}

/** The rest this exercise prescribes, in seconds. Never negative. */
export function restSecondsOf(a: Active): number {
    const entry = entryAt(a, a.ex);
    return Math.max(0, entry ? entry.rest : 0);
}

/** The position after the current set: the next set, the next exercise, or
 *  `finished` when the session has no more sets. */
export function positionAfter(a: Active): SetPosition {
    const entry = entryAt(a, a.ex);
    if (!entry) return { ex: a.ex, set: a.set, finished: true };
    if (a.set + 1 < entry.sets.length) return { ex: a.ex, set: a.set + 1, finished: false };
    for (let i = a.ex + 1; i < a.session.entries.length; i += 1) {
        if (a.session.entries[i].sets.length > 0) return { ex: i, set: 0, finished: false };
    }
    return { ex: a.ex, set: a.set, finished: true };
}

/** True when the current set is the last one of the session. */
export function isLastSet(a: Active): boolean {
    return positionAfter(a).finished;
}

/** The rest taken by a rest that began at `restStartedAt` with a deadline of
 *  `endsAt`, measured at `now`. Capped at the deadline: a rest that ended while
 *  the tab was closed is the rest that was prescribed, not the time since. */
export function restTakenMs(restStartedAt: number | null | undefined, endsAt: number | null | undefined, now: number): number {
    if (restStartedAt === null || restStartedAt === undefined) return 0;
    const until = endsAt === null || endsAt === undefined ? now : Math.min(now, endsAt);
    return Math.max(0, until - restStartedAt);
}

/** Writes `restMs` onto the set the rest belonged to, and clears the rest. Used
 *  by every transition that ends a rest. */
function settleRest(a: Active, now: number): Active {
    const restEx = a.restingEx;
    const restSet = a.restingSet;
    const taken = restTakenMs(a.restStartedAt, a.endsAt, now);
    if (restEx === null || restEx === undefined || restSet === null || restSet === undefined) {
        return { ...a, endsAt: null, restStartedAt: null, restingEx: null, restingSet: null };
    }
    const entry = entryAt(a, restEx);
    if (!entry || !entry.sets[restSet]) {
        return { ...a, endsAt: null, restStartedAt: null, restingEx: null, restingSet: null };
    }
    const entries = a.session.entries.map((e, i) => (i !== restEx ? e : {
        ...e,
        sets: e.sets.map((s, k) => (k !== restSet ? s : { ...s, restMs: (s.restMs ?? 0) + taken })),
    }));
    return {
        ...a,
        session: { ...a.session, entries },
        endsAt: null,
        restStartedAt: null,
        restingEx: null,
        restingSet: null,
    };
}

/** Starts the measured set: a count-up from `now`, with no deadline. The rest
 *  that was running (if any) is settled first, because the person has started
 *  working again. */
export function startSet(a: Active, now: number, targetSec?: number): Active {
    if (!currentSet(a)) return a;
    if (a.summaryAt) return a;
    const settled = settleRest(a, now);
    const target = typeof targetSec === 'number' && Number.isFinite(targetSec) && targetSec > 0 ? targetSec : 0;
    return {
        ...settled,
        phase: 'work',
        setStartedAt: now,
        setFinishedAt: null,
        setPausedAt: null,
        setEndsAt: target > 0 ? now + Math.round(target * 1000) : null,
        pausedLeft: null,
        summaryAt: null,
    };
}

/** «خلصت المجموعة»: the set's duration is fixed and the numbers are asked for.
 *  The set is not written here and the rest has not started: the rest begins on
 *  the confirmed write, so the countdown the person sees is the rest they get
 *  after the set they actually recorded. */
export function finishSet(a: Active, now: number): Active {
    const current = currentSet(a);
    if (!current || a.phase !== 'work' || a.setStartedAt === null || a.setStartedAt === undefined) return a;
    /* A set whose clock is paused is finished at the moment it was paused: the
       pause is not work, and the duration the log keeps has to say so. */
    const finishedAt = a.setPausedAt ?? now;
    return {
        ...a,
        phase: 'confirm',
        setFinishedAt: finishedAt,
        setPausedAt: null,
        setEndsAt: null,
        pausedLeft: null,
    };
}

function sameNumbers(set: SetLog, patch: SetPatch): boolean {
    const weight = patchWeightKg(patch) ?? set.weight;
    const reps = patch.reps ?? set.reps;
    const rir = patch.rir ?? set.rir;
    return set.done && set.weight === weight && set.reps === reps && set.rir === rir;
}

/** The same intent, already recorded: this write must not happen.
 *
 *  Two ways it happens. The set at this index is already done with these numbers,
 *  which is a retry whose answer was lost. Or the set just recorded, a moment
 *  ago, carries the same numbers: a double tap, or a pointer press and its click,
 *  landing on the next index because the first write already moved the state on.
 *  Both return the state untouched, so the rest the first press started keeps
 *  running and nothing is written again. */
function duplicateOf(a: Active, now: number, patch: SetPatch): SetWrite | null {
    const current = currentSet(a);
    if (!current) return null;
    if (sameNumbers(current.set, patch)) return { active: a, set: current.set, duplicate: true, refused: null };

    const previous = lastRecorded(a);
    if (
        previous
        && now - previous.log.at >= 0
        && now - previous.log.at < DUPLICATE_TAP_MS
        && sameNumbers(previous.log, patch)
    ) {
        return { active: a, set: previous.log, duplicate: true, refused: null };
    }
    return null;
}

/** Writes the current set into the session, once, and moves on. Shared by the
 *  measured path and the fast path; `timing` is what separates them. */
function writeSet(
    a: Active,
    now: number,
    patch: SetPatch,
    timing: { startedAt: number | null; finishedAt: number | null },
): SetWrite {
    /* The numbers first: a fractional rep is not a set, so it is not a duplicate
       and it is not written. Nothing moves, and the caller is told why. */
    const refusal = repsRefusal(patch.reps);
    if (refusal) return { active: a, set: null, duplicate: false, refused: refusal };

    const duplicate = duplicateOf(a, now, patch);
    if (duplicate) return duplicate;
    const current = currentSet(a);
    if (!current) return { active: a, set: null, duplicate: false, refused: null };

    const written: SetLog = {
        ...current.set,
        reps: patch.reps ?? current.set.reps,
        weight: patchWeightKg(patch) ?? current.set.weight,
        rir: patch.rir ?? current.set.rir,
        at: now,
        done: true,
        ...(timing.startedAt !== null && timing.finishedAt !== null
            ? { startedAt: timing.startedAt, finishedAt: timing.finishedAt }
            : {}),
    };
    const entries = a.session.entries.map((e, i) => (i !== a.ex ? e : {
        ...e,
        sets: e.sets.map((s, k) => (k !== a.set ? s : written)),
    }));
    const next = positionAfter({ ...a, session: { ...a.session, entries } });
    /* The rest starts here, on the confirmed write: «خلصت المجموعة» fixes the
       set's duration and asks for the numbers, and the countdown the person sees
       after that begins with the set that was actually recorded. A snapshot
       written before this rule can still carry a rest that began at «خلصت
       المجموعة»; that deadline is kept exactly as it is, so an open session is
       never re-timed by a reload. */
    const running = a.endsAt !== null && a.endsAt !== undefined && a.endsAt > now
        && a.restStartedAt !== null && a.restStartedAt !== undefined;
    const restMs = Math.max(0, restSecondsOf(a)) * 1000;
    const rest: Pick<Active, 'phase' | 'endsAt' | 'restStartedAt' | 'restingEx' | 'restingSet' | 'restTotalMs'> = !next.finished && (running || restMs > 0)
        ? {
            phase: 'rest',
            endsAt: running ? (a.endsAt as number) : now + restMs,
            restStartedAt: running ? (a.restStartedAt as number) : now,
            restingEx: running ? a.restingEx ?? a.ex : a.ex,
            restingSet: running ? a.restingSet ?? a.set : a.set,
            restTotalMs: running
                ? a.restTotalMs ?? Math.max(0, (a.endsAt as number) - (a.restStartedAt as number))
                : restMs,
        }
        : { phase: 'ready', endsAt: null, restStartedAt: null, restingEx: null, restingSet: null, restTotalMs: null };
    return {
        active: {
            ...a,
            session: { ...a.session, entries },
            ex: next.ex,
            set: next.set,
            ...rest,
            setStartedAt: null,
            setFinishedAt: null,
            setPausedAt: null,
            setEndsAt: null,
            draft: null,
            pausedLeft: null,
            summaryAt: null,
        },
        set: written,
        duplicate: false,
        refused: null,
    };
}

/** Records the set the person confirmed, with the duration it was measured for.
 *  A set that is already recorded with these numbers is a duplicate, not a
 *  second set: that is what makes a retry safe. */
export function confirmSet(a: Active, now: number, patch: SetPatch = {}): SetWrite {
    const startedAt = a.setStartedAt ?? null;
    const finishedAt = a.setFinishedAt ?? null;
    return writeSet(a, now, patch, { startedAt, finishedAt });
}

/** The fast path: one tap records the set with no duration and starts the rest.
 *  The set carries no stamps, so it reads as «غير مقاس» for ever. */
export function logSetFast(a: Active, now: number, patch: SetPatch = {}): SetWrite {
    const refusal = repsRefusal(patch.reps);
    if (refusal) return { active: a, set: null, duplicate: false, refused: refusal };
    /* Checked before anything is settled or built: a swallowed tap must leave the
       running rest exactly as it was. */
    const duplicate = duplicateOf(a, now, patch);
    if (duplicate) return duplicate;
    const current = currentSet(a);
    if (!current) return { active: a, set: null, duplicate: false, refused: null };
    /* A rest still running from the set before this one is settled first: it is
       that set's rest, and this set starts a new deadline. */
    const settled = settleRest(a, now);
    const withRest: Active = {
        ...settled,
        restStartedAt: now,
        endsAt: now + restSecondsOf(settled) * 1000,
        restTotalMs: Math.max(0, restSecondsOf(settled)) * 1000,
        restingEx: settled.ex,
        restingSet: settled.set,
        summaryAt: null,
    };
    /* The write path the screen happens to choose must not be what decides
       whether a set can be measured. A set the person started and finished carries
       both stamps on the running session, so the one-tap write keeps them; a set
       nobody started carries none, and stays «غير مقاس» as before. */
    /* A set that is still running when the one tap lands is finished at the tap:
       that is the moment the person said the set was over. A paused set is
       finished when it was paused, because the pause is not work. */
    const startedAt = withRest.setStartedAt ?? null;
    const finishedAt = startedAt === null ? null : withRest.setPausedAt ?? withRest.setFinishedAt ?? now;
    return writeSet(withRest, now, patch, { startedAt, finishedAt });
}

/** The rest is over, or the person skipped it: the rest taken is written onto
 *  the set it followed and the screen is ready for the next set. */
export function skipRest(a: Active, now: number): Active {
    const settled = settleRest(a, now);
    return { ...settled, phase: settled.phase === 'confirm' ? 'confirm' : 'ready', pausedLeft: null };
}

/** A rest whose deadline has passed, settled without waiting for the person:
 *  the number on the summary stops at the deadline rather than growing. */
export function settleExpiredRest(a: Active, now: number): Active {
    if (a.endsAt === null || a.endsAt === undefined) return a;
    if (now < a.endsAt) return a;
    const settled = settleRest(a, now);
    return { ...settled, phase: settled.phase === 'confirm' ? 'confirm' : 'ready' };
}

/** «+30 ثانية»: pushes the deadline out, so the rest taken can grow past the
 *  original one. The total the ring is drawn against grows with it. */
export function extendRest(a: Active, now: number, ms = 30_000): Active {
    if (a.endsAt === null || a.endsAt === undefined) return a;
    const endsAt = Math.max(a.endsAt, now) + ms;
    const total = a.restTotalMs ?? (a.restStartedAt !== null && a.restStartedAt !== undefined ? a.endsAt - a.restStartedAt : 0);
    return { ...a, endsAt, restTotalMs: Math.max(0, total) + ms };
}

/** «عدّل الراحة»: the rest that is running gets a new length. The number is what
 *  is left, counted from now, and the total the ring is drawn against becomes the
 *  time already taken plus what is left, so the arc never jumps backwards. A rest
 *  set to zero ends now rather than in the past. */
export function setRestNow(a: Active, now: number, seconds: number): Active {
    if (a.restStartedAt === null || a.restStartedAt === undefined) return a;
    const remaining = Math.max(0, Math.round(seconds)) * 1000;
    const elapsed = Math.max(0, now - a.restStartedAt);
    return { ...a, endsAt: now + remaining, restTotalMs: elapsed + remaining };
}

/** «تراجع عن التسجيل الأخير»: takes the last recorded set back out of the log and
 *  puts the person on it again.
 *
 *  The set is rebuilt from the fields every set carries, so the duration and the
 *  rest it was measured with go with it: an undone set is not a set that was
 *  taken in zero seconds, and the rest it started belongs to a set that is no
 *  longer recorded. The draft is cleared so the inputs seed again from the newest
 *  numbers instead of the ones that were just taken away. */
export function undoLastSet(a: Active, restore?: SetDraft | null): Active {
    const entries = a.session.entries.map((e) => ({ ...e, sets: e.sets.map((s) => ({ ...s })) }));
    /* The set to take back is the one written last, by its own stamp, not the last
       one in the list. An exercise that was moved, swapped or skipped sits
       somewhere else in the session, and undoing by position would take a set off
       another exercise. A snapshot with no stamps falls back to the latest
       position. */
    let target: { i: number; k: number; at: number } | null = null;
    for (let i = 0; i < entries.length; i += 1) {
        for (let k = 0; k < entries[i].sets.length; k += 1) {
            const set = entries[i].sets[k];
            if (!set.done) continue;
            const at = typeof set.at === 'number' ? set.at : 0;
            if (!target || at > target.at || (at === target.at && (i > target.i || (i === target.i && k > target.k)))) {
                target = { i, k, at };
            }
        }
    }
    if (!target) {
        /* Nothing is recorded: the state is handed back untouched, so the caller
           can tell that there was nothing to undo and skip the write. */
        return a;
    }
    const set = entries[target.i].sets[target.k];
    entries[target.i].sets[target.k] = { reps: set.reps, weight: set.weight, rir: set.rir, at: 0, done: false, kind: set.kind };
    return {
        ...a,
        session: { ...a.session, entries },
        ex: target.i,
        set: target.k,
        phase: 'ready',
        endsAt: null,
        restStartedAt: null,
        restingEx: null,
        restingSet: null,
        restTotalMs: null,
        pausedLeft: null,
        setStartedAt: null,
        setFinishedAt: null,
        setPausedAt: null,
        setEndsAt: null,
        summaryAt: null,
        /* The numbers that were just taken back go into the inputs, so the person
           is on the same set with the same weight and reps. */
        draft: restore ?? null,
    };
}

/** «وقّف المؤقت»: the set's clock stops, and the fact that it stopped is part of the
 *  state, so a reload lands on a stopped clock instead of one that ran on. */
export function pauseSetClock(a: Active, now: number): Active {
    if (a.setPausedAt !== null && a.setPausedAt !== undefined) return a;
    return { ...a, setPausedAt: now };
}

/** «كمّل المؤقت»: the paused time is taken out of the set's own duration, so the
 *  log keeps the work and never the pause.
 *
 *  A timed set (a hold, a carry) also has a deadline, and the pause has to come out
 *  of that too: a hold paused with eight seconds left comes back with eight seconds
 *  left, not with a deadline that went by while nobody was holding. */
export function resumeSetClock(a: Active, now: number): Active {
    const pausedAt = a.setPausedAt;
    if (pausedAt === null || pausedAt === undefined) return a;
    const shift = Math.max(0, now - pausedAt);
    const startedAt = a.setStartedAt === null || a.setStartedAt === undefined ? a.setStartedAt : a.setStartedAt + shift;
    const endsAt = a.setEndsAt === null || a.setEndsAt === undefined ? a.setEndsAt : a.setEndsAt + shift;
    return { ...a, setStartedAt: startedAt, setEndsAt: endsAt, setPausedAt: null };
}

/** A pause on a measured set: its start moves forward by the time that passed, so
 *  the duration the log keeps is the work and never the pause. */
export function shiftSetStart(a: Active, deltaMs: number): Active {
    if (a.setStartedAt === null || a.setStartedAt === undefined) return a;
    if (!(deltaMs > 0)) return a;
    return { ...a, setStartedAt: a.setStartedAt + deltaMs };
}

/** Pausing a measured set: the duration keeps its start, the rest keeps its
 *  deadline. Kept for the paused timer the screen already had. */
export function pauseTimer(a: Active, now: number): Active {
    if (a.endsAt === null || a.endsAt === undefined) return a;
    return { ...a, pausedLeft: Math.max(0, a.endsAt - now), endsAt: null };
}

export function resumeTimer(a: Active, now: number): Active {
    if (a.pausedLeft === null || a.pausedLeft === undefined) return a;
    return { ...a, endsAt: now + a.pausedLeft, pausedLeft: null };
}

/** Everything the screen renders, derived from `now` and nothing else. */
export type SessionStage = 'ready' | 'work' | 'rest' | 'summary';

/** Which of the four stages the session is in. `confirm` is the end of a set, not
 *  a stage of its own: the person is still recording that set. */
export function stageOf(a: Active): SessionStage {
    if (a.summaryAt !== null && a.summaryAt !== undefined) return 'summary';
    if (a.phase === 'rest') return 'rest';
    if (a.phase === 'work' || a.phase === 'confirm') return 'work';
    return 'ready';
}

/** Everything the screen renders, derived from `now` and nothing else. */
export function viewOf(a: Active, now: number): SessionView {
    const current = currentSet(a);
    const entry = entryAt(a, a.ex);
    const set = current?.set;
    const measured = a.setStartedAt !== null && a.setStartedAt !== undefined;
    const paused = a.setPausedAt !== null && a.setPausedAt !== undefined;
    /* A paused set's clock is read at the moment it stopped: the elapsed time the
       screen shows and the duration the log keeps are the same number. */
    const clockNow = paused ? (a.setPausedAt as number) : now;
    const elapsedSetMs = !measured
        ? null
        : a.phase === 'confirm' && a.setFinishedAt !== null && a.setFinishedAt !== undefined
            ? Math.max(0, a.setFinishedAt - (a.setStartedAt as number))
            : a.phase === 'work'
                ? Math.max(0, clockNow - (a.setStartedAt as number))
                : null;
    const hasDeadline = a.endsAt !== null && a.endsAt !== undefined;
    const setDeadline = a.setEndsAt !== null && a.setEndsAt !== undefined ? a.setEndsAt : null;
    const restTotalMs = a.restTotalMs ?? (hasDeadline && a.restStartedAt !== null && a.restStartedAt !== undefined
        ? Math.max(0, (a.endsAt as number) - a.restStartedAt)
        : 0);
    return {
        phase: a.phase,
        stage: stageOf(a),
        ex: a.ex,
        set: a.set,
        setNumber: a.set + 1,
        setCount: entry ? entry.sets.length : 0,
        kind: set ? set.kind : 'work',
        lastSet: positionAfter(a).finished,
        elapsedSetMs,
        paused,
        /* The countdown of a timed set is read at the moment the clock stopped while
           it is paused: a hold that is paused keeps the seconds it had left, exactly
           like the elapsed time it shows. */
        setRemainingMs: setDeadline !== null ? Math.max(0, setDeadline - clockNow) : 0,
        setExpired: setDeadline !== null && clockNow >= setDeadline,
        restRemainingMs: hasDeadline ? Math.max(0, (a.endsAt as number) - now) : 0,
        restExpired: hasDeadline && now >= (a.endsAt as number),
        restTakenMs: restTakenMs(a.restStartedAt, a.endsAt, now),
        restTotalMs,
        measured,
    };
}

/** The numbers to show on a set the person has not recorded yet.
 *
 *  Priority, exactly as the spec puts it: the draft they already chose, then the
 *  last work set they logged in this session, then their settings. A set from a
 *  previous session is never applied here: it is «آخر مرة», one tap away
 *  (`draftFromLastSession`), because a past number is an offer and not a default.
 *
 *  A warmup seeds from warmup values: half of whatever the work numbers are,
 *  rounded to the plate step, and the bottom of the rep target. */
export function seedDraft(input: {
    draft?: SetDraft | null;
    kind: 'warmup' | 'work';
    /** The last work set logged for this exercise earlier in this session. */
    lastSetInSession?: { weight: number; reps: number; rir?: number } | null;
    settings: { defaultWeight: number; defaultReps: number };
    target: [number, number];
}): SetDraft {
    const { draft, kind, lastSetInSession, settings, target } = input;
    if (draft) return { ...draft, source: 'draft' };

    const base = lastSetInSession && (lastSetInSession.weight > 0 || lastSetInSession.reps > 0)
        ? { weight: lastSetInSession.weight, reps: lastSetInSession.reps, rir: lastSetInSession.rir ?? 2, source: 'lastSet' as const }
        : { weight: settings.defaultWeight, reps: settings.defaultReps, rir: 2, source: 'settings' as const };

    if (kind === 'warmup') {
        const half = Math.round((base.weight * 0.5) / 2.5) * 2.5;
        return { weight: half, reps: target[0], rir: 2, bodyweight: false, source: base.source };
    }
    return { weight: base.weight, reps: base.reps, rir: base.rir, bodyweight: false, source: base.source };
}

/** «آخر مرة: 60 كجم × 8»: the last set of this exercise in a previous session,
 *  offered as a choice. `weight` is in kilograms, the unit the log keeps. */
export function draftFromLastSession(last: { weight: number; reps: number }, target: [number, number]): SetDraft {
    return {
        weight: last.weight,
        reps: last.reps || target[0],
        rir: 2,
        bodyweight: false,
        source: 'lastSession',
    };
}

/** The numbers on the summary, from what was written and nothing else. */
export function summaryOf(session: Session, end: number): SessionSummary {
    let measuredSetMs = 0;
    let restMs = 0;
    let measuredSets = 0;
    let unmeasuredSets = 0;
    for (const entry of session.entries) {
        for (const set of entry.sets) {
            if (!set.done) continue;
            if (typeof set.startedAt === 'number' && typeof set.finishedAt === 'number') {
                measuredSetMs += Math.max(0, set.finishedAt - set.startedAt);
                measuredSets += 1;
            } else {
                unmeasuredSets += 1;
            }
            if (typeof set.restMs === 'number' && set.restMs > 0) restMs += set.restMs;
        }
    }
    return {
        totalMs: Math.max(0, end - session.at),
        measuredSetMs: Math.round(measuredSetMs),
        restMs: Math.round(restMs),
        measuredSets,
        unmeasuredSets,
    };
}

/** The set number the person sees, clamped to what the session holds. */
export function setLabel(a: Active): { number: number; count: number } {
    const entry = entryAt(a, a.ex);
    return { number: clamp(a.set + 1, 1, Math.max(1, entry ? entry.sets.length : 1)), count: entry ? entry.sets.length : 0 };
}

/** The rest the state holds is settled now, on the same rule every other
 *  transition uses: the time taken is written onto the set it followed, up to
 *  its deadline. Exported so a screen can settle a rest it found expired. */
export function settleRestAt(a: Active, now: number): Active {
    return settleRest(a, now);
}

/** «ملخص الحصة»: the fourth stage. A rest is settled first, so its time is
 *  written onto its set, and a running set's clock is stopped rather than left
 *  to grow while nobody is training. A set that is still being confirmed is not
 *  abandoned by a summary: the call changes nothing, and the screen keeps asking
 *  for the numbers.
 *
 *  A summary opened in the middle of a session is a look at where the session is,
 *  not the end of it: the set in front of the person stays the set in front of the
 *  person, and closing the summary puts them back on it. That is why the stage the
 *  summary interrupted is kept instead of being flattened to `ready`: a summary over
 *  a running set comes back to that set with its clock stopped, and «كمّل» carries
 *  on from the second it stopped at. */
export function openSummary(a: Active, now: number): Active {
    if (!a.session.entries.length) return a;
    if (a.phase === 'confirm') return a;
    if (a.summaryAt !== null && a.summaryAt !== undefined) return a;
    const settled = settleRest(a, now);
    /* A rest that the summary settled has ended, so the person comes back to a set
       that is ready. A running set keeps its own stage with the clock stopped. */
    const phase = settled.phase === 'work' ? 'work' as const : 'ready' as const;
    return {
        ...settled,
        phase,
        summaryAt: now,
        endsAt: null,
        pausedLeft: null,
        setPausedAt: phase === 'work' ? now : settled.setPausedAt ?? null,
    };
}

/** Back from the summary to the set the person was on. The set's clock stays
 *  stopped: it is resumed by «كمّل المؤقت», not by closing a sheet. */
export function closeSummary(a: Active): Active {
    if (a.summaryAt === null || a.summaryAt === undefined) return a;
    return { ...a, summaryAt: null };
}

/** True when the summary is open. */
export function summaryOpen(a: Active): boolean {
    return a.summaryAt !== null && a.summaryAt !== undefined;
}
