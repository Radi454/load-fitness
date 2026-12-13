/* What the session looks like right now: the stage, the mode of the set, the one
 * clock, and the one action.
 *
 * Every function here is pure and takes `now`. Nothing counts. A clock is
 * derived from a stamp the state keeps, which is why a locked screen comes back
 * to the same second and why no number can drift from what will be logged.
 */
import type { Active, Exercise, SetDraft } from '../../../lib/types';
import { seedDraft } from '../../../lib/session-state';
import type { SessionView } from '../../../lib/session-state';
import type { Clock, Field, PrimaryId, SetMode } from './types';

/** A set's mode comes from the movement, not from the screen: a hold or a carry
 *  is measured in seconds, a movement whose own load is the body asks for reps
 *  only, and everything else asks for a weight and reps. */
export function setModeOf(exercise: Exercise | undefined, bodyweight: boolean): SetMode {
    if (exercise && exercise.unit === 'sec') return 'time';
    if (bodyweight) return 'bodyweight';
    /* A movement whose own load is the body starts as a bodyweight set; the person
       can still put a load on it (a weighted pull-up) by typing one. */
    if (exercise && exercise.eq === 'bodyweight') return 'bodyweight';
    return 'weight';
}

/** The inputs that mode shows, in the order the screen draws them. */
export function fieldsOf(mode: SetMode): Field[] {
    if (mode === 'time') return ['duration'];
    if (mode === 'bodyweight') return ['reps'];
    return ['weight', 'reps'];
}

/** The one clock on screen.
 *
 *  A rest counts down to `endsAt`. A timed set counts down to `setEndsAt`. A rep
 *  set counts up from `setStartedAt`. A set that is being confirmed shows the
 *  duration that was fixed, stopped, so the number on screen is the number the
 *  log will keep.
 */
export function clockOf(a: Active, v: SessionView): Clock | null {
    if (v.stage === 'summary') return null;

    if (v.stage === 'rest') {
        const totalSec = Math.max(1, Math.ceil(v.restTotalMs / 1000));
        const left = Math.ceil(v.restRemainingMs / 1000);
        return {
            source: 'rest',
            mode: 'down',
            seconds: left,
            totalSec,
            fraction: Math.min(1, Math.max(0, 1 - left / totalSec)),
            expired: v.restExpired,
            paused: false,
        };
    }

    if (v.phase === 'confirm') {
        const sec = Math.floor((v.elapsedSetMs ?? 0) / 1000);
        const target = a.setEndsAt !== null && a.setEndsAt !== undefined && a.setStartedAt !== null && a.setStartedAt !== undefined
            ? Math.ceil((a.setEndsAt - a.setStartedAt) / 1000)
            : 0;
        return {
            source: 'set',
            mode: 'up',
            seconds: sec,
            totalSec: target,
            fraction: target > 0 ? Math.min(1, sec / target) : 0,
            expired: false,
            paused: true,
        };
    }

    if (v.stage === 'work') {
        if (a.setEndsAt !== null && a.setEndsAt !== undefined && a.setStartedAt !== null && a.setStartedAt !== undefined) {
            const totalSec = Math.max(1, Math.ceil((a.setEndsAt - a.setStartedAt) / 1000));
            const left = Math.ceil(v.setRemainingMs / 1000);
            return {
                source: 'set',
                mode: 'down',
                seconds: left,
                totalSec,
                fraction: Math.min(1, Math.max(0, 1 - left / totalSec)),
                expired: v.setExpired,
                paused: v.paused,
            };
        }
        return {
            source: 'set',
            mode: 'up',
            seconds: Math.floor((v.elapsedSetMs ?? 0) / 1000),
            totalSec: 0,
            fraction: 0,
            expired: false,
            paused: v.paused,
        };
    }

    return null;
}

/** The one action for this stage. The screen turns the id into its own words. */
export function primaryOf(
    v: SessionView,
    opts: { allDone: boolean; measured: boolean; anyDone: boolean },
): PrimaryId | null {
    if (v.stage === 'summary') return 'finishSession';
    if (v.phase === 'confirm') return 'confirmSet';
    if (v.stage === 'rest') return 'skipRest';
    if (v.stage === 'work') return opts.measured ? 'finishSet' : 'log';
    if (opts.allDone) return 'openSummary';
    if (!opts.measured) return 'log';
    return opts.anyDone ? 'startNext' : 'start';
}

/** The numbers a set starts from, by mode.
 *
 *  A timed set's number is seconds, and its first-time default is the bottom of
 *  the movement's own target rather than the rep default in settings. A
 *  bodyweight set carries no load. Everything else follows the state lane's one
 *  seeding rule: the draft, then the last work set today, then the settings.
 */
export function seedFor(input: {
    draft?: SetDraft | null;
    kind: 'warmup' | 'work';
    mode: SetMode;
    lastSetInSession?: { weightKg: number; reps: number; rir?: number } | null;
    settings: { defaultWeight: number; defaultReps: number };
    target: [number, number];
}): SetDraft {
    const { draft, kind, mode, lastSetInSession, settings, target } = input;
    if (draft) return { ...draft, source: 'draft' };

    if (mode === 'time') {
        const secs = lastSetInSession && lastSetInSession.reps > 0 ? lastSetInSession.reps : target[0];
        return { weight: 0, reps: Math.max(1, Math.round(secs)), rir: 2, bodyweight: false, source: lastSetInSession ? 'lastSet' : 'settings' };
    }

    const seeded = seedDraft({
        draft: null,
        kind,
        lastSetInSession: lastSetInSession ? { weight: lastSetInSession.weightKg, reps: lastSetInSession.reps, rir: lastSetInSession.rir } : null,
        settings,
        target,
    });
    if (mode === 'bodyweight') return { ...seeded, weight: 0, bodyweight: true };
    return { ...seeded, bodyweight: false };
}
