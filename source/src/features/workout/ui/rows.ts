/* The session's own list of exercises, as rows the screen can draw. */
import type { Lang, Session } from '../../../lib/types';
import { EX_BY_ID } from '../../../data/exercises';
import type { GymPlanRow } from './types';

export function buildRows(session: Session, current: number, lang: Lang): GymPlanRow[] {
    return session.entries.map((e, i) => {
        const ex = EX_BY_ID[e.exId];
        return {
            entryIndex: i,
            name: ex ? ex.name[lang] : e.exId,
            current: i === current,
            sets: e.sets.map((s) => ({ reps: s.done ? s.reps : 0, done: s.done, warmup: s.kind === 'warmup' })),
        };
    });
}

export function nextExerciseName(session: Session, ex: number, lang: Lang): string | null {
    for (let i = ex + 1; i < session.entries.length; i += 1) {
        const entry = session.entries[i];
        if (entry.sets.every((s) => s.done)) continue;
        const e = EX_BY_ID[entry.exId];
        return e ? e.name[lang] : entry.exId;
    }
    return null;
}
