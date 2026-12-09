import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Bars, Btn, Card, Chip, Figure, Line, Num, Seg, Sheet, Stat, Toggle } from './ui';
import { EXERCISES, EX_BY_ID, exerciseName } from './data/exercises';
import { useDB } from './lib/store';
import {
    buzz, beep, cardioWeek, checkinTrend, exerciseHistory, fmtClock, fmtDate, fmtDuration,
    personalRecords, r1, sessionSets, sessionVolume, sessionsThisWeek, setsByGroup,
    streakDays, toDisplay, toKg, uid, weekStart, weeklySets, weeklyVolume, DAY,
} from './lib/logic';
import type { Active, BodyEntry, CardioEntry, Checkin, Exercise, GroupId, Lang, Session, Settings, Template, TemplateEntry } from './lib/types';
import { GROUPS, MUSCLE_LABEL } from './lib/types';
import { sampleData } from './lib/sample';
import type { T } from './App';

type P = { t: T; lang: Lang; go: (tab: string) => void; draft: TemplateEntry[]; setDraft: (d: TemplateEntry[]) => void; startSession: (entries: TemplateEntry[], name: string) => void };

function useTick(ms = 250) {
    const [, set] = useState(0);
    useEffect(() => {
        const id = window.setInterval(() => set((n) => n + 1), ms);
        const onVis = () => set((n) => n + 1);
        document.addEventListener('visibilitychange', onVis);
        window.addEventListener('focus', onVis);
        return () => { window.clearInterval(id); document.removeEventListener('visibilitychange', onVis); window.removeEventListener('focus', onVis); };
    }, [ms]);
}

const GROUP_LABEL: Record<GroupId, { en: string; ar: string }> = {
    chest: { en: 'Chest', ar: 'الصدر' }, back: { en: 'Back', ar: 'الظهر' }, shoulders: { en: 'Shoulders', ar: 'الكتف' },
    biceps: { en: 'Biceps', ar: 'البايسبس' }, triceps: { en: 'Triceps', ar: 'الترايسبس' }, quads: { en: 'Quads', ar: 'الفخذ الأمامي' },
    hams: { en: 'Hamstrings', ar: 'الفخذ الخلفي' }, glutes: { en: 'Glutes', ar: 'المؤخرة' }, calves: { en: 'Calves', ar: 'السمانة' },
    forearms: { en: 'Forearms', ar: 'الساعد' }, core: { en: 'Core', ar: 'البطن' }, cardio: { en: 'Cardio', ar: 'الكارديو' },
};
export function gLabel(g: GroupId, lang: Lang) { return lang === 'ar' ? GROUP_LABEL[g].ar : GROUP_LABEL[g].en; }
const EQ_LABEL: Record<string, { en: string; ar: string }> = {
    barbell: { en: 'Barbell', ar: 'بار' }, dumbbell: { en: 'Dumbbell', ar: 'دمبل' }, machine: { en: 'Machine', ar: 'جهاز' },
    cable: { en: 'Cable', ar: 'كيبل' }, bodyweight: { en: 'Body weight', ar: 'وزن الجسم' }, band: { en: 'Band', ar: 'حبل مقاومة' },
    kettlebell: { en: 'Kettlebell', ar: 'كيتل بل' }, other: { en: 'Other', ar: 'أخرى' },
};
const LV_LABEL: Record<string, { en: string; ar: string }> = {
    beginner: { en: 'Beginner', ar: 'مبتدئ' }, intermediate: { en: 'Intermediate', ar: 'متوسط' }, advanced: { en: 'Advanced', ar: 'متقدم' },
};

export function ExerciseCard({ ex, lang, t, onOpen }: { ex: Exercise; lang: Lang; t: T; onOpen: () => void }) {
    const tone = ex.tier === 1 ? 'tierA' : ex.tier === 2 ? 'tierB' : 'tierC';
    return <button type="button" className="ld-excard" onClick={onOpen}>
        <div className="ld-excard-fig"><Figure ex={ex} height={104} /></div>
        <div className="ld-excard-body">
            <div className="ld-excard-name">{ex.name[lang]}</div>
            <div className="ld-excard-meta">
                <span>{gLabel(ex.group, lang)}</span><span className="ld-dot" />
                <span>{EQ_LABEL[ex.eq][lang]}</span><span className="ld-dot" />
                <span>{LV_LABEL[ex.level][lang]}</span>
            </div>
            <div className="ld-excard-tags">
                <span className={`ld-tag ld-tag-${ex.tier}`}>{t(tone)}</span>
                <span className="ld-tag-quiet" dir="ltr">{ex.unit === 'sec' ? `${ex.reps[0] / 60}-${ex.reps[1] / 60} min` : `${ex.reps[0]}-${ex.reps[1]} reps`}</span>
            </div>
        </div>
    </button>;
}

