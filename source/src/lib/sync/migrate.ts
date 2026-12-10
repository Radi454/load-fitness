/* Converting the local snapshot into sync records (contract §6).
 *
 * The ids are derived, never generated: the same set converts to the same id on
 * every run and on every device, so re-running the migration cannot create a
 * second copy, and the server's `on conflict (id) do nothing` is a no-op rather
 * than a duplicate. An id is built from what identifies the thing (the session
 * id, the exercise, the moment the set was logged), never from its position in
 * an array, so adding or removing one set does not renumber the others.
 *
 * What converts in the first delivery: finished sessions, their entries, and the
 * sets that were actually logged. What does not, and why:
 * - the open session and its timers: reported in `skipped.openSession`, because
 *   whether it syncs in the first delivery is still an open question
 * - a set that was planned but never logged: it is not history (§2)
 * - cardio, body and check-ins: no table for them yet
 */

import type { Session, Snapshot } from '../types';

export type SessionRow = {
    id: string;
    name: string;
    started_at: number;
    ended_at: number;
    plan_id: string | null;
    plan_day: number | null;
};

export type EntryRow = {
    id: string;
    session_id: string;
    exercise_id: string;
    position: number;
    target_low: number | null;
    target_high: number | null;
    rest: number | null;
    active: number | null;
};

export type SetRow = {
    id: string;
    entry_id: string;
    position: number;
    reps: number;
    weight: number;
    rir: number | null;
    kind: 'warmup' | 'work';
    done: true;
    logged_at: number;
};

export type Migration = {
    sessions: SessionRow[];
    entries: EntryRow[];
    sets: SetRow[];
    skipped: { openSession: boolean; unloggedSets: number; emptyEntries: number; unfinishedSessions: number };
};

const MASK = 0xffffffffffffffffn;
const PRIME = 0x100000001b3n;

/** FNV-1a, 64 bits. Synchronous, no dependency, the same on every device. */
function hash64(text: string): bigint {
    let h = 0xcbf29ce484222325n;
    for (let i = 0; i < text.length; i += 1) {
        h = ((h ^ BigInt(text.charCodeAt(i))) * PRIME) & MASK;
    }
    return h;
}

function hex(value: bigint): string {
    return value.toString(16).padStart(16, '0');
}

/** A UUID shaped id that depends only on its parts, so every device derives the same one. */
export function derivedId(...parts: (string | number)[]): string {
    const key = parts.map((p) => String(p)).join('\u0000');
    const text = hex(hash64(key)) + hex(hash64(`load-sync\u0000${key}`));
    return [
        text.slice(0, 8),
        text.slice(8, 12),
        `8${text.slice(13, 16)}`,
        `8${text.slice(17, 20)}`,
        text.slice(20, 32),
    ].join('-');
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The id a session has on the server. The app names its sessions itself
 * (`s-<time>-<random>`), and the schema keys them by uuid, so an id that is not
 * already a uuid is derived from the app's id: the same session keeps the same
 * server id on every device, and the row is still the one the app made.
 */
export function sessionRowId(appId: string): string {
    return UUID.test(appId) ? appId : derivedId('session', appId);
}

export function migrateSnapshot(snapshot: Snapshot): Migration {
    const sessions: SessionRow[] = [];
    const entries: EntryRow[] = [];
    const sets: SetRow[] = [];
    let unloggedSets = 0;
    let emptyEntries = 0;
    let unfinishedSessions = 0;

    for (const session of snapshot.sessions) {
        if (typeof session.end !== 'number') {
            unfinishedSessions += 1;
            continue;
        }
        const rowId = sessionRowId(session.id);
        sessions.push({
            id: rowId,
            name: session.name,
            started_at: session.at,
            ended_at: session.end,
            plan_id: session.planId ?? null,
            plan_day: session.planDay ?? null,
        });

        const sameExercise = new Map<string, number>();
        session.entries.forEach((entry, entryIndex) => {
            const ordinal = sameExercise.get(entry.exId) ?? 0;
            sameExercise.set(entry.exId, ordinal + 1);
            const entryId = derivedId('entry', session.id, entry.exId, ordinal);

            const logged = entry.sets.filter((s) => s.done).length;
            unloggedSets += entry.sets.length - logged;
            if (!logged) {
                emptyEntries += 1;
                return;
            }

            entries.push({
                id: entryId,
                session_id: rowId,
                exercise_id: entry.exId,
                position: entryIndex,
                target_low: entry.target ? entry.target[0] : null,
                target_high: entry.target ? entry.target[1] : null,
                rest: entry.rest ?? null,
                active: entry.active ?? null,
            });

            const sameMoment = new Map<number, number>();
            entry.sets.forEach((set, setIndex) => {
                if (!set.done) return;
                const seen = sameMoment.get(set.at) ?? 0;
                sameMoment.set(set.at, seen + 1);
                sets.push({
                    id: derivedId('set', entryId, set.at, seen),
                    entry_id: entryId,
                    position: setIndex,
                    reps: set.reps,
                    weight: set.weight,
                    rir: set.rir ?? null,
                    kind: set.kind === 'warmup' ? 'warmup' : 'work',
                    done: true,
                    logged_at: set.at,
                });
            });
        });
    }

    return {
        sessions,
        entries,
        sets,
        skipped: { openSession: snapshot.active !== null, unloggedSets, emptyEntries, unfinishedSessions },
    };
}

/** True for a session that is history: it has an end time. */
export function isFinished(session: Session): boolean {
    return typeof session.end === 'number';
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The single stored calorie goal becomes one effective-dated goal (decided 10
 * December 2026). The current build keeps a bare number with no date on it, so it
 * takes effect from the earliest day the log has, which leaves every logged day
 * with the goal it was logged against. With an empty log it takes effect today.
 * A day in the future (a clock that is wrong) is pulled back to today.
 */
export function goalRow(
    targetKcal: number | null | undefined,
    firstLoggedDay: string | null,
    today: string,
): { effective_date: string; kcal: number } | null {
    if (typeof targetKcal !== 'number' || !Number.isFinite(targetKcal)) return null;
    const day = firstLoggedDay && DAY.test(firstLoggedDay) && firstLoggedDay <= today ? firstLoggedDay : today;
    return { effective_date: day, kcal: Math.round(targetKcal) };
}
