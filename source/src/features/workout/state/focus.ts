/* The focus screen's read model: the session lane's state, shaped as the screen's
 * own `FocusView`.
 *
 * The screen never derives a number and never decides a transition. Everything
 * here comes from a stamp in the stored session, from the log, or from the
 * person's settings, and it is the same on the first render after a reload as it
 * was before the screen was closed.
 */
import { EX_BY_ID } from '../../../data/exercises';
import { toDisplay, toKg } from '../../../lib/logic';
import { swapOptions } from '../../../lib/plan';
import { MUSCLE_LABEL } from '../../../lib/types';
import type { Lang, Session, Settings, SetDraft, Unit } from '../../../lib/types';
import { eqLabel } from '../../../screens/shared';
import type { SessionState, SetMode } from './types';
import type { FocusPlanRow, FocusSet, FocusShortening, FocusSummary, FocusTarget, FocusTechnique, FocusView } from './focus-contract';

export type FocusContext = {
    lang: Lang;
    unit: Unit;
    settings: Settings;
    /** Sessions before this one, for «رقم قياسي» and «آخر مرة». */
    history: Session[];
    saving: boolean;
    /** Already in the screen's language, or null. */
    error: string | null;
    shortening: FocusShortening | null;
    swaps: { rowId: string; choices: readonly { id: string; name: string; equipment: string }[] } | null;
    supportsVibration: boolean;
    supportsKeepAwake: boolean;
};

/** A row's identity, and the only thing a command may name it by. */
export function rowIdOf(index: number, exId: string): string {
    return `${index}:${exId}`;
}

export function rowIndex(rowId: string): number {
    const n = Number.parseInt(rowId.split(':')[0] ?? '', 10);
    return Number.isFinite(n) ? n : -1;
}

/** The numbers a set carries, in the unit on screen. */
export function targetOf(draft: { weightKg: number; reps: number; bodyweight: boolean }, mode: SetMode, unit: Unit): FocusTarget {
    if (mode === 'time') return { kind: 'timed', seconds: Math.max(1, Math.round(draft.reps)) };
    if (mode === 'bodyweight' || draft.bodyweight) return { kind: 'bodyweight', reps: Math.max(1, Math.round(draft.reps)) };
    return { kind: 'weighted', weight: toDisplay(draft.weightKg, unit), reps: Math.max(1, Math.round(draft.reps)) };
}

/** A command's numbers back into the draft the state keeps, in kilograms. */
export function draftOf(target: FocusTarget, unit: Unit): { weightKg: number; reps: number; bodyweight: boolean } {
    if (target.kind === 'timed') return { weightKg: 0, reps: Math.max(1, Math.round(target.seconds)), bodyweight: false };
    if (target.kind === 'bodyweight') return { weightKg: 0, reps: Math.max(1, Math.round(target.reps)), bodyweight: true };
    return { weightKg: toKg(target.weight, unit), reps: Math.max(1, Math.round(target.reps)), bodyweight: false };
}

function setOf(state: SessionState, lang: Lang): FocusSet {
    const ex = EX_BY_ID[state.exId];
    return {
        id: rowIdOf(state.exIndex, state.exId),
        name: ex ? ex.name[lang] : state.exId,
        number: state.set.number,
        index: state.set.index,
        total: state.set.count,
        warmup: state.set.kind === 'warmup',
        target: targetOf(state.draft, state.setMode, 'kg'),
    };
}

function techniqueOf(exId: string, lang: Lang): FocusTechnique | undefined {
    const ex = EX_BY_ID[exId];
    if (!ex) return undefined;
    const muscles = ex.primary.map((m) => (MUSCLE_LABEL[m] ? MUSCLE_LABEL[m][lang] : m)).join(' · ');
    return {
        steps: ex.steps[lang],
        mistakes: ex.mistakes[lang],
        muscles: muscles || undefined,
        /* No stills: the drawing in the library is not an approved technique
           image, and the screen says so. The host fills this in when approved
           images exist for the exact movement. */
    };
}

function planRows(state: SessionState, lang: Lang): FocusPlanRow[] {
    return state.rows.map((r) => {
        const ex = EX_BY_ID[r.exId];
        const status: FocusPlanRow['status'] = r.current
            ? 'current'
            : r.status === 'done' || r.status === 'partial' ? 'done'
                : r.status === 'skipped' || r.status === 'dropped' ? 'skipped'
                    : 'next';
        const open = r.status === 'pending';
        return {
            id: rowIdOf(r.index, r.exId),
            name: ex ? ex.name[lang] : r.exId,
            completed: r.setsDone,
            total: r.setsTotal,
            status,
            canAdvance: open && r.index > 0,
            canSwap: open || r.current,
            canSkip: open || r.current,
        };
    });
}