export function ExerciseSheet({ ex, lang, t, onClose, onAdd, added }: { ex: Exercise | null; lang: Lang; t: T; onClose: () => void; onAdd: () => void; added: boolean }) {
    if (!ex) return null;
    return <Sheet open onClose={onClose} title={ex.name[lang]}>
        <div className="ld-fig-hero"><Figure ex={ex} height={220} /></div>
        <div className="ld-excard-meta ld-sheet-meta">
            <span>{gLabel(ex.group, lang)}</span><span className="ld-dot" />
            <span>{EQ_LABEL[ex.eq][lang]}</span><span className="ld-dot" />
            <span>{LV_LABEL[ex.level][lang]}</span>
        </div>
        <div className="ld-kv">
            <div><span>{t('primary')}</span><b>{ex.primary.map((m) => MUSCLE_LABEL[m] ? MUSCLE_LABEL[m][lang] : m).join('، ')}</b></div>
            {ex.secondary.length ? <div><span>{t('secondary')}</span><b>{ex.secondary.map((m) => MUSCLE_LABEL[m] ? MUSCLE_LABEL[m][lang] : m).join('، ')}</b></div> : null}
            <div><span>{t('repRange')}</span><b dir="ltr">{ex.unit === 'sec' ? `${ex.reps[0] / 60}-${ex.reps[1] / 60} min` : `${ex.reps[0]}-${ex.reps[1]}`}</b></div>
            <div><span>{t('rest')}</span><b dir="ltr">{ex.rest}s</b></div>
        </div>
        <div className="ld-note">
            <div className="ld-note-h">{t('priority')} · {t(ex.tier === 1 ? 'tierA' : ex.tier === 2 ? 'tierB' : 'tierC')}</div>
            <p>{ex.why[lang]}</p>
            <p className="ld-note-fine">{t('priorityNote')}</p>
        </div>
        <h3 className="ld-h3">{t('execution')}</h3>
        <ol className="ld-ol">{ex.steps[lang].map((s, i) => <li key={i}>{s}</li>)}</ol>
        <h3 className="ld-h3">{t('mistakes')}</h3>
        <ul className="ld-ul">{ex.mistakes[lang].map((s, i) => <li key={i}>{s}</li>)}</ul>
        <Btn variant={added ? 'ghost' : 'primary'} size="lg" full onClick={onAdd}>{added ? t('added') : t('addToWorkout')}</Btn>
    </Sheet>;
}

export function Home({ t, lang, go, draft, setDraft, startSession }: P) {
    const db = useDB();
    const [pick, setPick] = useState<GroupId[]>(['chest', 'back']);
    const active = db.active;
    const week = sessionsThisWeek(db.sessions);
    const sets = Object.values(setsByGroup(db.sessions, weekStart(Date.now()))).reduce((a, b) => a + b, 0);
    const last = db.sessions[0];
    const autoBuild = () => {
        const entries: TemplateEntry[] = [];
        pick.forEach((g) => {
            EXERCISES.filter((e) => e.group === g).sort((a, b) => a.tier - b.tier).slice(0, 3).forEach((e) => {
                entries.push({ exId: e.id, sets: 3, warmup: 1, reps: e.reps, weight: 0, rest: e.rest, active: db.settings.activeSet });
            });
        });
        setDraft(entries);
        go('build');
    };
    return <>
        {db.activeBroken ? <Card className="ld-hero">
            <div className="ld-hero-top">
                <div className="ld-kicker">{t('inProgress')}</div>
                <div className="ld-hero-title">{t('savedBroken')}</div>
                <div className="ld-hero-meta">{t('savedBrokenHint')}</div>
            </div>
            <Btn size="lg" full onClick={() => db.setActive(null)}>{t('discardSaved')}</Btn>
        </Card> : null}
        {active ? <Card className="ld-hero">
            <div className="ld-hero-top">
                <div className="ld-kicker">{t('inProgress')}</div>
                <div className="ld-hero-title">{active.session.name}</div>
                <div className="ld-hero-meta">{t('setOf')} {Math.min(active.set + 1, active.session.entries[active.ex]?.sets.length || 1)} · {exerciseName(active.session.entries[active.ex]?.exId || '', lang)}</div>
            </div>
            <Btn variant="primary" size="lg" full onClick={() => go('session')}>{t('resume')}</Btn>
        </Card> : null}
        <div className="ld-stats3">
            <Stat value={week} label={t('sessions')} />
            <Stat value={sets} label={t('weekSets')} />
            <Stat value={streakDays(db.sessions)} label={t('streak')} />
        </div>
        <Card>
            <div className="ld-card-h">{t('pickGroups')}</div>
            <div className="ld-chips">{GROUPS.filter((g) => g !== 'cardio').map((g) => (
                <Chip key={g} active={pick.includes(g)} onClick={() => setPick(pick.includes(g) ? pick.filter((x) => x !== g) : [...pick, g])}>{gLabel(g, lang)}</Chip>
            ))}</div>
            <div className="ld-row2">
                <Btn variant="primary" size="lg" full disabled={!pick.length} onClick={autoBuild}>{t('quickStart')}</Btn>
                <Btn variant="ghost" size="lg" onClick={() => go('build')}>{t('tabBuild')}</Btn>
            </div>
        </Card>
        {last ? <Card>
            <div className="ld-card-h">{t('lastSession')}</div>
            <div className="ld-lastrow">
                <div>
                    <div className="ld-last-name">{last.name}</div>
                    <div className="ld-last-meta">{fmtDate(last.at, lang)} · {last.entries.length} {t('exCount')} · {sessionSets(last)} {t('totalSetsWord')}</div>
                </div>
                <div className="ld-last-vol" dir="ltr">{sessionVolume(last)} kg</div>
            </div>
        </Card> : <Card>
            <div className="ld-card-h">{t('noData')}</div>
            <p className="ld-p">{t('noDataHint')}</p>
        </Card>}
        {db.templates.length ? <Card>
            <div className="ld-card-h">{t('templates')}</div>
            <div className="ld-tpls">{db.templates.map((tp) => (
                <div key={tp.id} className="ld-tpl">
                    <div className="ld-tpl-name">{tp.name}</div>
                    <div className="ld-tpl-meta">{tp.entries.length} {t('exCount')}</div>
                    <div className="ld-tpl-actions">
                        <Btn size="sm" variant="primary" onClick={() => startSession(tp.entries, tp.name)}>{t('startWorkout')}</Btn>
                        <Btn size="sm" onClick={() => { setDraft(tp.entries); go('build'); }}>{t('load')}</Btn>
                        <Btn size="sm" variant="danger" onClick={() => db.setTemplates(db.templates.filter((x) => x.id !== tp.id))}>{t('delete')}</Btn>
                    </div>
                </div>
            ))}</div>
        </Card> : null}
    </>;
}

