/* One place that turns the running session into what the screen draws.
 *
 * The day screen, the plan, a reopened tab and the summary all call this, so
 * there is one read model and one set of rules. It reads and derives; it never
 * writes and never counts.
 */
import { EX_BY_ID } from '../../../data/exercises';
import { restSecondsOf, viewOf } from '../../../lib/session-state';
import type { Active, Session, Settings } from '../../../lib/types';
import { clockOf, fieldsOf, primaryOf, seedFor, setModeOf } from './stage';
import { lastCompletedSet } from './last-time';
import { rowsOf, summaryViewOf } from './summary';
import { nextOpenEntry } from './plan-ops';
import type { DraftView, SessionState } from './types';

export type BuildInput = {
    active: Active;
    settings: Settings;
    sessions: Session[];
    now: number;
    saving?: boolean;
    error?: 'set' | 'save' | 'close' | 'start' | null;
};

/** The last work set logged for this exercise earlier in this session. */
export function lastWorkSetInSession(entry: { sets: { done: boolean; kind: string; weight: number; reps: number; rir: number }[] }, upto: number) {
    for (let i = Math.min(upto, entry.sets.length) - 1; i >= 0; i -= 1) {
        const s = entry.sets[i];
        if (!s.done || s.kind !== 'work') continue;
        return { weightKg: s.weight, reps: s.reps, rir: s.rir };
    }
    return null;
}

/** Null when there is no running session, or when it is an interval session: the
 *  interval screen reads its own counters (phase B), and the weights screen must
 *  never try to draw rounds as sets. */
export function buildSessionState(input: BuildInput): SessionState | null {
    const { active: a, settings, sessions, now } = input;
    if (a.session.mode === 'interval') return null;
    const entry = a.session.entries[a.ex];
    if (!entry) return null;
    const set = entry.sets[a.set];
    const exercise = EX_BY_ID[entry.exId];
    const v = viewOf(a, now);

    const lastInSession = lastWorkSetInSession(entry, a.set);
    /* The movement decides what a set asks for until the person's own draft says
       otherwise: a hold is timed, a movement whose load is the body starts as
       bodyweight, and everything else starts weighted. */
    const mode = setModeOf(exercise, a.draft ? a.draft.bodyweight : !!(exercise && exercise.eq === 'bodyweight'));
    const seeded = a.draft ?? seedFor({
        draft: null,
        kind: set && set.kind === 'warmup' ? 'warmup' : 'work',
        mode,
        lastSetInSession: lastInSession,
        settings: { defaultWeight: settings.defaultWeight, defaultReps: settings.defaultReps },
        target: entry.target,
    });
    const draft: DraftView = {
        weightKg: seeded.bodyweight ? 0 : seeded.weight,
        reps: seeded.reps,
        rir: seeded.rir,
        bodyweight: seeded.bodyweight,
        source: seeded.source,
    };

    const rows = rowsOf(a.session, a.ex);
    const summary = summaryViewOf(a.session, now, { active: a });
    const allSets = a.session.entries.reduce((n, e) => n + e.sets.length, 0);
    const workTotal = a.session.entries.reduce((n, e) => n + e.sets.filter((s) => s.kind !== 'warmup').length, 0);
    const workDone = a.session.entries.reduce((n, e) => n + e.sets.filter((s) => s.done && s.kind !== 'warmup').length, 0);
    const warmTotal = allSets - workTotal;
    const warmDone = a.session.entries.reduce((n, e) => n + e.sets.filter((s) => s.done && s.kind === 'warmup').length, 0);
    const done = a.session.entries.reduce((n, e) => n + e.sets.filter((s) => s.done).length, 0);
    const allDone = allSets > 0 && done >= allSets;
    const nextIdx = nextOpenEntry(a.session.entries, a.ex);

    return {
        stage: v.stage,
        sessionId: a.session.id,
        session: a.session,
        mode: 'weights',
        exId: entry.exId,
        exIndex: a.ex,
        set: {
            index: a.set,
            number: a.set + 1,
            count: entry.sets.length,
            kind: set ? set.kind : 'work',
            done: !!(set && set.done),
        },
        setMode: mode,
        fields: fieldsOf(mode),
        draft,
        last: lastCompletedSet(sessions, entry.exId, set && set.kind === 'warmup' ? 'warmup' : 'work'),
        lastInSession: lastInSession ? { weightKg: lastInSession.weightKg, reps: lastInSession.reps } : null,
        target: entry.target,
        restSec: restSecondsOf(a),
        plannedSetSeconds: Math.max(0, entry.active || 40),
        clock: clockOf(a, v),
        primary: primaryOf(v, { allDone, measured: !!settings.measureSetTime, anyDone: done > 0 }),
        next: v.stage === 'rest'
            ? { exId: entry.exId, setNumber: a.set + 1, setCount: entry.sets.length }
            : null,
        nextExId: nextIdx === null ? null : a.session.entries[nextIdx].exId,
        rows,
        progress: { done, total: allSets, workDone, workTotal, warmupDone: warmDone, warmupTotal: warmTotal },
        summary,
        allDone,
        canUndo: done > 0,
        saving: !!input.saving,
        error: input.error ?? null,
        sessionMs: Math.max(0, now - a.session.at),
        now,
    };
}
