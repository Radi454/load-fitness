import React, { useMemo, useState } from 'react';
import { Btn, Card, Chip, Num, Sheet } from '../ui';
import { useDB } from '../lib/store';
import { EXERCISES, EX_BY_ID } from '../data/exercises';
import { PROGRAMS, PROGRAM_BY_ID } from '../data/programs';
import { estimateMinutes } from '../lib/plan';
import { fmtDate, uid } from '../lib/logic';
import type { GroupId, Lang, Template, TemplateEntry } from '../lib/types';
import { GROUPS } from '../lib/types';
import type { ShellProps } from '../App';
import { ExerciseCard, ExerciseSheet, eqLabel, gLabel } from './shared';
import { countPhrase } from '../i18n';

const DAY_NAMES = { en: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], ar: ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'] };

export function weekSchedule(planId: string): { at: number; dayIndex: number | null }[] {
    const plan = PROGRAM_BY_ID[planId];
    if (!plan) return [];
    const count = plan.days.length;
    const offsets = count === 3 ? [0, 2, 4] : count === 4 ? [0, 1, 3, 4] : Array.from({ length: count }, (_, i) => i);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const rows: { at: number; dayIndex: number | null }[] = [];
    for (let i = 0; i < 7; i += 1) {
        const at = today.getTime() + i * 86400000;
        const slot = offsets.indexOf(i);
        rows.push({ at, dayIndex: slot >= 0 ? slot : null });
    }
    return rows;
}