export function Library({ t, lang, draft, setDraft }: P) {
    const [group, setGroup] = useState<GroupId | 'all'>('all');
    const [eq, setEq] = useState<string>('all');
    const [level, setLevel] = useState<string>('all');
    const [q, setQ] = useState('');
    const [open, setOpen] = useState<Exercise | null>(null);
    const list = useMemo(() => EXERCISES.filter((e) => (group === 'all' || e.group === group)
        && (eq === 'all' || e.eq === eq) && (level === 'all' || e.level === level)
        && (!q.trim() || e.name.en.toLowerCase().includes(q.toLowerCase()) || e.name.ar.includes(q))), [group, eq, level, q]);
    const add = (e: Exercise) => {
        if (draft.some((d) => d.exId === e.id)) { setDraft(draft.filter((d) => d.exId !== e.id)); return; }
        setDraft([...draft, { exId: e.id, sets: 3, warmup: 1, reps: e.reps, weight: 0, rest: e.rest, active: 90 }]);
    };
    return <>
        <Card>
            <input className="ld-input" value={q} placeholder={t('search')} onChange={(ev) => setQ(ev.target.value)} />
            <div className="ld-chips">
                <Chip active={group === 'all'} onClick={() => setGroup('all')}>{t('all')}</Chip>
                {GROUPS.map((g) => <Chip key={g} active={group === g} onClick={() => setGroup(g)}>{gLabel(g, lang)}</Chip>)}
            </div>
            <div className="ld-chips">
                <Chip active={eq === 'all'} onClick={() => setEq('all')}>{t('equipment')}: {t('all')}</Chip>
                {Object.keys(EQ_LABEL).map((k) => <Chip key={k} active={eq === k} onClick={() => setEq(k)}>{EQ_LABEL[k][lang]}</Chip>)}
            </div>
            <div className="ld-chips">
                <Chip active={level === 'all'} onClick={() => setLevel('all')}>{t('level')}: {t('all')}</Chip>
                {Object.keys(LV_LABEL).map((k) => <Chip key={k} active={level === k} onClick={() => setLevel(k)}>{LV_LABEL[k][lang]}</Chip>)}
            </div>
            <div className="ld-count">{list.length} {t('exercises')}</div>
        </Card>
        <div className="ld-exlist">
            {list.map((e) => <ExerciseCard key={e.id} ex={e} lang={lang} t={t} onOpen={() => setOpen(e)} />)}
        </div>
        <ExerciseSheet ex={open} lang={lang} t={t} onClose={() => setOpen(null)} added={!!open && draft.some((d) => d.exId === open.id)} onAdd={() => { if (open) add(open); setOpen(null); }} />
    </>;
}

