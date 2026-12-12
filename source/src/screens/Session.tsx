import { useEffect, useRef, useState } from 'react';
import { Btn, Card, Figure, Sheet } from '../ui';
import { useDB } from '../lib/store';
import { EX_BY_ID } from '../data/exercises';
import { beep, buzz, toKg } from '../lib/logic';
import { lastPerformance, swapOptions } from '../lib/plan';
import { draftFromLastSession, seedDraft } from '../lib/session-state';
import type { Active, Session, SetDraft } from '../lib/types';
import type { ShellProps } from '../App';
import { ExerciseCard, gLabel, useTick } from './shared';
import { GymSession, buildView, gt, lastWorkSetInSession } from '../features/workout/ui';
import type { GymDraftPatch } from '../features/workout/ui';
import { CoachReaction, useCoach } from '../features/workout/ui/Coach';

/* The running session, gym mode. The screen itself lives in
 * features/workout/ui; this file owns what it talks to: the state lane's
 * transitions, the save queue behind them, the swap and info sheets, and the
 * sounds. Every number the screen shows is derived from a stamp in `active` or
 * from the one clock this file keeps for a set nobody started yet. */

/** The set's own clock, as the screen shows it.
 *
 *  Measured mode keeps its stamp in the state (`setStartedAt`), and the fast path
 *  has no stamp at all: there, the set starts when it is put in front of the
 *  person. One clock here covers both, so the count-up on screen is the number
 *  the save writes, and a pause is a pause on that same number. */
type SetClock = { key: string; start: number; offset: number; pausedAt: number | null };

/* The best working set this exercise already has in the log, as weight × reps.
   Read before a set is written, so a personal record compares the set with what
   came before it rather than with itself. Warm-ups and bodyweight sets do not
   count: neither is a number to beat. */
function bestVolumeBefore(sessions: Session[], exId: string): number {
    let best = 0;
    for (const s of sessions) {
        for (const e of s.entries) {
            if (e.exId !== exId) continue;
            for (const st of e.sets) {
                if (!st.done || st.kind === 'warmup' || st.weight <= 0) continue;
                best = Math.max(best, st.weight * st.reps);
            }
        }
    }
    return best;
}