export function Plans({ t, lang, go, startSession }: ShellProps) {
    const db = useDB();
    const [previewId, setPreviewId] = useState<string | null>(null);
    const [builder, setBuilder] = useState(false);
    const plan = db.settings.planId ? PROGRAM_BY_ID[db.settings.planId] : null;
    const dayIndex = plan ? db.settings.planDay % plan.days.length : 0;

    const startDay = (pId: string, idx: number) => {
        const p = PROGRAM_BY_ID[pId];
        if (!p) return;
        const day = p.days[idx];
        const entries: TemplateEntry[] = day.entries.map((e) => {
            const ex = EX_BY_ID[e.exId];
            const needs = ex ? ex.eq : 'bodyweight';
            const has = db.settings.equipment.includes(needs) || needs === 'bodyweight';
            return {
                exId: has ? e.exId : (e.alt || e.exId),
                sets: e.sets, warmup: e.warmup, reps: e.reps, weight: e.weight, rest: e.rest, active: e.active,
            };
        });
        startSession(entries, day.name[lang], { id: pId, day: idx });
    };

    return <>
        {plan ? <Card className="ld-hero">
            <div className="ld-hero-top">
                <div className="ld-kicker">{t('tabPlans')} · {t('cycle')} {db.settings.planCycle}</div>
                <div className="ld-hero-title">{plan.name[lang]}</div>
                <div className="ld-hero-meta">{countPhrase(lang, plan.days.length, 'session')} · {t('aboutMin')} {countPhrase(lang, plan.minutes, 'minute')} · {plan.level === 'beginner' ? t('levelQ') + ': ' + t('themeLight') : ''}</div>
                <p className="ld-p">{plan.desc[lang]}</p>
            </div>
            <div className="ld-kicker">{t('planProgress')} {dayIndex + 1} {t('ofWord')} {plan.days.length} · {t('planNext')}: {plan.days[dayIndex].name[lang]}</div>
            <Btn variant="primary" size="lg" full onClick={() => startDay(plan.id, dayIndex)}>{t('startNext')}</Btn>
        </Card> : <Card>
            <div className="ld-card-h">{t('noPlan')}</div>
            <p className="ld-p">{t('choosePlan')}</p>
        </Card>}

        <Card>
            <div className="ld-card-h">{t('planWeek')}</div>
            <div className="ld-week">
                {weekSchedule(db.settings.planId || PROGRAMS[0].id).map((row, i) => {
                    const d = new Date(row.at);
                    const dayName = DAY_NAMES[lang][d.getDay()];
                    const planDay = row.dayIndex !== null && db.settings.planId ? PROGRAM_BY_ID[db.settings.planId]?.days[row.dayIndex] : null;
                    const isNext = row.dayIndex !== null && planDay && row.dayIndex === dayIndex;
                    return <div key={i} className={`ld-week-row${isNext ? ' is-next' : ''}`}>
                        <span className="ld-week-d">{i === 0 ? t('planToday') : dayName}</span>
                        <span className="ld-week-n">{planDay ? planDay.name[lang] : t('planRest')}</span>
                        {isNext ? <span className="ld-week-b">{t('planNext')}</span> : null}
                    </div>;
                })}
            </div>
        </Card>

        <Card>
            <div className="ld-card-h">{t('choosePlan')}</div>
            <div className="ld-plan-list">
                {PROGRAMS.map((p) => (
                    <div key={p.id} className={`ld-plan-row${db.settings.planId === p.id ? ' is-on' : ''}`}>
                        <div className="ld-plan-txt">
                            <div className="ld-plan-name">{p.name[lang]}</div>
                            <div className="ld-plan-meta">{countPhrase(lang, p.days.length, 'session')} · {t('aboutMin')} {countPhrase(lang, p.minutes, 'minute')}</div>
                        </div>
                        <div className="ld-plan-btns">
                            <Btn size="sm" onClick={() => setPreviewId(p.id)}>{t('planWeek')}</Btn>
                            {db.settings.planId === p.id
                                ? <span className="ld-tag ld-tag-1">{t('selected')}</span>
                                : <Btn size="sm" variant="primary" onClick={() => db.setSettings({ ...db.settings, planId: p.id, planDay: 0, planCycle: 1 })}>{t('usePlan')}</Btn>}
                        </div>
                    </div>
                ))}
            </div>
        </Card>

        <Card>
            <div className="ld-card-h">{t('myTemplates')}</div>
            {db.templates.length ? <div className="ld-tpls">{db.templates.map((tp) => (
                <div key={tp.id} className="ld-tpl">
                    <div className="ld-tpl-name">{tp.name}</div>
                    <div className="ld-tpl-meta">{countPhrase(lang, tp.entries.length, 'exercise')} · {countPhrase(lang, estimateMinutes(tp.entries), 'minute')}</div>
                    <div className="ld-tpl-actions">
                        <Btn size="sm" variant="primary" onClick={() => startSession(tp.entries, tp.name)}>{t('startWorkout')}</Btn>
                        <Btn size="sm" variant="danger" onClick={() => db.setTemplates(db.templates.filter((x) => x.id !== tp.id))}>{t('delete')}</Btn>
                    </div>
                </div>
            ))}</div> : <p className="ld-p">{t('noTemplates')}</p>}
            <Btn variant="ghost" full onClick={() => setBuilder(true)}>{t('buildOwn')}</Btn>
        </Card>

        <Sheet open={!!previewId} onClose={() => setPreviewId(null)} title={t('planWeek')}>
            {previewId ? <PlanPreview planId={previewId} t={t} lang={lang} onUse={() => { db.setSettings({ ...db.settings, planId: previewId, planDay: 0, planCycle: 1 }); setPreviewId(null); }} /> : null}
        </Sheet>

        <Sheet open={builder} onClose={() => setBuilder(false)} title={t('buildOwn')}>
            <Builder t={t} lang={lang} onStart={(entries, name) => { setBuilder(false); startSession(entries, name); }} />
        </Sheet>
    </>;
}

function PlanPreview({ planId, t, lang, onUse }: { planId: string; t: ShellProps['t']; lang: Lang; onUse: () => void }) {
    const plan = PROGRAM_BY_ID[planId];
    if (!plan) return null;
    return <>
        <div className="ld-plan-name">{plan.name[lang]}</div>
        <p className="ld-p">{plan.desc[lang]}</p>
        <div className="ld-kv">
            <div><span>{t('kvSessions')}</span><b dir="ltr">{countPhrase(lang, plan.days.length, 'session')}</b></div>
            <div><span>{t('sessionLength')}</span><b dir="ltr">{countPhrase(lang, plan.minutes, 'minute')}</b></div>
            <div><span>{t('equipment')}</span><b>{plan.equipment.map((e) => eqLabel(e, lang)).join(lang === 'ar' ? '، ' : ', ')}</b></div>
        </div>
        <div className="ld-week">
            {plan.days.map((d, i) => (
                <div key={d.id} className="ld-week-row">
                    <span className="ld-week-d">{i + 1}</span>
                    <span className="ld-week-n">{d.name[lang]}</span>
                    <span className="ld-week-x">{countPhrase(lang, d.entries.length, 'exercise')}</span>
                </div>
            ))}
        </div>
        <Btn variant="primary" size="lg" full onClick={onUse}>{t('usePlan')}</Btn>
    </>;
}

