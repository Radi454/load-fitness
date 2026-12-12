/* The coach: a face and five reactions, tied to what the session is doing.
 *
 * The five are the ones Batch 01 rendered (data/gym-bro.ts): hello when a
 * session opens, rest when a rest starts, set-saved when a set's write landed,
 * personal-record when that set beat the best the log had for the exercise, and
 * session-complete when the summary opens.
 *
 * This is decoration, and it is built so it can only ever be decoration:
 *
 * - It holds no session state and calls nothing on the store. Every reaction is
 *   announced by the screen after the thing already happened, so nothing here
 *   can delay a write, refuse a set, or move the clock.
 * - It sits above the fixed action bar and takes no pointer events, so a tap
 *   that lands on it lands on the button underneath.
 * - A reaction holds the screen for 2.6 s. A second one arriving inside 1.6 s
 *   waits its turn instead of cutting the first one off, which is what keeps a
 *   set's confirmation and the rest that follows it from cancelling each other.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { COACH, COACH_AVATAR } from '../../../data/gym-bro';
import type { CoachEvent } from '../../../data/gym-bro';
import type { Lang } from '../../../lib/types';
import { gt } from './i18n';

export type CoachMoment = { event: CoachEvent; at: number };

const KEY: Record<CoachEvent, string> = {
    hello: 'coachHello',
    rest: 'coachRest',
    'set-saved': 'coachSetSaved',
    'personal-record': 'coachRecord',
    'session-complete': 'coachComplete',
};

const SHOW_MS = 2600;
const GAP_MS = 1600;

/** The queue behind the face: one reaction at a time, in the order it happened. */
export function useCoach(): [CoachMoment | null, (event: CoachEvent) => void] {
    const [moment, setMoment] = useState<CoachMoment | null>(null);
    const current = useRef<CoachMoment | null>(null);
    current.current = moment;
    const pending = useRef<CoachEvent | null>(null);

    const say = useCallback((event: CoachEvent) => {
        const at = Date.now();
        const shown = current.current;
        if (shown && at - shown.at < GAP_MS) {
            pending.current = event;
            return;
        }
        setMoment({ event, at });
    }, []);

    /* One timer per moment on screen; when it ends the next one starts. */
    useEffect(() => {
        if (!moment) return;
        const id = window.setTimeout(() => {
            const next = pending.current;
            pending.current = null;
            setMoment(next ? { event: next, at: Date.now() } : null);
        }, SHOW_MS);
        return () => window.clearTimeout(id);
    }, [moment]);

    /* A queued reaction that arrived while nothing was on screen still shows. */
    useEffect(() => {
        if (moment) return;
        const next = pending.current;
        if (!next) return;
        pending.current = null;
        setMoment({ event: next, at: Date.now() });
    });

    return [moment, say];
}

export function CoachReaction({ moment, lang }: { moment: CoachMoment | null; lang: Lang }) {
    if (!moment) return null;
    const art = COACH[moment.event];
    return <div className="gb-coach" data-coach={moment.event} key={moment.at}>
        <img className="gb-coach-av" src={COACH_AVATAR} alt="" loading="lazy" decoding="async" />
        <div className="gb-coach-bub">
            <img className="gb-coach-clip" src={art.demo} alt="" data-gym="coach-clip" />
            <span className="gb-coach-txt">{gt(lang, KEY[moment.event])}</span>
            <span className="gb-coach-draft">{gt(lang, 'draftBadge')}</span>
        </div>
    </div>;
}
