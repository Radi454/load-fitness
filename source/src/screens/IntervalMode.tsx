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
import { intervalView, roundsRun, settleInterval } from '../features/workout/state/interval';

export function IntervalMode({ onExit }: { onExit: () => void }) {
    const { view, send } = useIntervalSession();
    const db = useDB();
    const [, tick] = useState(0);
    const [askExit, setAskExit] = useState(false);
    /* One close at a time: a second press while the first is being written must not
       close a session that is already closing. */
    const leaving = useRef(false);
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

    const leave = useCallback(async () => {
        if (leaving.current) return;
        leaving.current = true;
        try {
            const now = Date.now();
            const current = db.active;
            /* The rounds the deadlines say were run, not the ones the last frame drew:
               a counter that ran out a moment ago is a round that finished, and it is
               saved with the session instead of being thrown away with it. */
            if (current && roundsRun(current, now) > 0) db.intervalFinish();
            /* One write, and the screen only goes once it is on disk. A refused close
               leaves the session open and the summary on screen with its notice; the
               same press is the retry, so a person who taps again writes once more and
               is never sent to a Today card for a session that was not closed. */
            const closed = await db.endActive(Date.now());
            if (closed) onExit();
        } finally {
            leaving.current = false;
        }
    }, [db, onExit]);
    const exit = useCallback(() => {
        /* The press is read against the state at the press, not against the last
           frame: the tick repaints every half second, and a counter that ran out in
           between has already moved the session on. A round that finished there is a
           round to protect, so leaving asks; before any round there is nothing to
           protect, and a session that has already ended is not cut by leaving. */
        const now = Date.now();
        const current = db.active;
        const settled = current ? intervalView(settleInterval(current, now), { now }) : null;
        const run = current ? roundsRun(current, now) : 0;
        const live = settled?.phase === 'work' || settled?.phase === 'rest';
        const cutting = run > 0 && live && (settled?.remainingSeconds ?? 0) > 0;
        if (cutting) setAskExit(true);
        else void leave();
    }, [db, leave]);

    if (!view) return null;
    /* «تم» on the summary ends the session: the round log is already on disk, so the
       only thing left is to close it and leave. Every other command is the screen's. */
    const command = (c: Parameters<typeof send>[0]) => {
        if (c.type === 'finish' && view.phase === 'summary') void leave();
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
                    <button type="button" onClick={() => { setAskExit(false); void leave(); }}>{tr(lang, 'intervalExitLeave')}</button>
                </div>
            </div>
        </div> : null}
    </>;
}
