/* Active → GymView.
 *
 * One place builds the screen's read model, so the day screen, the plan and a
 * reopened tab all hand the screen the same shape. It reads and derives; it
 * never writes.
 *
 * Everything that is a rule rather than a rendering comes from the state lane's
 * pure module: the phase, the measured set time, the rest remaining and taken,
 * the last-set flag and the summary are `viewOf` and `summaryOf`, and the
 * numbers a set starts from are `seedDraft`. Nothing here restates them.
 *
 * One unit rule: `active.draft.weight` and a set's logged weight are in
 * kilograms, which is what the log keeps. The view carries the weight in the
 * unit on screen, and the caller converts back with toKg when it writes. */
import { sessionStats, toDisplay } from '../../../lib/logic';
import { restTakenMs, seedDraft, summaryOf, viewOf } from '../../../lib/session-state';
import type { Active, Exercise, Lang, Session, SessionEntry, Settings, Unit } from '../../../lib/types';
import { gt } from './i18n';
import { recordsIn } from './gym';
import { buildRows, nextExerciseName } from './rows';
import type { GymDraft, GymLast, GymPlanRow, GymView } from './types';

export type BuildInput = {
    lang: Lang;
    unit: Unit;
    active: Active;
    entry: SessionEntry;
    exercise: Exercise | undefined;
    /** The last logged set of this exercise in an earlier session, in kilograms. */
    last: GymLast;
    settings: Settings;
    now: number;
    saving: boolean;
    /** The group name, in the screen's language, for the meta line. */
    groupLabel: string;
    /** The sessions before this one, for «رقم قياسي». */
    history: Session[];
    /** The set's own clock as the screen read it: the state's stamp when the set
     *  was started there, the screen's own reading on the fast path. */
    setClock: { seconds: number; running: boolean; paused: boolean };
};

/** The last work set logged for this exercise in this session, before `upto`. */
export function lastWorkSetInSession(entry: SessionEntry, upto: number): { weight: number; reps: number; rir: number } | null {
    for (let i = Math.min(upto, entry.sets.length) - 1; i >= 0; i -= 1) {
        const s = entry.sets[i];
        if (!s.done || s.kind !== 'work') continue;
        return { weight: s.weight, reps: s.reps, rir: s.rir };
    }
    return null;
}

/** The draft the screen shows for the current set, in the unit on screen. The
 *  stored draft wins; a set that has never been touched is seeded with the state
 *  lane's own rule, so there is one seeding rule in the app and not two. */
export function draftFor(input: BuildInput): GymDraft {
    const { active, entry, settings, unit } = input;
    const set = entry.sets[active.set];
    const stored = active.draft;
    if (stored) {
        return {
            weight: stored.bodyweight ? 0 : toDisplay(stored.weight, unit),
            reps: stored.reps,
            bodyweight: stored.bodyweight,
            source: stored.source,
        };
    }
    const seeded = seedDraft({
        draft: null,
        kind: set && set.kind === 'warmup' ? 'warmup' : 'work',
        lastSetInSession: lastWorkSetInSession(entry, active.set),
        settings: { defaultWeight: settings.defaultWeight, defaultReps: settings.defaultReps },
        target: entry.target,
    });
    return {
        weight: seeded.bodyweight ? 0 : toDisplay(seeded.weight, unit),
        reps: seeded.reps,
        bodyweight: seeded.bodyweight,
        source: seeded.source,
    };
}

export function buildView(input: BuildInput): GymView {
    const { lang, unit, active, entry, exercise, last, now, saving, groupLabel } = input;
    const v = viewOf(active, now);
    const draft = draftFor(input);
    const measured = !!input.settings.measureSetTime;

    const clock: GymView['clock'] = v.phase === 'rest' || v.phase === 'confirm'
        ? { mode: 'down', value: Math.ceil(v.restRemainingMs / 1000), expired: v.restExpired }
        : null;

    const summary = summaryOf(active.session, now);
    /* The rest that is running right now has not been written onto its set yet, so
       the summary would read zero while a five-minute rest is on the clock. It is
       counted up to the deadline, the same way the settle will count it. */
    const runningRestMs = restTakenMs(active.restStartedAt, active.endsAt, now);
    const stats = sessionStats({ ...active.session, end: now });
    const rows: GymPlanRow[] = buildRows(active.session, active.ex, lang);
    const allSets = active.session.entries.reduce((n, e) => n + e.sets.length, 0);
    const workTotal = active.session.entries.reduce((n, e) => n + e.sets.filter((s) => s.kind !== 'warmup').length, 0);
    const workDone = active.session.entries.reduce((n, e) => n + e.sets.filter((s) => s.done && s.kind !== 'warmup').length, 0);
    const warmDone = active.session.entries.reduce((n, e) => n + e.sets.filter((s) => s.done && s.kind === 'warmup').length, 0);
    const done = active.session.entries.reduce((n, e) => n + e.sets.filter((s) => s.done).length, 0);

    return {
        lang,
        unit,
        exUnit: exercise ? exercise.unit : 'reps',
        exerciseName: exercise ? exercise.name[lang] : entry.exId,
        groupLabel,
        set: { index: v.setNumber, count: v.setCount, kind: v.kind, done: !!(entry.sets[active.set] && entry.sets[active.set].done) },
        draft,
        last,
        lastInSession: (() => { const l = lastWorkSetInSession(entry, active.set); return l ? { weight: l.weight, reps: l.reps, bodyweight: l.weight <= 0 } : null; })(),
        target: entry.target,
        restSec: entry.rest,
        phase: v.phase,
        clock,
        paused: input.setClock.paused,
        now,
        setClock: input.setClock,
        records: recordsIn(active.session, input.history, lang, unit, { bw: gt(lang, 'bodyweight'), sec: gt(lang, 'secWord') }),
        measured,
        saving,
        canUndo: done > 0,
        isLastSet: v.lastSet,
        allowBodyweight: allowsBodyweight(exercise),
        nextName: nextExerciseName(active.session, active.ex, lang),
        rows,
        progress: { done, total: allSets, workDone, workTotal, warmDone },
        sessionMs: summary.totalMs,
        summary: {
            sessionMs: summary.totalMs,
            measuredMs: summary.measuredSetMs,
            restMs: summary.restMs + runningRestMs,
            measuredSets: summary.measuredSets,
            unmeasuredSets: summary.unmeasuredSets,
            workSets: stats.workSets,
            warmupSets: stats.warmupSets,
            volume: stats.workVolume,
            exercises: stats.exercisesDone,
        },
    };
}

/** Bodyweight is offered for a movement that carries no load of its own. */
export function allowsBodyweight(ex: Exercise | undefined): boolean {
    if (!ex) return false;
    return ex.eq === 'bodyweight';
}
