/* The interval screen, wired: `{ view, send }`, exactly what `<IntervalSession>`
 * takes.
 *
 * The view the screen draws is the screen lane's own contract
 * (`features/workout/interval/types`): its field names, and its union — a ready
 * screen has no clock, a running one has, and the summary carries the totals. The
 * numbers come from `intervalView`, which reads the stamps in the state; nothing
 * here holds a countdown, which is what makes a locked phone, a reload and an
 * offline hour land on the right round instead of on a clock that stopped.
 */
import { useCallback } from 'react';
import { useDB } from '../../../lib/store';
import { intervalView, stampOf } from './interval';
import type { IntervalView as StateView } from './interval';
import type { IntervalCommand, IntervalRound, IntervalView } from '../interval/types';
import type { Lang, IntervalRounds } from '../../../lib/types';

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
    /* The phase this render drew. «تخطّي» and «إنهاء» carry it back, so a press that
       lands after the counter ran out - before the tick has redrawn the screen - is
       refused instead of being applied to the phase that followed. */
    const drawn = db.active ? stampOf(db.active) : undefined;

    const send = useCallback((command: IntervalCommand) => {
        switch (command.type) {
            case 'start':
                db.intervalStart();
                return;
            case 'pause':
                db.intervalPause();
                return;
            case 'resume':
                db.intervalResume();
                return;
            case 'skip':
                db.intervalSkip(drawn);
                return;
            case 'finish':
                db.intervalFinish(drawn);
                return;
            case 'editPlan': {
                const plan: Partial<IntervalRounds> = {
                    workSec: command.workSeconds,
                    restSec: command.restSeconds,
                    rounds: command.rounds,
                };
                db.intervalEditPlan(plan);
                return;
            }
            default:
                /* An unknown command changes nothing: a screen ahead of this build
                   must not be able to move a session it does not understand. */
                return;
        }
    }, [db, drawn]);

    return { view, send };
}
