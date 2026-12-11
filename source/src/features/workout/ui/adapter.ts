/* Active → GymView.
 *
 * This is the one place the screen's read model is built, so the day screen, the
 * plan and a reopened tab all hand the screen the same shape. It reads and
 * derives; it never writes.
 *
 * The four fields the state lane is adding are declared optional here, so this
 * file type-checks against today's `Active` and picks the new behaviour up the
 * moment the fields exist. Until then the screen runs the fast path, which is
 * the default the person asked for. */
import { sessionStats } from '../../../lib/logic';
import type { Active, Exercise, Lang, Session, SessionEntry, Settings, Unit } from '../../../lib/types';
import { buildRows, nextExerciseName } from './rows';
import type { GymDraft, GymLast, GymPlanRow, GymView } from './types';

/** The state lane's additions to the running session, as this screen reads them. */
export type GymActive = Omit<Active, 'phase'> & {
    /** The state lane's fourth phase: the set is timed and the rest runs, but the
     *  numbers are still the person's to change before the set is written. */
    phase: 'ready' | 'work' | 'confirm' | 'rest';
    setStartedAt?: number | null;
    restStartedAt?: number | null;
    restingSet?: number | null;
    draft?: GymDraft | null;
};

/** Settings → workout, the three the gym mode adds. */
export type GymSettings = Settings & {
    defaultWeight?: number;
    defaultReps?: number;
    measureSetTime?: boolean;
};

export type BuildInput = {
    lang: Lang;
    unit: Unit;
    active: GymActive;
    entry: SessionEntry;
    exercise: Exercise | undefined;
    /** The last logged set of this exercise in an earlier session. */
    last: GymLast;
    sessions: Session[];
    settings: GymSettings;
    now: number;
    saving: boolean;
    /** The group name, in the screen's language, for the meta line. */
    groupLabel: string;
};

/** The last work set logged for this exercise in this session, before `upto`. */
export function lastWorkSetInSession(entry: SessionEntry, upto: number): { weight: number; reps: number; bodyweight: boolean } | null {
    for (let i = Math.min(upto, entry.sets.length) - 1; i >= 0; i -= 1) {
        const s = entry.sets[i];
        if (!s.done || s.kind !== 'work') continue;
        return { weight: s.weight, reps: s.reps, bodyweight: s.weight <= 0 };
    }
    return null;
}

/**
 * What the two numbers show when the state lane has not written a draft yet: the
 * set's own logged values, then the last set today, then the settings defaults.
 * A display fallback only: the rule that decides a new set's numbers lives in the
 * state lane, and once a draft exists this is never consulted.
 */
function fallbackDraft(entry: SessionEntry, index: number, settings: GymSettings, lastInSession: { weight: number; reps: number; bodyweight: boolean } | null): GymDraft {
    const set = entry.sets[index];
    if (set && set.done) return { weight: set.weight, reps: set.reps, bodyweight: set.weight <= 0, source: 'draft' };
    if (lastInSession) return { weight: lastInSession.weight, reps: lastInSession.reps, bodyweight: lastInSession.bodyweight, source: 'lastSet' };
    const w = settings.defaultWeight ?? 0;
    const r = settings.defaultReps ?? entry.target[0];
    return { weight: w, reps: r, bodyweight: false, source: 'settings' };
}