export function Builder({ t, lang, draft, setDraft, startSession, go }: P) {
    const db = useDB();
    const [groups, setGroups] = useState<GroupId[]>([]);
    const [count, setCount] = useState(6);
    const [open, setOpen] = useState<Exercise | null>(null);
    const [name, setName] = useState('');
    const pool = useMemo(() => {
        const base = groups.length ? EXERCISES.filter((e) => groups.includes(e.group) && e.group !== 'cardio') : EXERCISES.filter((e) => e.group !== 'cardio');
        return [...base].sort((a, b) => a.tier - b.tier);
    }, [groups]);
    const autoPick = () => {
        const picked: TemplateEntry[] = [];
        const perGroup = Math.max(1, Math.round(count / Math.max(1, groups.length || 3)));
        (groups.length ? groups : (['chest', 'back', 'quads'] as GroupId[])).forEach((g) => {
            pool.filter((e) => e.group === g).slice(0, perGroup).forEach((e) => picked.push({ exId: e.id, sets: 3, warmup: 1, reps: e.reps, weight: 0, rest: e.rest, active: db.settings.activeSet }));
        });
        setDraft(picked.slice(0, count));
    };
    const patch = (i: number, p: Partial<TemplateEntry>) => setDraft(draft.map((d, k) => (k === i ? { ...d, ...p } : d)));
    const move = (i: number, dir: number) => {
        const j = i + dir;
        if (j < 0 || j >= draft.length) return;
        const copy = [...draft];
        const tmp = copy[i]; copy[i] = copy[j]; copy[j] = tmp;
        setDraft(copy);
    };
    const totalSets = draft.reduce((a, d) => a + d.sets, 0);
    return <>
        <Card>
            <div className="ld-card-h">{t('pickGroups')}</div>
            <div className="ld-chips">{GROUPS.filter((g) => g !== 'cardio').map((g) => (
                <Chip key={g} active={groups.includes(g)} onClick={() => setGroups(groups.includes(g) ? groups.filter((x) => x !== g) : [...groups, g])}>{gLabel(g, lang)}</Chip>
            ))}</div>
            <div className="ld-inline">
                <div className="ld-inline-l">{t('howMany')}</div>
                <Num value={count} onChange={setCount} min={1} max={12} />
                <Btn variant="primary" onClick={autoPick}>{t('autoPick')}</Btn>
            </div>
        </Card>
        <Card>
            <div className="ld-card-h">{t('yourWorkout')} · {draft.length} {t('exCount')} · {totalSets} {t('totalSetsWord')}</div>
            {!draft.length ? <p className="ld-p">{t('emptyWorkout')}</p> : null}
            <div className="ld-draft">
                {draft.map((d, i) => {
                    const ex = EX_BY_ID[d.exId];
                    if (!ex) return null;
                    return <div key={`${d.exId}-${i}`} className="ld-draftrow">
                        <div className="ld-draft-head">
                            <div className="ld-draft-fig"><Figure ex={ex} height={64} playing={false} /></div>
                            <div className="ld-draft-txt">
                                <div className="ld-draft-name">{ex.name[lang]}</div>
                                <div className="ld-draft-meta">{gLabel(ex.group, lang)} · {EQ_LABEL[ex.eq][lang]}</div>
                            </div>
                            <div className="ld-draft-btns">
                                <Btn size="sm" ariaLabel="up" onClick={() => move(i, -1)} disabled={i === 0}>↑</Btn>
                                <Btn size="sm" ariaLabel="down" onClick={() => move(i, 1)} disabled={i === draft.length - 1}>↓</Btn>
                                <Btn size="sm" variant="danger" onClick={() => setDraft(draft.filter((_, k) => k !== i))}>×</Btn>
                            </div>
                        </div>
                        <div className="ld-draft-cfg">
                            <label><span>{t('workSets')}</span><Num value={d.sets} onChange={(v) => patch(i, { sets: v })} min={1} max={10} /></label>
                            <label><span>{t('warmupSets')}</span><Num value={d.warmup} onChange={(v) => patch(i, { warmup: v })} min={0} max={5} /></label>
                            <label><span>{t('reps')}</span><Num value={d.reps[0]} onChange={(v) => patch(i, { reps: [v, Math.max(v, d.reps[1])] as [number, number] })} min={1} max={60} /></label>
                            <label><span>{t('weight')} (kg)</span><Num value={d.weight} onChange={(v) => patch(i, { weight: v })} step={2.5} min={0} max={500} /></label>
                            <label><span>{t('restSec')}</span><Num value={d.rest} onChange={(v) => patch(i, { rest: v })} step={15} min={0} max={600} /></label>
                            <label><span>{t('activeSec')}</span><Num value={d.active} onChange={(v) => patch(i, { active: v })} step={5} min={10} max={180} /></label>
                        </div>
                    </div>;
                })}
            </div>
            <div className="ld-row2">
                <input className="ld-input" placeholder={t('newTemplateName')} value={name} onChange={(e) => setName(e.target.value)} />
                <Btn variant="ghost" disabled={!draft.length} onClick={() => {
                    if (!draft.length) return;
                    const tp: Template = { id: uid('tpl'), name: name.trim() || `${t('yourWorkout')} ${db.templates.length + 1}`, at: Date.now(), entries: draft };
                    db.setTemplates([tp, ...db.templates]);
                    setName('');
                }}>{t('saveTemplate')}</Btn>
            </div>
            <Btn variant="primary" size="lg" full disabled={!draft.length} onClick={() => startSession(draft, name.trim() || t('yourWorkout'))}>{t('startWorkout')}</Btn>
        </Card>
        <Card>
            <div className="ld-card-h">{t('exercises')}</div>
            <div className="ld-exlist ld-exlist-compact">
                {pool.slice(0, 40).map((e) => <ExerciseCard key={e.id} ex={e} lang={lang} t={t} onOpen={() => setOpen(e)} />)}
            </div>
        </Card>
        <ExerciseSheet ex={open} lang={lang} t={t} onClose={() => setOpen(null)} added={!!open && draft.some((d) => d.exId === open.id)}
            onAdd={() => { if (!open) return; if (draft.some((d) => d.exId === open.id)) setDraft(draft.filter((d) => d.exId !== open.id)); else setDraft([...draft, { exId: open.id, sets: 3, warmup: 1, reps: open.reps, weight: 0, rest: open.rest, active: 90 }]); setOpen(null); }} />
        <div className="ld-fab-row"><Btn variant="ghost" onClick={() => go('today')}>{t('back')}</Btn></div>
    </>;
}