export function SessionScreen({ t, lang, go }: ShellProps) {
    const db = useDB();
    const a = db.active;
    useTick(400);
    const [swapOpen, setSwapOpen] = useState(false);
    const [summary, setSummary] = useState(false);
    /* The coach's face and its five reactions. It is told what already happened
       and touches nothing: the queue lives in the component, not in the state. */
    const [coach, coachSay] = useCoach();
    const [saved, setSaved] = useState<{ text: string; undo: string; draft: SetDraft } | null>(null);
    const savedTimer = useRef<number | null>(null);
    const [saving, setSaving] = useState(false);
    const finishing = useRef(false);
    const busy = useRef(false);
    /* A set's write is unresolved, here or from another screen: no second set. */
    const pending = saving || db.saving;
    const announced = useRef<string>('');
    const seeded = useRef<string>('');
    const now = Date.now();

    const measured = !!db.settings.measureSetTime;

    /* One clock per set. The key names the set, so a save, an undo, a skip or a
       swap hands the screen a new one without any of them having to reset it. */
    const clockKey = a ? `${a.session.id}:${a.ex}:${a.set}` : '';
    const clock = useRef<SetClock>({ key: '', start: 0, offset: 0, pausedAt: null });
    if (a && clock.current.key !== clockKey) {
        clock.current = { key: clockKey, start: a.setStartedAt ?? Date.now(), offset: 0, pausedAt: null };
    }
    const ck = clock.current;
    const startMs = ck.start + ck.offset;
    /* Paused is a fact in the state, not a flag in this component: a paused clock
       that kept counting after a reopen would claim a duration nobody spent. */
    const pausedAt = a?.setPausedAt ?? null;
    const seconds = a ? Math.max(0, Math.floor(((pausedAt ?? now) - startMs) / 1000)) : 0;

    const showSaved = (draft: SetDraft, text: string) => {
        setSaved({ text, undo: gt(lang, 'undo'), draft });
        if (savedTimer.current !== null) window.clearTimeout(savedTimer.current);
        savedTimer.current = window.setTimeout(() => { savedTimer.current = null; setSaved(null); }, 9000);
    };
    const clearSaved = () => {
        if (savedTimer.current !== null) { window.clearTimeout(savedTimer.current); savedTimer.current = null; }
        setSaved(null);
    };
    useEffect(() => () => {
        if (savedTimer.current !== null) window.clearTimeout(savedTimer.current);
    }, []);

    const entry = a ? a.session.entries[a.ex] : undefined;
    const ex = entry ? EX_BY_ID[entry.exId] : undefined;
    const set = entry && a ? entry.sets[a.set] : undefined;
    const kind = set ? set.kind : 'work';

    const view = a && entry ? buildView({
        lang,
        unit: db.settings.unit,
        active: a,
        entry,
        exercise: ex,
        last: (() => {
            const last = lastPerformance(db.sessions, entry.exId, kind, entry.sets.slice(0, a.set).filter((s) => s.kind === 'work').length);
            return last ? { weight: last.weight, reps: last.reps, bodyweight: last.weight <= 0 } : null;
        })(),
        settings: db.settings,
        now,
        saving: pending,
        groupLabel: ex ? gLabel(ex.group, lang) : '',
        history: db.sessions,
        /* A clock with nothing to measure is not a clock: in measured mode the set
           has not started until it has a stamp, so the pause is not offered. */
        setClock: { seconds, running: measured ? a.setStartedAt != null : true, paused: pausedAt !== null },
    }) : null;

    /* The numbers for the set the person is on: the stored draft if they already
       chose, otherwise the state lane's rule (last set today, then settings). */
    const seedKey = a && set ? `${a.session.id}:${a.ex}:${a.set}` : '';
    useEffect(() => {
        if (!a || !entry || !set) return;
        if (seeded.current === seedKey) return;
        seeded.current = seedKey;
        if (a.draft) return;
        db.setDraft(seedDraft({
            draft: null,
            kind: set.kind === 'warmup' ? 'warmup' : 'work',
            lastSetInSession: lastWorkSetInSession(entry, a.set),
            settings: { defaultWeight: db.settings.defaultWeight, defaultReps: db.settings.defaultReps },
            target: entry.target,
        }));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [seedKey]);

    /* A rest whose deadline passed while the tab was locked is settled once, so
       the rest taken stops at the deadline instead of growing. */
    useEffect(() => {
        if (view && view.clock && view.clock.mode === 'down' && view.clock.expired) db.settleRest();
    });

    /* One alert per rest that ends: the sound and buzz the app already had, and
       the notification the person asked for, where the device supports it. */
    useEffect(() => {
        if (!a || !view || !view.clock || view.clock.mode !== 'down' || !view.clock.expired) return;
        const key = `${a.endsAt}:${a.phase}`;
        if (announced.current === key) return;
        announced.current = key;
        beep('rest', db.settings.sound);
        buzz(db.settings.vibrate, [90, 60, 90]);
        if (db.settings.restAlert && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
            try {
                new Notification(gt(lang, 'restOver'), { body: view.exerciseName });
            } catch { /* a notification that cannot be shown must not break the rest */ }
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [view && view.clock ? view.clock.value : null]);

    /* The coach says hello once per session, and only to a session that has not
       logged anything yet: reopening a half-done workout is not an opening. */
    const greeted = useRef('');
    useEffect(() => {
        if (!a) return;
        if (greeted.current === a.session.id) return;
        greeted.current = a.session.id;
        if (a.session.entries.every((e) => e.sets.every((s) => !s.done))) coachSay('hello');
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [a ? a.session.id : '']);

    /* A rest the person was already in when the screen opened says nothing; a
       rest that starts while they are on the screen is the event. */
    const phaseWas = useRef<string>('');
    useEffect(() => {
        const phase = a ? a.phase : '';
        const was = phaseWas.current;
        phaseWas.current = phase;
        if (phase === 'rest' && was && was !== 'rest') coachSay('rest');
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [a ? a.phase : '']);

    /* Keep the screen awake for the whole session, where the device allows it and
       the person turned it on. The lock is dropped by the browser when the tab is
       hidden, so it is taken again when the tab comes back. */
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

    if (!a || !entry || !view) {
        return <Card>
            <div className="ld-card-h">{t('noData')}</div>
            <p className="ld-p">{t('emptyWorkout')}</p>
            <Btn variant="primary" size="lg" full onClick={() => go('today')}>{t('back')}</Btn>
        </Card>;
    }

    const announceSaved = (draft: SetDraft) => {
        /* Only claim the set is saved when it reached the device. The fallback
           store keeps it for this tab, and the confirmation has to say so. */
        showSaved(draft, gt(lang, db.backend === 'device' ? 'saved' : 'savedTemp'));
        beep('set', db.settings.sound);
        buzz(db.settings.vibrate, 40);
    };

    const draftPatch = (patch: GymDraftPatch) => {
        clearSaved();
        const stored = a.draft ?? seedDraft({
            draft: null, kind,
            lastSetInSession: lastWorkSetInSession(entry, a.set),
            settings: { defaultWeight: db.settings.defaultWeight, defaultReps: db.settings.defaultReps },
            target: entry.target,
        });
        const bodyweight = patch.bodyweight ?? (patch.weight !== undefined ? false : stored.bodyweight);
        db.setDraft({
            weight: bodyweight ? 0 : patch.weight !== undefined ? toKg(patch.weight, db.settings.unit) : stored.weight,
            reps: patch.reps ?? stored.reps,
            rir: stored.rir,
            bodyweight,
            source: 'draft',
        });
    };

    const setNumbers = () => {
        const draft = a.draft ?? seedDraft({
            draft: null, kind,
            lastSetInSession: lastWorkSetInSession(entry, a.set),
            settings: { defaultWeight: db.settings.defaultWeight, defaultReps: db.settings.defaultReps },
            target: entry.target,
        });
        return { weight: draft.bodyweight ? 0 : draft.weight, reps: draft.reps, bodyweight: draft.bodyweight };
    };

    /* Confirm and the timed fast save both resolve only once the bytes are on
       disk, so the confirmation is a promise that was kept. A refusal leaves the
       set out of the state and the same button live for a retry. */
    const writeSet = async (how: 'measured' | 'fast') => {
        if (busy.current || pending) return;
        busy.current = true;
        setSaving(true);
        try {
            const numbers = setNumbers();
            /* Read before the write: the comparison a personal record makes is
               with the log as it stood when the set was performed. */
            const before = bestVolumeBefore(db.sessions, entry.exId);
            /* Measured mode writes the stamps the screen showed. The fast path
               writes none: the setting says the set timer is off, so the set reads
               «غير مقاس» and the summary never totals a time for it. */
            const result = how === 'measured'
                ? await db.confirmSet(numbers)
                : await db.saveSetFast(numbers);
            if (!result.ok) return;
            const draft: SetDraft = { weight: numbers.weight, reps: numbers.reps, rir: a.draft?.rir ?? 2, bodyweight: numbers.bodyweight, source: 'draft' };
            announceSaved(draft);
            /* The coach answers after the write landed, never before it: a face
               that congratulates a set the store refused is a lie on screen. */
            const volume = numbers.weight * numbers.reps;
            if (kind !== 'warmup' && numbers.weight > 0 && before > 0 && volume > before) coachSay('personal-record');
            else coachSay('set-saved');
        } finally {
            busy.current = false;
            setSaving(false);
        }
    };

    /* Opening the numbers is the session's completion moment, so the coach
       answers it there, before anything is written. */
    const openSummary = () => { setSummary(true); coachSay('session-complete'); };

    const finish = async () => {
        /* Finish waits for the set whose write is unresolved, then closes the
           session from the newest state: one write with the log entry, the plan's
           next day and the cleared session. */
        if (finishing.current) return;
        finishing.current = true;
        setSaving(true);
        try {
            clearSaved();
            if (!(await db.endActive(Date.now()))) {
                setSummary(false);
                return;
            }
            go('progress');
        } finally {
            finishing.current = false;
            setSaving(false);
        }
    };

    const discard = () => {
        db.setActive(null);
        go('today');
    };

    const skipExercise = () => {
        const nx = a.ex + 1;
        if (nx >= a.session.entries.length) { openSummary(); return; }
        seeded.current = '';
        clearSaved();
        db.updateActive((cur) => ({
            ...cur, ex: nx, set: 0, phase: 'ready', endsAt: null, restStartedAt: null,
            restingEx: null, restingSet: null, pausedLeft: null, draft: null,
        } as Active));
    };

    const openSet = (i: number) => {
        seeded.current = '';
        clearSaved();
        db.updateActive((cur) => ({
            ...cur, ex: i, set: 0, phase: 'ready', endsAt: null, restStartedAt: null,
            restingEx: null, restingSet: null, pausedLeft: null, draft: null,
        } as Active));
    };

    const doSwap = (exId: string) => {
        const newEx = EX_BY_ID[exId];
        if (!newEx) return;
        seeded.current = '';
        clearSaved();
        setSwapOpen(false);
        db.updateActive((cur) => {
            const curEntry = cur.session.entries[cur.ex];
            if (!curEntry) return cur;
            const doneCount = curEntry.sets.filter((s) => s.done).length;
            let entries = [...cur.session.entries];
            let targetEx = cur.ex;
            if (doneCount > 0) {
                const doneSets = curEntry.sets.filter((s) => s.done);
                const remainingSets = Math.max(1, curEntry.sets.length - doneCount);
                const kept = { ...curEntry, sets: doneSets };
                const fresh = {
                    exId, target: newEx.reps, rest: newEx.rest, active: curEntry.active,
                    sets: Array.from({ length: remainingSets }, () => ({ reps: newEx.reps[0], weight: 0, rir: 2, at: 0, done: false, kind: 'work' as const })),
                };
                entries = [...entries.slice(0, cur.ex), kept, fresh, ...entries.slice(cur.ex + 1)];
                targetEx = cur.ex + 1;
            } else {
                entries = entries.map((e, i) => i === cur.ex ? { ...e, exId, target: newEx.reps, rest: newEx.rest, sets: e.sets.map((s) => ({ ...s, reps: newEx.reps[0], weight: 0 })) } : e);
            }
            return {
                ...cur, session: { ...cur.session, entries }, ex: targetEx, set: 0, phase: 'ready',
                endsAt: null, restStartedAt: null, restingEx: null, restingSet: null, pausedLeft: null, draft: null,
            } as Active;
        });
    };

    /* Undo puts the set back with the numbers it was saved with and drops the rest
       that save started. The set is the same one, so its clock starts again from
       the moment it is back in front of the person. */
    const undo = async () => {
        const last = saved;
        clearSaved();
        seeded.current = '';
        if (!last) return;
        await db.undoLastSet(last.draft);
    };

    /* A pause on the set's clock. Measured mode also moves the stamp the log
       keeps, so the duration the set is saved with never counts the pause. */
    const pauseSet = () => {
        if (pausedAt !== null) return;
        db.pauseSetClock();
    };
    const resumeSet = () => {
        if (pausedAt === null) return;
        /* The fast path's start lives in this screen, so its pause is taken out
           here; the measured path's start is the state's and resumeSetClock moves
           it. Both end with the pause out of the duration the log keeps. */
        if (!a.setStartedAt) ck.offset += Date.now() - pausedAt;
        db.resumeSetClock();
    };

    const swapList = entry ? swapOptions(entry.exId, db.settings.equipment, db.settings.level) : [];

    return <>
        <GymSession
            view={view}
            summaryOpen={summary}
            saved={saved ? { text: saved.text, undo: saved.undo } : null}
            error={db.writeError === 'set' ? gt(lang, 'setNotSaved') : ''}
            exercise={ex ?? null}
            /* A Batch-01 poster is a still here: the set screen never plays a
               cartoon motion for an exercise (clip={false}), and the ⓘ sheet's
               motion slot stays empty until approved footage exists. */
            figure={ex ? <Figure ex={ex} height={168} playing={a.phase !== 'work'} clip={false} /> : undefined}
            actions={{
                onDraft: draftPatch,
                onPickLast: () => {
                    const last = lastPerformance(db.sessions, entry.exId, kind, entry.sets.slice(0, a.set).filter((s) => s.kind === 'work').length);
                    if (last) db.setDraft(draftFromLastSession({ weight: last.weight, reps: last.reps }, entry.target));
                },
                onStartSet: () => { clearSaved(); void db.startSet(); },
                onFinishSet: () => { void db.finishSet(); },
                onConfirmSet: () => { void writeSet('measured'); },
                onLogSet: () => { void writeSet('fast'); },
                onPause: pauseSet,
                onResume: resumeSet,
                onExtendRest: () => db.extendRest(30_000),
                onSkipRest: () => { clearSaved(); void db.skipRest(); },
                onUndo: () => { void undo(); },
                /* The last set offers «إنهاء الحصة»: it opens the numbers first, and
                   the summary's own button is what closes the session. */
                onFinishSession: () => openSummary(),
                onSwap: () => setSwapOpen(true),
                onInfo: () => undefined,
                onSkipExercise: skipExercise,
                onOpenSet: openSet,
                onConfirmFinish: () => { void finish(); },
                onCloseSummary: () => setSummary(false),
                onDiscard: discard,
                onHistory: () => { setSummary(false); go('progress'); },
            }}
        />

        <CoachReaction moment={coach} lang={lang} />

        <Sheet open={swapOpen} onClose={() => setSwapOpen(false)} title={t('swapTitle')}>
            <p className="ld-note-fine">{t('swapKeeps')}</p>
            {swapList.length ? <div className="ld-exlist">
                {swapList.map((c) => <ExerciseCard key={c.id} ex={c} lang={lang} t={t} onOpen={() => doSwap(c.id)} />)}
            </div> : <p className="ld-p">{t('noSwap')}</p>}
        </Sheet>

    </>;
}