function Builder({ t, lang, onStart }: { t: ShellProps['t']; lang: Lang; onStart: (entries: TemplateEntry[], name: string) => void }) {
    const db = useDB();
    const [groups, setGroups] = useState<GroupId[]>(['chest', 'back']);
    const [count, setCount] = useState(5);
    const [draft, setDraft] = useState<TemplateEntry[]>([]);
    const [name, setName] = useState('');
    const [open, setOpen] = useState<string | null>(null);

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

    const saveTemplate = () => {
        const tp: Template = { id: uid('tpl'), name: name.trim() || `${t('yourWorkout')} ${db.templates.length + 1}`, at: Date.now(), entries: draft };
        db.setTemplates([tp, ...db.templates]);
        setName('');
    };

    return <>
        <div className="ld-chips">{GROUPS.filter((g) => g !== 'cardio').map((g) => (
            <Chip key={g} active={groups.includes(g)} onClick={() => setGroups(groups.includes(g) ? groups.filter((x) => x !== g) : [...groups, g])}>{gLabel(g, lang)}</Chip>
        ))}</div>
        <div className="ld-inline">
            <div className="ld-inline-l">{t('howMany')}</div>
            <Num value={count} onChange={setCount} min={1} max={12} label={t('howMany')} />
            <Btn variant="primary" onClick={autoPick}>{t('autoPick')}</Btn>
        </div>
        <div className="ld-card-h">{t('yourWorkout')} · {countPhrase(lang, draft.length, 'exercise')} · {countPhrase(lang, estimateMinutes(draft), 'minute')}</div>
        {!draft.length ? <p className="ld-p">{t('emptyWorkout')}</p> : null}
        <div className="ld-draft">
            {draft.map((d, i) => {
                const ex = EX_BY_ID[d.exId];
                if (!ex) return null;
                return <div key={`${d.exId}-${i}`} className="ld-draftrow">
                    <div className="ld-draft-head">
                        <div className="ld-draft-txt">
                            <div className="ld-draft-name">{ex.name[lang]}</div>
                            <div className="ld-draft-meta">{gLabel(ex.group, lang)} · {eqLabel(ex.eq, lang)}</div>
                        </div>
                        <Btn size="sm" variant="danger" ariaLabel={t('remove')} onClick={() => setDraft(draft.filter((_, k) => k !== i))}>×</Btn>
                    </div>
                </div>;
            })}
        </div>
        <div className="ld-row2">
            <input className="ld-input" placeholder={t('newTemplateName')} value={name} onChange={(e) => setName(e.target.value)} />
            <Btn onClick={saveTemplate} disabled={!draft.length}>{t('saveTemplate')}</Btn>
        </div>
        <Btn variant="primary" size="lg" full disabled={!draft.length} onClick={() => onStart(draft, name.trim() || t('yourWorkout'))}>{t('startWorkout')}</Btn>
        <div className="ld-exlist ld-exlist-compact">
            {pool.slice(0, 30).map((e) => <ExerciseCard key={e.id} ex={e} lang={lang} t={t} onOpen={() => setOpen(e.id)} />)}
        </div>
        <ExerciseSheet ex={open ? EX_BY_ID[open] : null} lang={lang} t={t} onClose={() => setOpen(null)}
            added={!!open && draft.some((d) => d.exId === open)}
            onAdd={() => {
                if (!open) return;
                const ex = EX_BY_ID[open];
                if (draft.some((d) => d.exId === open)) setDraft(draft.filter((d) => d.exId !== open));
                else setDraft([...draft, { exId: open, sets: 3, warmup: 1, reps: ex.reps, weight: 0, rest: ex.rest, active: db.settings.activeSet }]);
                setOpen(null);
            }} />
    </>;
}

export { fmtDate };
