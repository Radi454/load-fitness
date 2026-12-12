import { useEffect, useRef, useState } from 'react';
import { Btn, Card, Figure, Sheet } from '../ui';
import { useDB } from '../lib/store';
import { EX_BY_ID } from '../data/exercises';
import { beep, buzz, toKg } from '../lib/logic';
import { lastPerformance, swapOptions } from '../lib/plan';
import { draftFromLastSession, seedDraft } from '../lib/session-state';
import type { Active } from '../lib/types';
import type { ShellProps } from '../App';
import { ExerciseCard, ExerciseSheet, gLabel, useTick } from './shared';
import { GymSession, buildView, gt, lastWorkSetInSession } from '../features/workout/ui';
import type { GymDraftPatch } from '../features/workout/ui';

/* The running session, gym mode. The screen itself lives in
 * features/workout/ui; this file owns what it talks to: the state lane's
 * transitions, the save queue behind them, the swap and info sheets, and the
 * sounds. Every number the screen shows is derived from a stamp in `active`. */
export function SessionScreen({ t, lang, go }: ShellProps) {
    const db = useDB();
    const a = db.active;
    useTick(400);
    const [swapOpen, setSwapOpen] = useState(false);
    const [infoOpen, setInfoOpen] = useState(false);
    const [summary, setSummary] = useState(false);
    const [flash, setFlash] = useState('');
    const flashTimer = useRef<number | null>(null);
    const [saving, setSaving] = useState(false);
    const finishing = useRef(false);
    const busy = useRef(false);
    /* A set's write is unresolved, here or from another screen: no second set. */
    const pending = saving || db.saving;
    const announced = useRef<string>('');
    const seeded = useRef<string>('');
    const now = Date.now();

    /* One confirmation at a time: a stale timer must not clear a newer one. */
    const showFlash = (text: string) => {
        setFlash(text);
        if (flashTimer.current !== null) window.clearTimeout(flashTimer.current);
        flashTimer.current = window.setTimeout(() => { flashTimer.current = null; setFlash(''); }, 1200);
    };
    useEffect(() => () => {
        if (flashTimer.current !== null) window.clearTimeout(flashTimer.current);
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

    /* One sound per rest that ends. */
    useEffect(() => {
        if (!a || !view || !view.clock || view.clock.mode !== 'down' || !view.clock.expired) return;
        const key = `${a.endsAt}:${a.phase}`;
        if (announced.current === key) return;
        announced.current = key;
        beep('rest', db.settings.sound);
        buzz(db.settings.vibrate, [90, 60, 90]);
    });

    if (!a || !entry || !view) {
        return <Card>
            <div className="ld-card-h">{t('noData')}</div>
            <p className="ld-p">{t('emptyWorkout')}</p>
            <Btn variant="primary" size="lg" full onClick={() => go('today')}>{t('back')}</Btn>
        </Card>;
    }

    const announceSaved = () => {
        /* Only claim the set is saved when it reached the device. The fallback
           store keeps it for this tab, and the confirmation has to say so. */
        showFlash(db.backend === 'device' ? t('sessionSaved') : t('sessionSavedTemp'));
        beep('set', db.settings.sound);
        buzz(db.settings.vibrate, 40);
    };

    const draftPatch = (patch: GymDraftPatch) => {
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

    /* Confirm and fast-save both resolve only once the bytes are on disk, so the
       confirmation is a promise that was kept. A refusal leaves the set out of
       the state and the same button live for a retry. */
    const writeSet = async (fast: boolean) => {
        if (busy.current || pending) return;
        busy.current = true;
        setSaving(true);
        try {
            const numbers = setNumbers();
            const result = fast ? await db.saveSetFast(numbers) : await db.confirmSet(numbers);
            if (!result.ok) return;
            announceSaved();
            /* The summary is not opened for the person: the last set leaves the one
               action reading «إنهاء الحصة», and pressing it is what shows the numbers.
               Opening it here put two controls with that name on the screen at once. */
        } finally {
            busy.current = false;
            setSaving(false);
        }
    };

    const finish = async () => {
        /* Finish waits for the set whose write is unresolved, then closes the
           session from the newest state: one write with the log entry, the plan's
           next day and the cleared session. */
        if (finishing.current) return;
        finishing.current = true;
        setSaving(true);
        try {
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
        if (nx >= a.session.entries.length) { setSummary(true); return; }
        seeded.current = '';
        db.updateActive((cur) => ({
            ...cur, ex: nx, set: 0, phase: 'ready', endsAt: null, restStartedAt: null,
            restingEx: null, restingSet: null, pausedLeft: null, draft: null,
        } as Active));
    };

    const openSet = (i: number) => {
        seeded.current = '';
        db.updateActive((cur) => ({
            ...cur, ex: i, set: 0, phase: 'ready', endsAt: null, restStartedAt: null,
            restingEx: null, restingSet: null, pausedLeft: null, draft: null,
        } as Active));
    };

    const doSwap = (exId: string) => {
        const newEx = EX_BY_ID[exId];
        if (!newEx) return;
        seeded.current = '';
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

    const swapList = entry ? swapOptions(entry.exId, db.settings.equipment, db.settings.level) : [];

    return <>
        <GymSession
            view={view}
            summaryOpen={summary}
            flash={flash}
            error={db.writeError === 'set' ? gt(lang, 'setNotSaved') : ''}
            figure={ex ? <Figure ex={ex} height={150} playing={a.phase === 'ready'} /> : undefined}
            actions={{
                onDraft: draftPatch,
                onPickLast: () => {
                    const last = lastPerformance(db.sessions, entry.exId, kind, entry.sets.slice(0, a.set).filter((s) => s.kind === 'work').length);
                    if (last) db.setDraft(draftFromLastSession({ weight: last.weight, reps: last.reps }, entry.target));
                },
                onStartSet: () => { void db.startSet(); },
                onFinishSet: () => { void db.finishSet(); },
                onConfirmSet: () => { void writeSet(false); },
                onLogSet: () => { void writeSet(true); },
                onPause: () => db.updateActive((cur) => ({ ...cur, pausedLeft: cur.endsAt ? Math.max(0, cur.endsAt - Date.now()) : 0, endsAt: null } as Active)),
                onResume: () => db.updateActive((cur) => ({ ...cur, endsAt: Date.now() + (cur.pausedLeft || 0), pausedLeft: null } as Active)),
                onExtendRest: () => db.extendRest(30_000),
                onSkipRest: () => { void db.skipRest(); },
                onUndo: () => { seeded.current = ''; void db.undoLastSet(); },
                /* The last set offers «إنهاء الحصة»: it opens the numbers first, and
                   the summary's own button is what closes the session. */
                onFinishSession: () => setSummary(true),
                onSwap: () => setSwapOpen(true),
                onInfo: () => setInfoOpen(true),
                onSkipExercise: skipExercise,
                onOpenSet: openSet,
                onConfirmFinish: () => { void finish(); },
                onCloseSummary: () => setSummary(false),
                onDiscard: discard,
            }}
        />

        <Sheet open={swapOpen} onClose={() => setSwapOpen(false)} title={t('swapTitle')}>
            <p className="ld-note-fine">{t('swapKeeps')}</p>
            {swapList.length ? <div className="ld-exlist">
                {swapList.map((c) => <ExerciseCard key={c.id} ex={c} lang={lang} t={t} onOpen={() => doSwap(c.id)} />)}
            </div> : <p className="ld-p">{t('noSwap')}</p>}
        </Sheet>

        <ExerciseSheet ex={infoOpen ? ex || null : null} lang={lang} t={t} onClose={() => setInfoOpen(false)} />
    </>;
}