/** A set in this session that beat everything before it for that exercise.
 *  Warmups never count, on either side. */
function recordsOf(session: Session, history: Session[], lang: Lang, unit: Unit): { id: string; exercise: string; detail: string }[] {
    const bestBefore: Record<string, number> = {};
    for (const s of history) {
        for (const e of s.entries) {
            for (const set of e.sets) {
                if (!set.done || set.kind === 'warmup') continue;
                if (!(e.exId in bestBefore) || set.weight > bestBefore[e.exId]) bestBefore[e.exId] = set.weight;
            }
        }
    }
    const out: { id: string; exercise: string; detail: string }[] = [];
    session.entries.forEach((entry, i) => {
        const before = bestBefore[entry.exId];
        if (before === undefined) return;
        const ex = EX_BY_ID[entry.exId];
        const name = ex ? ex.name[lang] : entry.exId;
        entry.sets.forEach((set, k) => {
            if (!set.done || set.kind === 'warmup') return;
            if (set.weight <= before) return;
            const w = toDisplay(set.weight, unit);
            const detail = ex && ex.unit === 'sec'
                ? (lang === 'ar' ? `${set.reps} ث` : `${set.reps}s`)
                : (lang === 'ar' ? `${w} كجم × ${set.reps}` : `${w} kg x ${set.reps}`);
            out.push({ id: rowIdOf(i, entry.exId) + ':' + k, exercise: name, detail });
        });
    });
    return out;
}

function summaryOf(state: SessionState, session: Session, ctx: FocusContext): FocusSummary {
    const sets: { id: string; exercise: string; warmup: boolean; target: FocusTarget }[] = [];
    session.entries.forEach((entry, i) => {
        const ex = EX_BY_ID[entry.exId];
        const name = ex ? ex.name[ctx.lang] : entry.exId;
        entry.sets.forEach((set, k) => {
            sets.push({
                id: `${rowIdOf(i, entry.exId)}:${k}`,
                exercise: name,
                warmup: set.kind === 'warmup',
                target: ex && ex.unit === 'sec'
                    ? { kind: 'timed', seconds: set.reps }
                    : set.weight <= 0
                        ? { kind: 'bodyweight', reps: set.reps }
                        : { kind: 'weighted', weight: toDisplay(set.weight, ctx.unit), reps: set.reps },
            });
        });
    });
    return {
        /* A row that «اختصر الحصة» took out of the plan keeps its place in the session
           so the history can say it was dropped, but it is not an exercise of the
           workout: it is counted apart and never as one that was trained. */
        exercises: state.summary.exercisesPlanned - state.summary.exercisesDropped,
        workSets: state.summary.workSets,
        warmupSets: state.summary.warmupSets,
        skipped: state.summary.exercisesSkipped + state.summary.exercisesDropped,
        totalSeconds: Math.round(state.summary.totalMs / 1000),
        ...(ctx.settings.measureSetTime && state.summary.measuredSets > 0 ? { workSeconds: Math.round(state.summary.workMs / 1000) } : {}),
        restSeconds: Math.round(state.summary.restMs / 1000),
        sets,
        records: recordsOf(session, ctx.history, ctx.lang, ctx.unit),
    };
}

/** The last set written in this session, by its own stamp. */
function lastWritten(session: Session) {
    let best: { weight: number; reps: number; kind: 'warmup' | 'work'; at: number } | null = null;
    for (const entry of session.entries) {
        for (const set of entry.sets) {
            if (!set.done) continue;
            if (!best || (set.at ?? 0) >= best.at) best = { weight: set.weight, reps: set.reps, kind: set.kind, at: set.at ?? 0 };
        }
    }
    return best;
}