export function SessionScreen({ t, lang, go }: P) {
    const db = useDB();
    const a = db.active;
    useTick(250);
    const [editing, setEditing] = useState(false);
    const [reps, setReps] = useState(0);
    const [weight, setWeight] = useState(0);
    const [rir, setRir] = useState(2);
    const announced = useRef<number>(-1);
    const now = Date.now();

    useEffect(() => {
        if (!a) return;
        if (a.phase !== 'work' && a.phase !== 'rest') return;
        if (!a.endsAt) return;
        const left = a.endsAt - Date.now();
        if (left <= 0 && announced.current !== a.endsAt) {
            announced.current = a.endsAt;
            beep(a.phase === 'rest' ? 'rest' : 'set', db.settings.sound);
            buzz(db.settings.vibrate, a.phase === 'rest' ? [90, 60, 90] : 50);
        }
    }, [a, now, db.settings.sound, db.settings.vibrate]);

    if (!a) return <Card><div className="ld-card-h">{t('noData')}</div><p className="ld-p">{t('emptyWorkout')}</p><Btn variant="primary" size="lg" full onClick={() => go('build')}>{t('tabBuild')}</Btn></Card>;

    const entry = a.session.entries[a.ex];
    const ex = entry ? EX_BY_ID[entry.exId] : undefined;
    const set = entry ? entry.sets[a.set] : undefined;
    const totalSetsCount = a.session.entries.reduce((n, e) => n + e.sets.length, 0);
    const doneSets = a.session.entries.reduce((n, e) => n + e.sets.filter((s) => s.done).length, 0);
    const remaining = a.endsAt ? Math.max(0, Math.ceil((a.endsAt - now) / 1000)) : 0;
    const elapsed = now - a.startedAt;

    const update = (patch: Partial<Active>) => db.setActive({ ...a, ...patch });
    const openEditor = () => {
        setReps(set ? set.reps : entry.target[0]);
        setWeight(set ? toDisplay(set.weight, db.settings.unit) : 0);
        setRir(set ? set.rir : 2);
        setEditing(true);
    };
    const confirmSet = () => {
        const entries = a.session.entries.map((e, i) => i !== a.ex ? e : {
            ...e, sets: e.sets.map((s, k) => k !== a.set ? s : { reps, weight: toKg(weight, db.settings.unit), rir, at: Date.now(), done: true }),
        });
        const nextEntry = entries[a.ex];
        const isLastSet = a.set + 1 >= nextEntry.sets.length;
        const nextEx = isLastSet ? a.ex + 1 : a.ex;
        const nextSet = isLastSet ? 0 : a.set + 1;
        const finished = nextEx >= entries.length;
        setEditing(false);
        beep('set', db.settings.sound);
        buzz(db.settings.vibrate, 40);
        db.setActive({
            ...a, session: { ...a.session, entries },
            ex: finished ? a.ex : nextEx, set: finished ? a.set : nextSet,
            phase: finished ? 'ready' : 'rest',
            endsAt: finished ? null : Date.now() + nextEntry.rest * 1000,
            pausedLeft: null,
        });
    };
    const startSet = () => update({ phase: 'work', endsAt: Date.now() + (entry.active || 40) * 1000, pausedLeft: null });
    const pause = () => update({ pausedLeft: a.endsAt ? Math.max(0, a.endsAt - Date.now()) : 0, endsAt: null });
    const resume = () => update({ endsAt: Date.now() + (a.pausedLeft || 0), pausedLeft: null });
    const skipRest = () => update({ phase: 'ready', endsAt: null, pausedLeft: null });
    const extend = () => update({ endsAt: (a.endsAt || Date.now()) + 30000 });
    const finish = () => {
        const end = Date.now();
        const s: Session = { ...a.session, end };
        if (s.entries.some((e) => e.sets.some((x) => x.done))) db.addSession(s);
        db.setActive(null);
        go('progress');
    };
    const skipExercise = () => {
        const nx = a.ex + 1;
        if (nx >= a.session.entries.length) { finish(); return; }
        update({ ex: nx, set: 0, phase: 'ready', endsAt: null, pausedLeft: null });
    };

    const paused = a.pausedLeft !== null && a.phase !== 'ready';
    const expired = (a.phase === 'work' || a.phase === 'rest') && a.endsAt !== null && remaining === 0;

    return <>
        <Card className="ld-session-top">
            <div className="ld-session-bar">
                <div>
                    <div className="ld-kicker">{t('elapsed')}</div>
                    <div className="ld-timer-sm" dir="ltr">{fmtDuration(elapsed)}</div>
                </div>
                <div className="ld-session-right">
                    <div className="ld-kicker">{doneSets}/{totalSetsCount} {t('progressSets')}</div>
                    <div className="ld-progress"><div className="ld-progress-fill" style={{ width: `${totalSetsCount ? (doneSets / totalSetsCount) * 100 : 0}%` }} /></div>
                </div>
            </div>
        </Card>

        {!ex ? <Card><p className="ld-p">{t('emptyWorkout')}</p><Btn variant="primary" full onClick={finish}>{t('finish')}</Btn></Card> : <>
            <Card className="ld-session-main">
                <div className="ld-session-exname">{ex.name[lang]}</div>
                <div className="ld-session-meta">{gLabel(ex.group, lang)} · {t('setOf')} {a.set + 1} {t('of')} {entry.sets.length} · {t('target')} <span dir="ltr">{entry.target[0]}-{entry.target[1]}</span></div>
                <div className="ld-fig-hero"><Figure ex={ex} height={200} playing={a.phase === 'ready'} /></div>

                {a.phase === 'rest' ? <div className="ld-phase">
                    <div className="ld-kicker">{expired ? t('restDone') : t('rest')}</div>
                    <div className={`ld-timer${expired ? ' is-done' : ''}`} dir="ltr">{fmtClock(remaining)}</div>
                    <div className="ld-phase-actions">
                        <Btn size="lg" onClick={extend}>{t('add30')}</Btn>
                        <Btn size="lg" variant="ghost" onClick={skipRest}>{t('skipRest')}</Btn>
                    </div>
                    {expired ? <Btn variant="primary" size="lg" full onClick={startSet}>{t('startSet')}</Btn> : null}
                </div> : null}

                {a.phase === 'work' ? <div className="ld-phase">
                    <div className="ld-kicker">{t('setOf')} {a.set + 1} · {t('activeSec')}</div>
                    <div className={`ld-timer${expired ? ' is-done' : ''}`} dir="ltr">{fmtClock(remaining)}</div>
                    <div className="ld-phase-actions">
                        {paused ? <Btn size="lg" variant="ghost" onClick={resume}>{t('resumeTimer')}</Btn> : <Btn size="lg" onClick={pause}>{t('pause')}</Btn>}
                        <Btn size="lg" variant="primary" onClick={openEditor}>{t('completeSet')}</Btn>
                    </div>
                </div> : null}

                {a.phase === 'ready' ? <div className="ld-phase">
                    <div className="ld-target">
                        <div><span>{t('reps')}</span><b dir="ltr">{entry.target[0]}-{entry.target[1]}</b></div>
                        <div><span>{t('weight')}</span><b dir="ltr">{toDisplay(set ? set.weight : 0, db.settings.unit)} {db.settings.unit}</b></div>
                        <div><span>{t('rest')}</span><b dir="ltr">{entry.rest}s</b></div>
                    </div>
                    <Btn variant="primary" size="lg" full onClick={startSet}>{t('startSet')}</Btn>
                </div> : null}
            </Card>

            <Card>
                <div className="ld-row2">
                    <Btn variant="ghost" onClick={skipExercise}>{t('skipExercise')}</Btn>
                    <Btn variant="ghost" onClick={finish}>{t('finish')}</Btn>
                </div>
                <div className="ld-session-list">
                    {a.session.entries.map((e, i) => {
                        const exx = EX_BY_ID[e.exId];
                        return <div key={i} className={`ld-srow${i === a.ex ? ' is-current' : ''}`}>
                            <div className="ld-srow-name">{exx ? exx.name[lang] : e.exId}</div>
                            <div className="ld-srow-sets" dir="ltr">{e.sets.map((s, k) => <span key={k} className={`ld-sdot${s.done ? ' is-done' : ''}`}>{s.done ? s.reps : ''}</span>)}</div>
                        </div>;
                    })}
                </div>
            </Card>
        </>}

        <Sheet open={editing} onClose={() => setEditing(false)} title={t('completeSet')}>
            <div className="ld-editgrid">
                <label><span>{t('actualReps')}</span><Num value={reps} onChange={setReps} min={0} max={100} /></label>
                <label><span>{t('weight')} ({db.settings.unit})</span><Num value={weight} onChange={setWeight} step={db.settings.unit === 'kg' ? 2.5 : 5} min={0} max={600} /></label>
                <label><span>{t('rir')}</span><Num value={rir} onChange={setRir} min={0} max={10} /></label>
            </div>
            <Btn variant="primary" size="lg" full onClick={confirmSet}>{t('completeSet')}</Btn>
        </Sheet>
    </>;
}

