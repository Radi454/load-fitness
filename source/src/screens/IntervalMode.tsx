/* The interval session, mounted from the session screen only where the build turns
 * it on (`FOCUS_MODE`, the preview flavour), exactly like the focus screen: the
 * component and its hook are referenced from here and from nowhere else, so a
 * production build drops the whole graph.
 *
 * Leaving is this host's callback, not a command: an interval round writes nothing
 * to the resistance log, so there is nothing to confirm. Exiting ends the session
 * where it stands — the rounds that ran are kept in the log, and a session with no
 * round is not stored at all.
 *
 * The clock on screen is the state's deadline, so this host has two jobs and no
 * third: it settles a phase whose deadline passed, and it re-renders so the number
 * on screen moves. Both are driven from one tick that stops the moment there is no
 * interval session to run.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useDB } from '../lib/store';
import { IntervalSession } from '../features/workout/interval';
import { useIntervalSession } from '../features/workout/state';

export function IntervalMode({ onExit }: { onExit: () => void }) {
    const { view, send } = useIntervalSession();
    const db = useDB();
    const [, tick] = useState(0);
    const settle = useRef(db.settleIntervalNow);
    settle.current = db.settleIntervalNow;

    /* A reload, a tab that comes back, a phone that was locked: the first thing that
       happens is the settle, before the screen is painted, so the phase drawn is the
       phase the stamps say and never a phase that already ended. */
    useLayoutEffect(() => {
        settle.current();
    }, []);

    const running = !!view && view.phase !== 'summary';
    useEffect(() => {
        if (!running) return;
        const beat = () => {
            settle.current();
            tick((n) => n + 1);
        };
        /* Half a second: the number on screen is whole seconds, and a phase's end is
           settled within one beat of its deadline. */
        const id = window.setInterval(beat, 500);
        const onVisible = () => { if (document.visibilityState === 'visible') beat(); };
        document.addEventListener('visibilitychange', onVisible);
        window.addEventListener('focus', onVisible);
        return () => {
            window.clearInterval(id);
            document.removeEventListener('visibilitychange', onVisible);
            window.removeEventListener('focus', onVisible);
        };
    }, [running]);

    const exit = useCallback(() => {
        db.intervalFinish();
        void db.endActive(Date.now());
        onExit();
    }, [db, onExit]);

    if (!view) return null;
    return <IntervalSession view={view} send={send} onExit={exit} />;
}
