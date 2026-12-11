import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Btn, Card, Figure, Num, Sheet } from '../ui';
import { useDB } from '../lib/store';
import { EX_BY_ID } from '../data/exercises';
import { beep, buzz, fmtClock, fmtDuration, fmtRest, sessionStats, toDisplay, toKg } from '../lib/logic';
import { fmtLoad, lastPerformance, swapOptions } from '../lib/plan';
import type { Active, SessionEntry } from '../lib/types';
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
    const flashTimer = useRef<number | null>(null);
    const [saving, setSaving] = useState(false);
    const finishing = useRef(false);
    const busy = useRef(false);
    /* A set's write is unresolved, here or from another screen: no second set. */
    const pending = saving || db.saving;
    const announced = useRef<string>('');
    /* One confirmation at a time: a stale timer must not clear a newer one. */
    const showFlash = (text: string) => {
        setFlash(text);
        if (flashTimer.current !== null) window.clearTimeout(flashTimer.current);
        flashTimer.current = window.setTimeout(() => { flashTimer.current = null; setFlash(''); }, 1200);
    };
    useEffect(() => () => {
        if (flashTimer.current !== null) window.clearTimeout(flashTimer.current);
    }, []);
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

    /* Every active edit below is a patch, applied to the newest state when its
       write starts, never to the copy this render was built from. */
    const update = (patch: Partial<Active>) => db.patchActive(patch);

    const allDone = a.session.entries.every((e) => e.sets.every((s) => s.done));

    const logSet = async () => {
        if (!entry || !set) return;
        if (busy.current || pending || set.done) return;
        busy.current = true;
        setSaving(true);
        /* The numbers come from the inputs; the session they land in comes from
           the newest state, so a set can never be written over a newer one. */
        const kg = toKg(weight, db.settings.unit);
        const loggedReps = reps;
        const loggedRir = rir;
        let finishedNow = false;
        const ok = await db.commitActive((cur) => {
            if (!cur) return cur;
            const curEntry = cur.session.entries[cur.ex];
            if (!curEntry || !curEntry.sets[cur.set]) return cur;
            const entries = cur.session.entries.map((e, i) => i !== cur.ex ? e : {
                ...e,
                sets: e.sets.map((s, k) => k !== cur.set ? s : { ...s, reps: loggedReps, weight: kg, rir: loggedRir, at: Date.now(), done: true }),
            });
            const done = entries[cur.ex];
            const isLastOfEx = cur.set + 1 >= done.sets.length;
            const nextEx = isLastOfEx ? cur.ex + 1 : cur.ex;
            const nextSet = isLastOfEx ? 0 : cur.set + 1;
            const finished = nextEx >= entries.length;
            const restSec = finished ? 0 : done.rest;
            finishedNow = finished;
            return {
                ...cur,
                session: { ...cur.session, entries },
                ex: finished ? cur.ex : nextEx,
                set: finished ? cur.set : nextSet,
                phase: finished || restSec === 0 ? 'ready' : 'rest',
                endsAt: finished || restSec === 0 ? null : Date.now() + restSec * 1000,
                pausedLeft: null,
            };
        });
        busy.current = false;
        setSaving(false);
        /* The confirmation waits for the write: set, next position and rest end land together. */
        if (!ok) return;
        beep('set', db.settings.sound);
        buzz(db.settings.vibrate, 40);
        /* Only claim the set is saved when it reached the device. The fallback store
           keeps it for this tab, and the confirmation has to say so. */
        showFlash(db.backend === 'device' ? t('sessionSaved') : t('sessionSavedTemp'));
        if (finishedNow) setSummary(true);
    };

    const undoLast = async () => {
        if (busy.current || pending) return;
        busy.current = true;
        setSaving(true);
        const ok = await db.commitActive((cur) => {
            if (!cur) return cur;
            const entries = cur.session.entries.map((e) => ({ ...e, sets: e.sets.map((s) => ({ ...s })) }));
            for (let i = entries.length - 1; i >= 0; i -= 1) {
                for (let k = entries[i].sets.length - 1; k >= 0; k -= 1) {
                    if (entries[i].sets[k].done) {
                        entries[i].sets[k] = { ...entries[i].sets[k], done: false, at: 0 };
                        seeded.current = '';
                        return { ...cur, session: { ...cur.session, entries }, ex: i, set: k, phase: 'ready', endsAt: null, pausedLeft: null };
                    }
                }
            }
            return cur;
        });
        busy.current = false;
        setSaving(false);
        if (!ok) return;
    };

    const startSet = () => update({ phase: 'work', endsAt: Date.now() + (entry?.active || 40) * 1000, pausedLeft: null });
    const pause = () => update({ pausedLeft: a.endsAt ? Math.max(0, a.endsAt - Date.now()) : 0, endsAt: null });
    const resumeTimer = () => update({ endsAt: Date.now() + (a.pausedLeft || 0), pausedLeft: null });
    const skipRest = () => update({ phase: 'ready', endsAt: null, pausedLeft: null });
    const extend = () => update({ endsAt: (a.endsAt || Date.now()) + 30000 });

    const finish = async () => {
        /* Finish waits for the set whose write is unresolved, then closes the
           session from the newest state: one write with the log entry, the plan's
           next day and the cleared session. A refused set is not in it, and the
           notice is on the screen the user lands on. */
        if (finishing.current) return;
        finishing.current = true;
        setSaving(true);
        try {
            if (!(await db.endActive(Date.now()))) {
                /* The session is still open: show it, with the notice, so the
                   user can finish again instead of looking at a closed sheet. */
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
        update({ ex: nx, set: 0, phase: 'ready', endsAt: null, pausedLeft: null });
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
                const kept: SessionEntry = { ...curEntry, sets: doneSets };
                const fresh: SessionEntry = {
                    exId, target: newEx.reps, rest: newEx.rest, active: curEntry.active,
                    sets: Array.from({ length: remainingSets }, () => ({ reps: newEx.reps[0], weight: 0, rir: 2, at: 0, done: false, kind: 'work' as const })),
                };
                entries = [...entries.slice(0, cur.ex), kept, fresh, ...entries.slice(cur.ex + 1)];
                targetEx = cur.ex + 1;
            } else {
                entries = entries.map((e, i) => i === cur.ex ? { ...e, exId, target: newEx.reps, rest: newEx.rest, sets: e.sets.map((s) => ({ ...s, reps: newEx.reps[0], weight: 0 })) } : e);
            }
            return { ...cur, session: { ...cur.session, entries }, ex: targetEx, set: 0, phase: 'ready', endsAt: null, pausedLeft: null };
        });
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

        {flash ? <p className="ld-msg" role="status">{flash}</p> : null}

        {/* An entry whose exercise is missing (an older template, an imported
            backup) still gets its card: the set can be logged and the position
            moves on, instead of the screen falling back to "add exercises". */}
        {entry ? <Card className="ld-session-main">
            <div className="ld-session-exname">{ex ? ex.name[lang] : entry.exId}</div>
            <div className="ld-session-meta">
                {ex ? gLabel(ex.group, lang) : t('execution')} · {t('setOf')} {a.set + 1} {t('of')} {entry.sets.length} · {kind === 'warmup' ? t('warmupSet') : t('workingSet')}
            </div>

            {ex ? <div className="ld-fig-hero"><Figure ex={ex} height={150} playing={a.phase === 'ready'} /></div> : null}

            <div className="ld-last">
                {last ? <>{t('lastTime')}: <b>{last.weight ? fmtLoad(last.weight, last.reps, db.settings.unit, ex?.unit === 'sec', lang) : `${last.reps} ${ex?.unit === 'sec' ? t('seconds') : t('repsWord')}`}</b></> : <b>{t('firstTime')}</b>}
            </div>

            <div className="ld-phase">
                {a.phase === 'ready' ? <>
                    <div className="ld-editgrid">
                        <label>
                            <span>{ex?.unit === 'sec' ? t('seconds') : t('repsWord')}</span>
                            <Num value={reps} onChange={setReps} step={1} min={0} max={600} label={t('reps')} />
                        </label>
                        {ex?.unit !== 'sec' ? <label>
                            <span>{t('weight')} ({db.settings.unit})</span>
                            <Num value={weight} onChange={setWeight} step={db.settings.unit === 'kg' ? 2.5 : 5} min={0} max={600} label={t('weight')} />
                        </label> : null}
                        <label>
                            <span>{t('rest')}</span>
                            <b>{fmtRest(entry.rest, lang)}</b>
                        </label>
                    </div>
                    <Btn variant="primary" size="lg" full onClick={logSet} disabled={pending}>{pending ? t('saving') : t('logSet')}</Btn>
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
                    <Btn variant="primary" size="lg" full onClick={logSet} disabled={pending}>{pending ? t('saving') : t('logSet')}</Btn>
                </>}
            </div>

            <div className="ld-row2">
                {a.phase === 'ready' ? <Btn size="sm" onClick={startSet}>{t('startSet')}</Btn> : null}
                <Btn size="sm" variant="ghost" onClick={undoLast} disabled={!doneSets || pending}>{t('undoLast')}</Btn>
            </div>
            <div className="ld-row2">
                <Btn size="sm" variant="ghost" onClick={() => setInfoOpen(true)}>{t('execution')}</Btn>
                <Btn size="sm" variant="ghost" onClick={() => setSwapOpen(true)}>{t('swap')}</Btn>
            </div>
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
