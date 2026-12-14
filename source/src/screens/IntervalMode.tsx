/* The interval session, mounted from the session screen only where the build turns
 * it on (`FOCUS_MODE`, the preview flavour), exactly like the focus screen: the
 * component and its hook are referenced from here and from nowhere else, so a
 * production build drops the whole graph.
 *
 * The clock on screen is the state's deadline, so this host has two jobs and no
 * third: it settles a phase whose deadline passed, and it re-renders so the number
 * on screen moves. Both are driven from one tick that stops the moment there is no
 * interval session to run.
 *
 * Leaving asks first once a round is behind the person: the round that is running
 * would be cut short, and a session that ran is not something to lose on a slipped
 * thumb. Before the first round there is nothing to lose, and the back arrow leaves.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useDB } from '../lib/store';
import { tr } from '../i18n';
import { IntervalSession } from '../features/workout/interval';
import { useIntervalSession } from '../features/workout/state/useIntervalSession';
import { roundsRun } from '../features/workout/state/interval';

export function IntervalMode({ onExit }: { onExit: () => void }) {
    const { view, send } = useIntervalSession();
    const db = useDB();
    const [, tick] = useState(0);
    const [askExit, setAskExit] = useState(false);
    const settle = useRef(db.settleIntervalNow);
    settle.current = db.settleIntervalNow;
    const lang = db.settings.lang;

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

    /* Rounds behind the person, read the way the screen reads them: in a rest the
       round in play is the one that just finished, and in work the one before it. */
    const done = !view ? 0 : view.phase === 'work' ? Math.max(0, view.round - 1) : view.phase === 'rest' ? view.round : view.phase === 'summary' ? view.summary.rounds : 0;

    const leave = useCallback(() => {
        /* Rounds behind the person, read from the deadlines and not from the last
           painted frame: a round whose counter has just reached zero is a round that
           was run, even while the screen still draws it as the one in play. Leaving
           at the end of the counter therefore keeps it, and leaving inside the first
           round - with nothing run - still throws that session away. */
        const current = db.active;
        const run = current ? roundsRun(current, Date.now()) : done;
        if (run > 0) db.intervalFinish();
        void db.endActive(Date.now());
        onExit();
    }, [db, done, onExit]);
    const exit = useCallback(() => {
        /* Leaving asks when it would cut a session that has already run something: a
           round behind the person and another one in play. A round that has not
           finished yet is not a session to protect, a counter that has already run
           out is a round that finished rather than one being cut, and a summary is
           already the end of a session, so all of those leave straight away. */
        const cutting = !!view && done > 0 && (view.phase === 'work' || view.phase === 'rest') && view.remainingSeconds > 0;
        if (cutting) setAskExit(true);
        else leave();
    }, [done, leave, view]);

    if (!view) return null;
    /* «تم» on the summary ends the session: the round log is already on disk, so the
       only thing left is to close it and leave. Every other command is the screen's. */
    const command = (c: Parameters<typeof send>[0]) => {
        if (c.type === 'finish' && view.phase === 'summary') leave();
        else send(c);
    };
    return <>
        <IntervalSession view={view} send={command} onExit={exit} />
        {askExit ? <div className="lf-sheet-wrap" role="dialog" aria-modal="true" aria-label={tr(lang, 'intervalExitTitle')}>
            <button type="button" className="lf-sheet-scrim" aria-label={tr(lang, 'intervalExitStay')} onClick={() => setAskExit(false)} />
            <div className="lf-sheet" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
                <div className="lf-sheet-head"><strong>{tr(lang, 'intervalExitTitle')}</strong></div>
                <p>{tr(lang, 'intervalExitBody')}</p>
                <div className="lf-actions">
                    <button type="button" onClick={() => setAskExit(false)}>{tr(lang, 'intervalExitStay')}</button>
                    <button type="button" onClick={() => { setAskExit(false); leave(); }}>{tr(lang, 'intervalExitLeave')}</button>
                </div>
            </div>
        </div> : null}
    </>;
}
