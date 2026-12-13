/* The focus screen, mounted from the session screen only where the build turns it
 * on (`FOCUS_MODE`, the preview flavour). It lives in its own module so a build
 * with the switch off drops this whole graph: the hook, the adapter and the
 * component are referenced from here and from nowhere else.
 */
import { useEffect, useRef, useState } from 'react';
import { Btn, Sheet } from '../ui';
import { useDB } from '../lib/store';
import { beep, buzz } from '../lib/logic';
import { tr } from '../i18n';
import { FocusSession } from '../features/workout/focus';
import { useFocusSession } from '../features/workout/state';
import type { FocusCommand } from '../features/workout/focus';
import { restEnded } from '../features/workout/state/alerts';

/* The focus screen, mounted only where the build turns it on. It lives in its own
   component so the switch can keep its whole module graph out of a build that has
   it off: the hook, the adapter and the component are referenced from here alone. */
export function FocusMode({ onExit }: { onExit: () => void }) {
    const { view, send } = useFocusSession();
    const db = useDB();
    const [confirmExit, setConfirmExit] = useState(false);
    const announced = useRef('');
    const lang = db.settings.lang;

    /* The rest's own end, once: the sound and the buzz the person turned on, and
       the notification where the device supports it. The alert is keyed by the
       rest's deadline, so one rest rings once and a new rest rings again. */
    const restDone = !!view && view.phase === 'rest' && view.remainingSeconds <= 0;
    const endsAt = db.active?.endsAt ?? null;
    useEffect(() => {
        if (!restDone || endsAt === null) return;
        const key = String(endsAt);
        if (announced.current === key) return;
        announced.current = key;
        restEnded(
            { sound: db.settings.sound, vibrate: db.settings.vibrate, restAlert: db.settings.restAlert },
            {
                beep: () => beep('rest', true),
                buzz: () => buzz(true, [90, 60, 90]),
                notify: () => {
                    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
                    try { new Notification(tr(lang, 'restOver')); } catch { /* a notification that cannot be shown must not break the rest */ }
                },
            },
        );
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [restDone, endsAt]);

    /* The screen stays awake for the whole focus session where the person asked for
       it and the device allows it. The lock is dropped by the browser when the tab
       is hidden, so it is taken again when the tab comes back, and released on exit. */
    useEffect(() => {
        if (!db.settings.keepAwake) return;
        const nav = navigator as Navigator & { wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> } };
        if (!nav.wakeLock) return;
        let sentinel: { release: () => Promise<void> } | null = null;
        let stopped = false;
        const acquire = () => {
            nav.wakeLock!.request('screen').then((s) => {
                if (stopped) { void s.release(); return; }
                sentinel = s;
            }).catch(() => { /* refused: the screen is a convenience, never a blocker */ });
        };
        acquire();
        const onVis = () => { if (document.visibilityState === 'visible' && !stopped) acquire(); };
        document.addEventListener('visibilitychange', onVis);
        return () => {
            stopped = true;
            document.removeEventListener('visibilitychange', onVis);
            if (sentinel) void sentinel.release().catch(() => undefined);
        };
    }, [db.settings.keepAwake]);

    if (!view) return null;
    /* Leaving focus mode never throws anything away: the session stays exactly as it
       is and the session screen shows it again. It asks first only when there is
       something logged, because a tap that leaves mid-set should be a decision. */
    const logged = !!db.active && db.active.session.entries.some((e) => e.sets.some((s) => s.done));
    const leave = () => { if (logged) setConfirmExit(true); else onExit(); };
    const command = (cmd: FocusCommand) => { if (cmd.type === 'exit') leave(); else send(cmd); };
    return <>
        <FocusSession view={view} send={command} />
        <Sheet open={confirmExit} onClose={() => setConfirmExit(false)} title={tr(lang, 'focusExitTitle')}>
            <p className="ld-p">{tr(lang, 'focusExitBody')}</p>
            <div className="ld-inline">
                <Btn onClick={() => setConfirmExit(false)}>{tr(lang, 'focusExitStay')}</Btn>
                <Btn variant="primary" onClick={() => { setConfirmExit(false); onExit(); }}>{tr(lang, 'focusExitLeave')}</Btn>
            </div>
        </Sheet>
    </>;
}