export function Cardio({ t, lang }: P) {
    const db = useDB();
    const [kind, setKind] = useState(EXERCISES.filter((e) => e.group === 'cardio')[0].id);
    const [min, setMin] = useState(30);
    const [km, setKm] = useState(0);
    const [hr, setHr] = useState(0);
    const [rpe, setRpe] = useState(5);
    const [incline, setIncline] = useState(0);
    const week = cardioWeek(db.cardio, 8);
    const thisWeek = week[week.length - 1];
    const save = () => {
        const entry: CardioEntry = { id: uid('cd'), at: Date.now(), kind, min, km: km || undefined, hr: hr || undefined, rpe, incline: incline || undefined };
        db.setCardio([entry, ...db.cardio]);
        setKm(0); setHr(0);
    };
    const kinds = EXERCISES.filter((e) => e.group === 'cardio');
    return <>
        <Card>
            <div className="ld-card-h">{t('cardioLog')}</div>
            <div className="ld-chips">{kinds.map((k) => <Chip key={k.id} active={kind === k.id} onClick={() => setKind(k.id)}>{k.name[lang]}</Chip>)}</div>
            <div className="ld-editgrid">
                <label><span>{t('minutes')}</span><Num value={min} onChange={setMin} min={1} max={300} /></label>
                <label><span>{t('distance')}</span><Num value={km} onChange={setKm} step={0.5} min={0} max={100} /></label>
                <label><span>{t('avgHr')}</span><Num value={hr} onChange={setHr} step={5} min={0} max={230} /></label>
                <label><span>{t('incline')}</span><Num value={incline} onChange={setIncline} min={0} max={30} /></label>
                <label><span>{t('rpe')}</span><Num value={rpe} onChange={setRpe} min={1} max={10} /></label>
            </div>
            <Btn variant="primary" size="lg" full onClick={save}>{t('logCardio')}</Btn>
        </Card>
        <Card>
            <div className="ld-card-h">{t('zone2')}</div>
            <p className="ld-p">{t('zone2Body')}</p>
            <div className="ld-zone">
                <div className="ld-zone-row"><span>RPE 4-6 / 10</span><b dir="ltr">60-70% HRmax</b></div>
                <div className="ld-zone-row"><span>{t('thisWeek')}</span><b dir="ltr">{thisWeek.min} min</b></div>
            </div>
        </Card>
        <Card>
            <div className="ld-card-h">{t('cardioPerf')}</div>
            <Bars rows={week.map((w) => ({ label: fmtDate(w.at, lang), value: w.min }))} unit="min" />
            {db.cardio.length ? <div className="ld-list">{db.cardio.slice(0, 10).map((c) => {
                const ex = EX_BY_ID[c.kind];
                return <div key={c.id} className="ld-listrow">
                    <div className="ld-listrow-main"><b>{ex ? ex.name[lang] : c.kind}</b><span>{fmtDate(c.at, lang)} · {c.min} min{c.km ? ` · ${c.km} km` : ''}{c.hr ? ` · ${c.hr} bpm` : ''}</span></div>
                    <div className="ld-listrow-v" dir="ltr">RPE {c.rpe}</div>
                </div>;
            })}</div> : <p className="ld-p">{t('cardioEmpty')}</p>}
        </Card>
    </>;
}

