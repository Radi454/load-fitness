/* The interval screen, wired: `{ view, send }`, exactly what `<IntervalSession>`
 * takes.
 *
 * The view the screen draws is the screen lane's own contract
 * (`features/workout/interval/types`): its field names, and its union — a ready
 * screen has no clock, a running one has, and the summary carries the totals. The
 * numbers come from `intervalView`, which reads the stamps in the state; nothing
 * here holds a countdown, which is what makes a locked phone, a reload and an
 * offline hour land on the right round instead of on a clock that stopped.
 *
 * The commands live here and not in the store, so a build with the switch off never
 * loads this module, the interval rules or the round log: production carries none of
 * it. Everything goes through the store's own newest-state writers, so a tap can
 * never write an older session over a newer one.
 */
import { useCallback } from 'react';
import { useDB } from '../../../lib/store';
import {
    editIntervalPlan, finishInterval, intervalView, pauseInterval, resumeInterval, settleInterval,
    skipInterval, startInterval,
} from './interval';
import type { IntervalView as StateView } from './interval';
import type { IntervalCommand, IntervalRound, IntervalView } from '../interval/types';
import type { Active, Lang, IntervalRounds } from '../../../lib/types';

/** The state's own view, in the shape the screen lane's component takes. */
export function toScreenView(v: StateView, lang: Lang): IntervalView {
    const shared = {
        lang,
        title: v.title,
        round: v.round,
        rounds: v.rounds,
        workSeconds: v.workSeconds,
        restSeconds: v.restSeconds,
        busy: v.busy,
        error: v.error ?? undefined,
    };
    if (v.phase === 'ready') return { ...shared, phase: 'ready' };
    if (v.phase === 'summary') {
        const perRound: IntervalRound[] | undefined = v.summary.perRound?.map((r) => ({
            round: r.n,
            workSeconds: r.workSeconds,
            restSeconds: r.restSeconds,
        }));
        return {
            ...shared,
            phase: 'summary',
            summary: {
                rounds: v.summary.rounds,
                totalSeconds: v.summary.totalSeconds,
                workSeconds: v.summary.workSeconds,
                restSeconds: v.summary.restSeconds,
                skipped: v.summary.skipped,
                ...(perRound ? { perRound } : {}),
            },
        };
    }
    return {
        ...shared,
        phase: v.phase,
        remainingSeconds: v.remainingSeconds,
        durationSeconds: v.durationSeconds,
        paused: v.paused,
    };
}

export type IntervalSessionApi = { view: IntervalView | null; send: (command: IntervalCommand) => void };

/** The settle the host runs every beat: walks the phases whose deadlines passed while
 *  the app was not looking. It lives beside the commands so this module owns both. */
export function settleIntervalNow(update: (fn: (a: Active) => Active) => void): void {
    update((a) => settleInterval(a, Date.now()));
}

export function useIntervalSession(): IntervalSessionApi {
    const db = useDB();
    const lang = db.settings.lang;

    /* Not memoized: the view is a function of the clock as well as the state, and a
       cached one would keep the number it was built with. The host's tick re-renders
       this, and the deadline in the state supplies the number. */
    const state = intervalView(db.active, {
        now: Date.now(),
        busy: db.saving,
        error: db.writeError ? (lang === 'ar' ? 'الحصة لم تُحفظ. جرّب تاني.' : 'The session was not saved. Try again.') : null,
    });
    const view = state ? toScreenView(state, lang) : null;

    const send = useCallback((command: IntervalCommand) => {
        switch (command.type) {
            case 'start':
                db.updateActive((a) => startInterval(a, Date.now()));
                return;
            case 'pause':
                db.updateActive((a) => pauseInterval(a, Date.now()));
                return;
            case 'resume':
                db.updateActive((a) => resumeInterval(a, Date.now()));
                return;
            case 'skip':
                /* Flushed, not debounced: a skip in the last quarter second before
                   the tab closes must not be the one tap that is lost. */
                db.updateActive((a) => skipInterval(a, Date.now()));
                return;
            case 'finish':
                db.updateActive((a) => finishInterval(a, Date.now()));
                return;
            case 'editPlan': {
                const plan: Partial<IntervalRounds> = {
                    workSec: command.workSeconds,
                    restSec: command.restSeconds,
                    rounds: command.rounds,
                };
                db.updateActive((a) => editIntervalPlan(a, plan));
                return;
            }
            default:
                /* An unknown command changes nothing: a screen ahead of this build
                   must not be able to move a session it does not understand. */
                return;
        }
    }, [db]);

    return { view, send };
}

