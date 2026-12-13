/* The interval screen, wired: `{ view, send }`, the same shape `<FocusSession>`
 * takes on the weights lane.
 *
 * Every command is applied to the newest state inside the store, so a tap can never
 * write an older session over a newer one, and the view is derived from the stamps
 * the commands leave behind. Nothing here holds a countdown: `remainingSeconds` is
 * read from the stored deadline, which is what makes a locked phone, a reload or an
 * offline hour land on the right round instead of on a clock that stopped.
 */
import { useCallback, useMemo } from 'react';
import { useDB } from '../../../lib/store';
import { intervalView } from './interval';
import type { IntervalView } from './interval';
import type { IntervalRounds } from '../../../lib/types';

/** The commands the interval screen may send. `exit` is the host's business: the
 *  screen hands it to the `onExit` callback it is given, exactly as the weights
 *  screen does, so leaving never travels as a command. */
export type IntervalCommand =
    | { type: 'start' }
    | { type: 'pause' }
    | { type: 'resume' }
    | { type: 'skip' }
    | { type: 'finish' }
    | { type: 'editPlan'; plan: Partial<IntervalRounds> };

export type IntervalSessionApi = { view: IntervalView | null; send: (command: IntervalCommand) => void };

export function useIntervalSession(): IntervalSessionApi {
    const db = useDB();
    const lang = db.settings.lang;

    const view = useMemo(() => intervalView(db.active, {
        now: Date.now(),
        busy: db.saving,
        error: db.writeError ? (lang === 'ar' ? 'الحصة لم تُحفظ. جرّب تاني.' : 'The session was not saved. Try again.') : null,
    }), [db.active, db.saving, db.writeError, lang]);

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
                db.intervalSkip();
                return;
            case 'finish':
                db.intervalFinish();
                return;
            case 'editPlan':
                db.intervalEditPlan(command.plan);
                return;
            default:
                /* An unknown command changes nothing: a screen ahead of this build
                   must not be able to move a session it does not understand. */
                return;
        }
    }, [db]);

    return { view, send };
}