export function Progress({ t, lang }: P) {
    const db = useDB();
    const [exId, setExId] = useState<string>('');
    const [bw, setBw] = useState(0);
    const [bf, setBf] = useState(0);
    const [sleep, setSleep] = useState(7);
    const [fatigue, setFatigue] = useState(3);
    const [soreness, setSoreness] = useState(2);
    const weeks = weeklySets(db.sessions, 8);
    const vol = weeklyVolume(db.sessions, 8);
    const prs = personalRecords(db.sessions);
    const hist = exId ? exerciseHistory(db.sessions, exId) : [];
    const groups = GROUPS.filter((g) => g !== 'cardio');
    const weekSets = setsByGroup(db.sessions, weekStart(Date.now()));
    const prevStart = weekStart(Date.now()) - 7 * DAY;
    const prevSets = setsByGroup(db.sessions, prevStart);
    const prevOnly = Object.keys(prevSets).reduce<Record<string, number>>((acc, k) => { const s = db.sessions.filter((x) => x.at >= prevStart && x.at < weekStart(Date.now())); acc[k] = setsByGroup(s, prevStart)[k] || 0; return acc; }, {});
    const bwSorted = [...db.body].sort((a, b) => a.d.localeCompare(b.d));
    const today = new Date().toISOString().slice(0, 10);
    const sleepSeries = checkinTrend(db.checkins, 14).map((p) => p.v).filter((v): v is number => v !== null);

    return <>
        <div className="ld-stats3">
            <Stat value={db.sessions.length} label={t('sessions')} />
            <Stat value={streakDays(db.sessions)} label={t('streak')} />
            <Stat value={`${Object.values(weekSets).reduce((a, b) => a + b, 0)}`} label={t('weekSets')} />
        </div>
        <Card>
            <div className="ld-card-h">{t('weeklySets')}</div>
            <Bars rows={groups.map((g) => ({ label: gLabel(g, lang), value: weekSets[g] || 0 }))} />
            <div className="ld-cmp">
                <div><span>{t('thisWeek')}</span><b dir="ltr">{Object.values(weekSets).reduce((a, b) => a + b, 0)}</b></div>
                <div><span>{t('prevWeek')}</span><b dir="ltr">{Object.values(prevOnly).reduce((a, b) => a + b, 0)}</b></div>
            </div>
            <p className="ld-note-fine">{t('landmark')}</p>
        </Card>
        <Card>
            <div className="ld-card-h">{t('volumeTrend')}</div>
            <Line points={vol.map((v) => v.v)} height={70} accent />
            <div className="ld-cmp">
                <div><span>{t('thisWeek')}</span><b dir="ltr">{vol[vol.length - 1].v} kg</b></div>
                <div><span>{t('prevWeek')}</span><b dir="ltr">{vol[vol.length - 2] ? vol[vol.length - 2].v : 0} kg</b></div>
            </div>
        </Card>
        <Card>
            <div className="ld-card-h">{t('strength')}</div>
            <select className="ld-input" value={exId} onChange={(e) => setExId(e.target.value)}>
                <option value="">{t('pickExercise')}</option>
                {db.sessions.length ? Array.from(new Set(db.sessions.flatMap((s) => s.entries.map((e) => e.exId)))).map((id) => (
                    <option key={id} value={id}>{exerciseName(id, lang)}</option>
                )) : null}
            </select>
            {exId ? <>
                <Line points={hist.map((h) => h.best)} height={80} accent />
                <div className="ld-cmp">
                    <div><span>{t('e1rm')}</span><b dir="ltr">{hist.length ? r1(hist[hist.length - 1].best) : 0} kg</b></div>
                    <div><span>{t('bestSet')}</span><b dir="ltr">{hist.length ? r1(hist[hist.length - 1].top) : 0} kg</b></div>
                </div>
            </> : <p className="ld-p">{t('pickPrompt')}</p>}
        </Card>
        <Card>
            <div className="ld-card-h">{t('prs')}</div>
            {prs.length ? <div className="ld-list">{prs.slice(0, 8).map((p) => (
                <div key={p.exId} className="ld-listrow">
                    <div className="ld-listrow-main"><b>{exerciseName(p.exId, lang)}</b><span dir="ltr">{r1(p.weight)} kg x {p.reps} · e1RM {p.e1}</span></div>
                    <div className="ld-listrow-v">{fmtDate(p.at, lang)}</div>
                </div>
            ))}</div> : <p className="ld-p">{t('noHistory')}</p>}
        </Card>
        <Card>
            <div className="ld-card-h">{t('bodyweight')}</div>
            {bwSorted.length ? <Line points={bwSorted.map((b) => b.w || 0).filter((v) => v > 0)} height={64} /> : null}
            <div className="ld-editgrid">
                <label><span>{t('bodyweight')} (kg)</span><Num value={bw} onChange={setBw} step={0.5} min={0} max={300} /></label>
                <label><span>{t('bodyFat')}</span><Num value={bf} onChange={setBf} step={0.5} min={0} max={60} /></label>
            </div>
            <Btn onClick={() => { if (bw > 0 || bf > 0) { db.setBody([...db.body.filter((x) => x.d !== today), { d: today, w: bw || undefined, bf: bf || undefined }]); setBw(0); setBf(0); } }}>{t('addEntry')}</Btn>
        </Card>
        <Card>
            <div className="ld-card-h">{t('recovery')}</div>
            {sleepSeries.length > 1 ? <Line points={sleepSeries} height={56} /> : null}
            <div className="ld-editgrid">
                <label><span>{t('sleepH')}</span><Num value={sleep} onChange={setSleep} step={0.5} min={0} max={14} /></label>
                <label><span>{t('fatigue')}</span><Num value={fatigue} onChange={setFatigue} min={1} max={5} /></label>
                <label><span>{t('soreness')}</span><Num value={soreness} onChange={setSoreness} min={1} max={5} /></label>
            </div>
            <Btn onClick={() => { const c: Checkin = { d: today, sleep, fatigue, soreness }; db.setCheckins([...db.checkins.filter((x) => x.d !== today), c]); }}>{t('addEntry')}</Btn>
        </Card>
        <Card>
            <div className="ld-card-h">{t('history')}</div>
            {db.sessions.length ? <div className="ld-list">{db.sessions.slice(0, 12).map((s) => (
                <div key={s.id} className="ld-listrow">
                    <div className="ld-listrow-main"><b>{s.name}</b><span>{fmtDate(s.at, lang)} · {sessionSets(s)} {t('totalSetsWord')} · {s.entries.length} {t('exCount')}</span></div>
                    <div className="ld-listrow-v" dir="ltr">{sessionVolume(s)} kg</div>
                </div>
            ))}</div> : <p className="ld-p">{t('noHistory')}</p>}
        </Card>
    </>;
}