export function buildView(input: BuildInput): GymView {
    const { lang, unit, active, entry, exercise, last, now, saving, groupLabel } = input;
    const index = active.set;
    const set = entry.sets[index];
    const done = entry.sets.filter((s) => s.done).length;
    const lastInSession = lastWorkSetInSession(entry, index);

    const measured = !!input.settings.measureSetTime;
    const endsAt = active.endsAt;
    const isRest = active.phase === 'rest' || active.phase === 'confirm';

    let clock: GymView['clock'] = null;
    if (active.phase === 'work') {
        const start = active.setStartedAt ?? now;
        clock = { mode: 'up', value: Math.max(0, Math.floor((now - start) / 1000)), expired: false };
    } else if (isRest && endsAt !== null) {
        const left = Math.max(0, Math.ceil((endsAt - now) / 1000));
        clock = { mode: 'down', value: left, expired: left === 0 };
    }

    /* Measured set time and rest come from the sets' own stamps. A set logged on
     * the fast path has no stamps and counts as unmeasured, never as zero. */
    let measuredMs = 0;
    let restMs = 0;
    let measuredSets = 0;
    let unmeasuredSets = 0;
    active.session.entries.forEach((e) => e.sets.forEach((s) => {
        if (!s.done) return;
        const st = s as typeof s & { startedAt?: number; finishedAt?: number; restMs?: number };
        if (typeof st.startedAt === 'number' && typeof st.finishedAt === 'number' && st.finishedAt > st.startedAt) {
            measuredMs += st.finishedAt - st.startedAt;
            measuredSets += 1;
        } else {
            unmeasuredSets += 1;
        }
        if (typeof st.restMs === 'number' && st.restMs > 0) restMs += st.restMs;
    }));
    /* The rest running right now is part of the total, and it is still growing:
       it is read from its start stamp and the deadline, not from a counter. */
    if (isRest && typeof active.restStartedAt === 'number' && endsAt !== null) {
        restMs += Math.max(0, Math.min(now, endsAt) - active.restStartedAt);
    }

    const stats = sessionStats({ ...active.session, end: now });
    const rows: GymPlanRow[] = buildRows(active.session, active.ex, lang);
    const allSets = active.session.entries.reduce((n, e) => n + e.sets.length, 0);
    const workTotal = active.session.entries.reduce((n, e) => n + e.sets.filter((s) => s.kind !== 'warmup').length, 0);
    const workDone = active.session.entries.reduce((n, e) => n + e.sets.filter((s) => s.done && s.kind !== 'warmup').length, 0);
    const warmDone = active.session.entries.reduce((n, e) => n + e.sets.filter((s) => s.done && s.kind === 'warmup').length, 0);
    const lastEntry = active.session.entries.length - 1;
    const lastSetOfExercise = index + 1 >= entry.sets.length;

    return {
        lang,
        unit,
        exUnit: exercise ? exercise.unit : 'reps',
        exerciseName: exercise ? exercise.name[lang] : entry.exId,
        groupLabel,
        set: {
            index: index + 1,
            count: entry.sets.length,
            kind: set && set.kind === 'warmup' ? 'warmup' : 'work',
            done: !!set && set.done,
        },
        draft: active.draft ?? fallbackDraft(entry, index, input.settings, lastInSession),
        last,
        lastInSession,
        target: entry.target,
        restSec: entry.rest,
        phase: active.phase,
        clock,
        paused: active.pausedLeft !== null && active.phase !== 'ready',
        measured,
        saving,
        canUndo: done > 0,
        isLastSet: lastSetOfExercise && active.ex >= lastEntry,
        allowBodyweight: allowsBodyweight(exercise),
        nextName: nextExerciseName(active.session, active.ex, lang),
        rows,
        progress: { done, total: allSets, workDone, workTotal, warmDone },
        sessionMs: Math.max(0, now - active.startedAt),
        summary: {
            sessionMs: Math.max(0, now - active.startedAt),
            measuredMs,
            restMs,
            measuredSets,
            unmeasuredSets,
            workSets: stats.workSets,
            warmupSets: stats.warmupSets,
            volume: stats.workVolume,
            exercises: stats.exercisesDone,
        },
    };
}

/** Bodyweight is offered for a movement that carries no load of its own: a
 *  bodyweight movement, or one done on a bar or a surface. */
export function allowsBodyweight(ex: Exercise | undefined): boolean {
    if (!ex) return false;
    return ex.eq === 'bodyweight';
}
