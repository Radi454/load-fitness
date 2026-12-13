/* «آخر مرة»: the last completed set of the same exercise and the same kind, from
 * the newest earlier session that has one.
 *
 * Same kind matters: a warmup is compared with the warmups that came before it,
 * never with a work set, and the work sets never inherit a warmup's load. It is
 * offered, never applied on its own: the person taps it.
 */
import type { Session, SetDraft } from '../../../lib/types';
import type { LastTime } from './types';

export function lastCompletedSet(sessions: Session[], exId: string, kind: 'warmup' | 'work'): LastTime {
    const ordered = [...sessions].sort((a, b) => b.at - a.at);
    for (const session of ordered) {
        const entry = session.entries.find((e) => e.exId === exId);
        if (!entry) continue;
        const done = entry.sets.filter((s) => s.done && s.kind === kind);
        if (!done.length) continue;
        const last = done[done.length - 1];
        return { weightKg: last.weight, reps: last.reps, at: session.at, bodyweight: last.weight <= 0 };
    }
    return null;
}

/** The draft «آخر مرة» writes: the same numbers, marked as coming from a past
 *  session so the screen can say so. */
export function draftFromLast(last: NonNullable<LastTime>, target: [number, number]): SetDraft {
    return {
        weight: last.bodyweight ? 0 : last.weightKg,
        reps: last.reps > 0 ? last.reps : target[0],
        rir: 2,
        bodyweight: last.bodyweight,
        source: 'lastSession',
    };
}