export function SettingsScreen({ t, lang }: P) {
    const db = useDB();
    const s = db.settings;
    const [json, setJson] = useState('');
    const [msg, setMsg] = useState('');
    const set = (p: Partial<Settings>) => db.setSettings({ ...s, ...p });
    const exportJson = () => JSON.stringify({ settings: s, sessions: db.sessions, templates: db.templates, body: db.body, checkins: db.checkins, cardio: db.cardio }, null, 1);
    const doImport = () => {
        try {
            const data = JSON.parse(json) as { sessions?: Session[]; templates?: Template[]; body?: BodyEntry[]; checkins?: Checkin[]; cardio?: CardioEntry[]; settings?: Settings };
            db.replaceAll(data);
            setMsg(t('imported'));
        } catch {
            setMsg(t('invalidJson'));
        }
    };
    const seed = () => {
        db.replaceAll(sampleData());
        setMsg(t('saved'));
    };
    return <>
        <Card>
            <div className="ld-card-h">{t('language')} / {t('theme')}</div>
            <Seg options={[{ id: 'en', label: 'English' }, { id: 'ar', label: 'العربية' }]} value={s.lang} onChange={(v) => set({ lang: v })} />
            <Seg options={[{ id: 'system', label: t('themeSystem') }, { id: 'light', label: t('themeLight') }, { id: 'dark', label: t('themeDark') }]} value={s.theme} onChange={(v) => set({ theme: v })} />
            <Seg options={[{ id: 'kg', label: 'kg' }, { id: 'lb', label: 'lb' }]} value={s.unit} onChange={(v) => set({ unit: v })} />
        </Card>
        <Card>
            <div className="ld-card-h">{t('settings')}</div>
            <div className="ld-editgrid">
                <label><span>{t('restSec')}</span><Num value={s.defaultRest} onChange={(v) => set({ defaultRest: v })} step={15} min={0} max={600} /></label>
                <label><span>{t('activeSec')}</span><Num value={s.activeSet} onChange={(v) => set({ activeSet: v })} step={5} min={10} max={180} /></label>
            </div>
            <Toggle on={s.sound} onChange={(v) => set({ sound: v })} label={t('sound')} />
            <Toggle on={s.vibrate} onChange={(v) => set({ vibrate: v })} label={t('vibration')} />
        </Card>
        <Card>
            <div className="ld-card-h">{t('data')}</div>
            <Btn onClick={() => setJson(exportJson())}>{t('exportData')}</Btn>
            {json ? <>
                <p className="ld-note-fine">{t('exportHint')}</p>
                <textarea className="ld-input ld-ta" value={json} readOnly dir="ltr" rows={6} />
            </> : null}
            <p className="ld-note-fine">{t('importHint')}</p>
            <textarea className="ld-input ld-ta" value={json} onChange={(e) => setJson(e.target.value)} dir="ltr" rows={6} placeholder="{ }" />
            <div className="ld-row2">
                <Btn onClick={doImport}>{t('import')}</Btn>
                <Btn variant="ghost" onClick={seed}>{t('sample')}</Btn>
            </div>
            <p className="ld-note-fine">{t('sampleHint')}</p>
            {msg ? <p className="ld-msg">{msg}</p> : null}
        </Card>
        <Card>
            <div className="ld-card-h">{t('credits')}</div>
            <p className="ld-p">{t('creditsBody')}</p>
            <p className="ld-note-fine">Everkinetic · https://everkinetic.com · CC BY-SA 4.0 · https://creativecommons.org/licenses/by-sa/4.0/</p>
        </Card>
    </>;
}