export function buildFocusView(state: SessionState, ctx: FocusContext): FocusView {
    const { lang, unit } = ctx;
    /* The session the state was built from, never one the caller passes: a view
       and its numbers have to come from the same snapshot. */
    const session = state.session;
    const set = setOf(state, lang);
    /* The set carries its numbers in kilograms; the screen reads the unit it is
       showing, so the conversion happens in one place, here. */
    set.target = targetOf(state.draft, state.setMode, unit);
    const ex = EX_BY_ID[state.exId];

    const shared = {
        lang,
        unit,
        title: session.name,
        plan: planRows(state, lang),
        progress: { completed: state.progress.done, total: state.progress.total },
        technique: techniqueOf(state.exId, lang),
        busy: ctx.saving,
        error: ctx.error ?? undefined,
        prefs: {
            sound: ctx.settings.sound,
            vibration: ctx.settings.vibrate,
            keepAwake: !!ctx.settings.keepAwake,
            supportsVibration: ctx.supportsVibration,
            supportsKeepAwake: ctx.supportsKeepAwake,
        },
        restDefaultEditable: state.stage === 'rest',
        shortening: ctx.shortening ?? undefined,
        swaps: ctx.swaps ?? undefined,
    };

    if (state.stage === 'summary') {
        return { ...shared, phase: 'summary', summary: summaryOf(state, session, ctx) };
    }

    if (state.stage === 'work') {
        return {
            ...shared,
            phase: 'work',
            set,
            elapsedSeconds: state.clock ? state.clock.seconds : 0,
            paused: !!state.clock && state.clock.paused,
            rir: state.draft.rir ?? null,
        };
    }

    if (state.stage === 'rest') {
        const written = lastWritten(session);
        const receipt = written
            ? {
                target: ex && ex.unit === 'sec'
                    ? { kind: 'timed' as const, seconds: written.reps }
                    : written.weight <= 0
                        ? { kind: 'bodyweight' as const, reps: written.reps }
                        : { kind: 'weighted' as const, weight: toDisplay(written.weight, unit), reps: written.reps },
                canUndo: state.canUndo,
            }
            : undefined;
        return {
            ...shared,
            phase: 'rest',
            next: state.next ? set : undefined,
            remainingSeconds: state.clock ? state.clock.seconds : 0,
            durationSeconds: state.clock ? state.clock.totalSec : 0,
            receipt,
        };
    }

    const previous = state.last
        ? state.last.bodyweight
            ? { kind: 'bodyweight' as const, reps: state.last.reps }
            : ex && ex.unit === 'sec'
                ? { kind: 'timed' as const, seconds: state.last.reps }
                : { kind: 'weighted' as const, weight: toDisplay(state.last.weightKg, unit), reps: state.last.reps }
        : undefined;
    /* A set that was just written is confirmed here too: with a rest of zero the
       screen goes straight back to ready, and the person still needs to see that the
       set landed and to be able to take it back. */
    const last = state.canUndo ? lastWritten(session) : null;
    const readyReceipt = last
        ? {
            target: ex && ex.unit === 'sec'
                ? { kind: 'timed' as const, seconds: last.reps }
                : last.weight <= 0
                    ? { kind: 'bodyweight' as const, reps: last.reps }
                    : { kind: 'weighted' as const, weight: toDisplay(last.weight, unit), reps: last.reps },
            canUndo: state.canUndo,
        }
        : null;
    return {
        ...shared,
        phase: 'ready',
        set,
        previous,
        usingDefaults: state.draft.source === 'settings',
        receipt: readyReceipt,
        primary: ctx.settings.measureSetTime ? 'start' : 'log',
    };
}

/** The swap choices for a row: the same movement pattern, with the equipment the
 *  person has, in the language on screen. */
export function swapChoices(exId: string, settings: Settings, lang: Lang): { id: string; name: string; equipment: string }[] {
    return swapOptions(exId, settings.equipment, settings.level).map((c) => ({
        id: c.id,
        name: c.name[lang],
        equipment: eqLabel(c.eq, lang),
    }));
}

/** A proposal as the screen shows it: what it costs now, and what each exercise
 *  loses. */
export function shorteningView(
    proposal: { beforeMs: number; afterMs: number; drop: { entry: number; sets: number }[]; dropEntries: number[]; sets: number; entries: number; revision: string },
    session: Session,
    lang: Lang,
): FocusShortening {
    const changes: { id: string; name: string; before: string; after: string }[] = [];
    const word = (n: number) => (lang === 'ar' ? `${n} مجموعات` : `${n} sets`);
    const minutes = (ms: number) => Math.max(1, Math.round(ms / 60_000));
    session.entries.forEach((entry, i) => {
        const dropped = proposal.drop.find((d) => d.entry === i);
        const whole = proposal.dropEntries.includes(i);
        if (!dropped && !whole) return;
        const ex = EX_BY_ID[entry.exId];
        const before = entry.sets.length;
        const after = whole ? 0 : Math.max(0, before - (dropped ? dropped.sets : 0));
        changes.push({
            id: String(i),
            name: ex ? ex.name[lang] : entry.exId,
            before: word(before),
            after: after === 0 ? (lang === 'ar' ? 'اتشال' : 'removed') : word(after),
        });
    });
    return {
        /* The id is the proposal the screen drew, down to the session it was drawn
           from: a press on «طبّق» names that proposal, and a proposal from an older
           session is not it. */
        id: `${proposal.revision}|${proposal.sets}:${proposal.entries}:${Math.round(proposal.afterMs)}`,
        estimatedMinutes: minutes(proposal.afterMs),
        changes,
    };
}

/** Kept for the tests: the numbers a draft of a set starts from, in the unit the
 *  screen shows. */
export function displayTarget(draft: SetDraft, mode: SetMode, unit: Unit): FocusTarget {
    return targetOf({ weightKg: draft.weight, reps: draft.reps, bodyweight: draft.bodyweight }, mode, unit);
}
