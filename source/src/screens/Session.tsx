import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Btn, Card, Figure, Num, Sheet } from '../ui';
import { useDB } from '../lib/store';
import { EX_BY_ID } from '../data/exercises';
import { beep, buzz, fmtClock, fmtDuration, fmtRest, sessionStats, toDisplay, toKg } from '../lib/logic';
import { fmtLoad, lastPerformance, swapOptions } from '../lib/plan';
import { PROGRAM_BY_ID } from '../data/programs';
import type { Active, Session, SessionEntry } from '../lib/types';
import type { ShellProps } from '../App';
import { ExerciseCard, ExerciseSheet, gLabel, useTick } from './shared';
import { countPhrase } from '../i18n';

export function SessionScreen({ t, lang, go }: ShellProps) {
    const db = useDB();
    const a = db.active;
    useTick(400);
    const [weight, setWeight] = useState(0);
    const [reps, setReps] = useState(0);
    const [rir, setRir] = useState(2);
    const [swapOpen, setSwapOpen] = useState(false);
    const [infoOpen, setInfoOpen] = useState(false);
    const [summary, setSummary] = useState(false);
    const [flash, setFlash] = useState('');
    const [saving, setSaving] = useState(false);
    const [saveErr, setSaveErr] = useState(false);
    const busy = useRef(false);
    const announced = useRef<string>('');
    const now = Date.now();

    const entry: SessionEntry | undefined = a ? a.session.entries[a.ex] : undefined;
    const ex = entry ? EX_BY_ID[entry.exId] : undefined;
    const set = entry && a ? entry.sets[a.set] : undefined;
    const kind: 'warmup' | 'work' = set ? set.kind : 'work';

    const doneSets = a ? a.session.entries.reduce((n, e) => n + e.sets.filter((s) => s.done).length, 0) : 0;
    const totalSets = a ? a.session.entries.reduce((n, e) => n + e.sets.length, 0) : 0;
    const workDone = a ? a.session.entries.reduce((n, e) => n + e.sets.filter((s) => s.done && s.kind !== 'warmup').length, 0) : 0;
    const workTotal = a ? a.session.entries.reduce((n, e) => n + e.sets.filter((s) => s.kind !== 'warmup').length, 0) : 0;
    const warmDone = a ? a.session.entries.reduce((n, e) => n + e.sets.filter((s) => s.done && s.kind === 'warmup').length, 0) : 0;
    const stats = a ? sessionStats({ ...a.session, end: Date.now() }) : null;
    const workIndex = entry && set ? entry.sets.slice(0, a!.set).filter((s) => s.kind === 'work').length : 0;

    const last = useMemo(() => (a && entry ? lastPerformance(db.sessions, entry.exId, kind, workIndex) : null), [a, entry, kind, workIndex, db.sessions]);

    /* Seed the inputs whenever the active set changes. */
    const seedKey = a ? `${a.session.id}:${a.ex}:${a.set}` : '';
    const seeded = useRef('');
    useEffect(() => {
        if (!a || !entry || !set) return;
        if (seeded.current === seedKey) return;
        seeded.current = seedKey;
        const prev = lastPerformance(db.sessions, entry.exId, set.kind, entry.sets.slice(0, a.set).filter((s) => s.kind === 'work').length);
        if (set.kind === 'warmup') {
            const base = prev ? prev.weight : 0;
            setWeight(toDisplay(base ? Math.round((base * 0.5) / 2.5) * 2.5 : 0, db.settings.unit));
            setReps(entry.target[0]);
        } else if (prev && (prev.weight > 0 || prev.reps > 0)) {
            setWeight(toDisplay(prev.weight, db.settings.unit));
            setReps(prev.reps);
        } else if (set.done) {
            setWeight(toDisplay(set.weight, db.settings.unit));
            setReps(set.reps);
        } else {
            setWeight(toDisplay(set.weight, db.settings.unit));
            setReps(entry.target[0]);
        }
        setRir(2);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [seedKey]);

    /* Timer sound once per expiry. */
    useEffect(() => {
        if (!a || !a.endsAt) return;
        const key = `${a.endsAt}:${a.phase}`;
        if (a.endsAt - Date.now() <= 0 && announced.current !== key) {
            announced.current = key;
            beep(a.phase === 'rest' ? 'rest' : 'set', db.settings.sound);
            buzz(db.settings.vibrate, a.phase === 'rest' ? [90, 60, 90] : 50);
        }
    });

    if (!a) {
        return <Card>
            <div className="ld-card-h">{t('noData')}</div>
            <p className="ld-p">{t('emptyWorkout')}</p>
            <Btn variant="primary" size="lg" full onClick={() => go('today')}>{t('back')}</Btn>
        </Card>;
    }

    const remaining = a.endsAt ? Math.max(0, Math.ceil((a.endsAt - now) / 1000)) : 0;
    const expired = (a.phase === 'rest' || a.phase === 'work') && a.endsAt !== null && remaining === 0;
    const paused = a.pausedLeft !== null && a.phase !== 'ready';
    const elapsed = now - a.startedAt;

    const update = (patch: Partial<Active>) => db.setActive({ ...a, ...patch });

    const allDone = a.session.entries.every((e) => e.sets.every((s) => s.done));

    const logSet = async () => {
        if (!entry || !set) return;
        if (busy.current || saving || set.done) return;
        busy.current = true;
        setSaving(true);
        const kg = toKg(weight, db.settings.unit);
        const entries = a.session.entries.map((e, i) => i !== a.ex ? e : {
            ...e,
            sets: e.sets.map((s, k) => k !== a.set ? s : { ...s, reps, weight: kg, rir, at: Date.now(), done: true }),
        });
        const cur = entries[a.ex];
        const isLastOfEx = a.set + 1 >= cur.sets.length;
        const nextEx = isLastOfEx ? a.ex + 1 : a.ex;
        const nextSet = isLastOfEx ? 0 : a.set + 1;
        const finished = nextEx >= entries.length;
        const restSec = finished ? 0 : cur.rest;
        const next: Active = {
            ...a,
            session: { ...a.session, entries },
            ex: finished ? a.ex : nextEx,
            set: finished ? a.set : nextSet,
            phase: finished || restSec === 0 ? 'ready' : 'rest',
            endsAt: finished || restSec === 0 ? null : Date.now() + restSec * 1000,
            pausedLeft: null,
        };
        /* The confirmation waits for the write: set, next position and rest end land together. */
        const ok = await db.commitActive(next);
        busy.current = false;
        setSaving(false);
        if (!ok) {
            setSaveErr(true);
            return;
        }
        setSaveErr(false);
        beep('set', db.settings.sound);
        buzz(db.settings.vibrate, 40);
        /* Only claim the set is saved when it reached the device. The fallback store
           keeps it for this tab, and the confirmation has to say so. */
        setFlash(db.backend === 'device' ? t('sessionSaved') : t('sessionSavedTemp'));
        window.setTimeout(() => setFlash(''), 1200);
        if (finished) setSummary(true);
    };

    const undoLast = async () => {
        if (busy.current || saving) return;
        const entries = a.session.entries.map((e) => ({ ...e, sets: e.sets.map((s) => ({ ...s })) }));
        for (let i = entries.length - 1; i >= 0; i -= 1) {
            for (let k = entries[i].sets.length - 1; k >= 0; k -= 1) {
                if (entries[i].sets[k].done) {
                    entries[i].sets[k] = { ...entries[i].sets[k], done: false, at: 0 };
                    seeded.current = '';
                    busy.current = true;
                    setSaving(true);
                    const ok = await db.commitActive({ ...a, session: { ...a.session, entries }, ex: i, set: k, phase: 'ready', endsAt: null, pausedLeft: null });
                    busy.current = false;
                    setSaving(false);
                    if (!ok) setSaveErr(true);
                    return;
                }
            }
        }
    };

    const startSet = () => update({ phase: 'work', endsAt: Date.now() + (entry?.active || 40) * 1000, pausedLeft: null });
    const pause = () => update({ pausedLeft: a.endsAt ? Math.max(0, a.endsAt - Date.now()) : 0, endsAt: null });
    const resumeTimer = () => update({ endsAt: Date.now() + (a.pausedLeft || 0), pausedLeft: null });
    const skipRest = () => update({ phase: 'ready', endsAt: null, pausedLeft: null });
    const extend = () => update({ endsAt: (a.endsAt || Date.now()) + 30000 });

    const finish = () => {
        const s: Session = { ...a.session, end: Date.now() };
        const hasDone = s.entries.some((e) => e.sets.some((x) => x.done));
        if (hasDone) {
            db.addSession(s);
            if (s.planId && s.planDay !== undefined) {
                const plan = db.settings.planId === s.planId;
                const program = PROGRAM_BY_ID[s.planId];
                if (plan && program) {
                    const days = program.days.length;
                    const nextDay = (s.planDay + 1) % days;
                    db.setSettings({ ...db.settings, planDay: nextDay, planCycle: nextDay === 0 ? db.settings.planCycle + 1 : db.settings.planCycle });
                }
            }
        }
        db.setActive(null);
        go('progress');
    };

    const discard = () => {
        db.setActive(null);
        go('today');
    };

    const skipExercise = () => {
        const nx = a.ex + 1;
        if (nx >= a.session.entries.length) { setSummary(true); return; }
        update({ ex: nx, set: 0, phase: 'ready', endsAt: null, pausedLeft: null });
    };

    const doSwap = (exId: string) => {
        if (!entry) return;
        const doneCount = entry.sets.filter((s) => s.done).length;
        const newEx = EX_BY_ID[exId];
        if (!newEx) return;
        let entries = [...a.session.entries];
        let targetEx = a.ex;
        if (doneCount > 0) {
            const doneSets = entry.sets.filter((s) => s.done);
            const remainingSets = Math.max(1, entry.sets.length - doneCount);
            const kept: SessionEntry = { ...entry, sets: doneSets };
            const fresh: SessionEntry = {
                exId, target: newEx.reps, rest: newEx.rest, active: entry.active,
                sets: Array.from({ length: remainingSets }, () => ({ reps: newEx.reps[0], weight: 0, rir: 2, at: 0, done: false, kind: 'work' as const })),
            };
            entries = [...entries.slice(0, a.ex), kept, fresh, ...entries.slice(a.ex + 1)];
            targetEx = a.ex + 1;
        } else {
            entries = entries.map((e, i) => i === a.ex ? { ...e, exId, target: newEx.reps, rest: newEx.rest, sets: e.sets.map((s) => ({ ...s, reps: newEx.reps[0], weight: 0 })) } : e);
        }
        seeded.current = '';
        setSwapOpen(false);
        db.setActive({ ...a, session: { ...a.session, entries }, ex: targetEx, set: 0, phase: 'ready', endsAt: null, pausedLeft: null });
    };

    const swapList = entry ? swapOptions(entry.exId, db.settings.equipment, db.settings.level) : [];

    return <>
        <Card className="ld-session-top">
            <div className="ld-session-bar">
                <div>
                    <div className="ld-kicker">{t('time')}</div>
                    <div className="ld-timer-sm" dir="ltr">{fmtDuration(elapsed)}</div>
                </div>
                <div className="ld-session-right">
                    <div className="ld-kicker">{workDone}/{workTotal} {t('setsDone')}{warmDone ? ` · ${warmDone} ${t('warmupShort')}` : ''}</div>
                    <div className="ld-progress"><div className="ld-progress-fill" style={{ width: `${totalSets ? (doneSets / totalSets) * 100 : 0}%` }} /></div>
                </div>
            </div>
        </Card>

        {ex && entry ? <Card className="ld-session-main">
            <div className="ld-session-exname">{ex.name[lang]}</div>
            <div className="ld-session-meta">
                {gLabel(ex.group, lang)} · {t('setOf')} {a.set + 1} {t('of')} {entry.sets.length} · {kind === 'warmup' ? t('warmupSet') : t('workingSet')}
            </div>

            <div className="ld-fig-hero"><Figure ex={ex} height={150} playing={a.phase === 'ready'} /></div>

            <div className="ld-last">
                {last ? <>{t('lastTime')}: <b>{last.weight ? fmtLoad(last.weight, last.reps, db.settings.unit, ex.unit === 'sec', lang) : `${last.reps} ${ex.unit === 'sec' ? t('seconds') : t('repsWord')}`}</b></> : <b>{t('firstTime')}</b>}
            </div>

            <div className="ld-phase">
                {a.phase === 'ready' ? <>
                    <div className="ld-editgrid">
                        <label>
                            <span>{ex.unit === 'sec' ? t('seconds') : t('repsWord')}</span>
                            <Num value={reps} onChange={setReps} step={1} min={0} max={600} label={t('reps')} />
                        </label>
                        {ex.unit !== 'sec' ? <label>
                            <span>{t('weight')} ({db.settings.unit})</span>
                            <Num value={weight} onChange={setWeight} step={db.settings.unit === 'kg' ? 2.5 : 5} min={0} max={600} label={t('weight')} />
                        </label> : null}
                        <label>
                            <span>{t('rest')}</span>
                            <b>{fmtRest(entry.rest, lang)}</b>
                        </label>
                    </div>
                    <Btn variant="primary" size="lg" full onClick={logSet} disabled={saving}>{saving ? t('saving') : t('logSet')}</Btn>
                </> : <>
                    <div className="ld-kicker">{a.phase === 'rest' ? (expired ? t('restDone') : t('resting')) : t('setTimer')}</div>
                    <div className={`ld-timer${expired ? ' is-done' : ''}`} dir="ltr">{fmtClock(remaining)}</div>
                    <div className="ld-phase-actions">
                        {a.phase === 'rest' ? <>
                            <Btn size="lg" onClick={extend}>{t('add30sec')}</Btn>
                            <Btn size="lg" variant="ghost" onClick={skipRest}>{t('skipRest')}</Btn>
                        </> : (paused
                            ? <Btn size="lg" variant="ghost" onClick={resumeTimer}>{t('resumeTimer')}</Btn>
                            : <Btn size="lg" onClick={pause}>{t('pause')}</Btn>)}
                    </div>
                    <Btn variant="primary" size="lg" full onClick={logSet} disabled={saving}>{saving ? t('saving') : t('logSet')}</Btn>
                </>}
            </div>

            <div className="ld-row2">
                {a.phase === 'ready' ? <Btn size="sm" onClick={startSet}>{t('startSet')}</Btn> : null}
                <Btn size="sm" variant="ghost" onClick={undoLast} disabled={!doneSets}>{t('undoLast')}</Btn>
            </div>
            <div className="ld-row2">
                <Btn size="sm" variant="ghost" onClick={() => setInfoOpen(true)}>{t('execution')}</Btn>
                <Btn size="sm" variant="ghost" onClick={() => setSwapOpen(true)}>{t('swap')}</Btn>
            </div>
            {flash ? <p className="ld-msg" role="status">{flash}</p> : null}
            {saveErr ? <div className="ld-banner" role="alert">
                <div>{t('saveFailed')}</div>
                <Btn size="sm" onClick={logSet}>{t('retry')}</Btn>
            </div> : null}
        </Card> : <Card>
            <div className="ld-card-h">{allDone ? t('sessionDone') : t('emptyWorkout')}</div>
            <Btn variant="primary" size="lg" full onClick={finish}>{t('finish')}</Btn>
        </Card>}

        <Card>
            <div className="ld-card-h">{t('sessionPlanTitle')} · {doneSets}/{totalSets}</div>
            <div className="ld-session-list">
                {a.session.entries.map((e, i) => {
                    const exx = EX_BY_ID[e.exId];
                    return <button key={i} type="button" onClick={() => { seeded.current = ''; update({ ex: i, set: Math.min(e.sets.findIndex((s) => !s.done) < 0 ? e.sets.length - 1 : e.sets.findIndex((s) => !s.done), e.sets.length - 1), phase: 'ready', endsAt: null, pausedLeft: null }); }}
                        className={`ld-srow${i === a.ex ? ' is-current' : ''}`}>
                        <div className="ld-srow-name">{exx ? exx.name[lang] : e.exId}</div>
                        <div className="ld-srow-sets" dir="ltr">{e.sets.map((s, k) => <span key={k} className={`ld-sdot${s.done ? ' is-done' : ''}${s.kind === 'warmup' ? ' is-warm' : ''}`}>{s.done ? s.reps : ''}</span>)}</div>
                    </button>;
                })}
            </div>
            <div className="ld-row2">
                <Btn onClick={skipExercise}>{t('skipExercise2')}</Btn>
                <Btn variant="primary" onClick={() => setSummary(true)}>{t('finishShort')}</Btn>
            </div>
        </Card>

        <Sheet open={summary} onClose={() => setSummary(false)} title={t('summary')}>
            <div className="ld-kv">
                <div><span>{t('kvExercises')}</span><b dir="ltr">{countPhrase(lang, a.session.entries.filter((e) => e.sets.some((s) => s.done)).length, 'exercise')}</b></div>
                <div><span>{t('workSetsLabel')}</span><b dir="ltr">{stats ? stats.workSets : 0}</b></div>
                <div><span>{t('warmupSetsLabel')}</span><b dir="ltr">{stats ? stats.warmupSets : 0}</b></div>
                <div><span>{t('workVolume')}</span><b dir="ltr">{stats ? stats.workVolume : 0} kg</b></div>
                <div><span>{t('duration')}</span><b dir="ltr">{fmtDuration(elapsed)}</b></div>
            </div>
            <Btn variant="primary" size="lg" full onClick={finish}>{t('finish')}</Btn>
            <Btn variant="ghost" full onClick={() => setSummary(false)}>{t('close')}</Btn>
            <Btn variant="danger" full onClick={discard}>{t('discardActive')}</Btn>
        </Sheet>

        <Sheet open={swapOpen} onClose={() => setSwapOpen(false)} title={t('swapTitle')}>
            <p className="ld-note-fine">{t('swapKeeps')}</p>
            {swapList.length ? <div className="ld-exlist">
                {swapList.map((c) => <ExerciseCard key={c.id} ex={c} lang={lang} t={t} onOpen={() => doSwap(c.id)} />)}
            </div> : <p className="ld-p">{t('noSwap')}</p>}
        </Sheet>

        <ExerciseSheet ex={infoOpen ? ex || null : null} lang={lang} t={t} onClose={() => setInfoOpen(false)} />
    </>;
}
