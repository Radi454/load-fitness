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

export function Plans({ t, lang, go, startSession, previewNext }: ShellProps) {
    const db = useDB();
    const [previewId, setPreviewId] = useState<string | null>(null);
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
        <section className="ld-section">
            <div className="ld-section-k">{t('tabPlans')}</div>
            <div className="ld-section-t">
                <span>{t('plansTitle')}</span>
                <span className="ld-section-m">{plan ? plan.name[lang] : t('noPlan')}</span>
            </div>
        </section>

        <Card>
            <div className="ld-card-hrow">
                <div className="ld-card-h">{t('buildOwn')}</div>
                <Btn size="sm" variant="primary" onClick={() => go('build')}>{t('tabBuild')}</Btn>
            </div>
            <p className="ld-note-fine">{t('buildOwnHint')}</p>
        </Card>

        {db.active ? <Card className="ld-hero">
            <div className="ld-kicker">{t('activeSession')}</div>
            <div className="ld-hero-title">{db.active.session.name}</div>
            <Btn variant="primary" size="lg" full onClick={() => go('session')}>{t('resumeWorkout')}</Btn>
            {previewNext ? <Btn variant="ghost" full onClick={previewNext}>{t('nextPreview')}</Btn> : null}
        </Card> : null}

        {plan ? <Card className="ld-hero">
            <div className="ld-hero-top">
                <div className="ld-kicker">{t('tabPlans')} · {t('cycle')} {db.settings.planCycle}</div>
                <div className="ld-hero-title">{plan.name[lang]}</div>
                <div className="ld-hero-meta">{countPhrase(lang, plan.days.length, 'session')} · {t('aboutMin')} {countPhrase(lang, plan.minutes, 'minute')} · {plan.level === 'beginner' ? t('levelQ') + ': ' + t('themeLight') : ''}</div>
                <p className="ld-p">{plan.desc[lang]}</p>
            </div>
            <div className="ld-kicker">{t('planProgress')} {dayIndex + 1} {t('ofWord')} {plan.days.length} · {t('planNext')}: {plan.days[dayIndex].name[lang]}</div>
            {db.active
                ? <Btn variant="primary" size="lg" full onClick={() => go('session')}>{t('resumeWorkout')}</Btn>
                : <Btn variant="primary" size="lg" full onClick={() => startDay(plan.id, dayIndex)}>{t('startNext')}</Btn>}
        </Card> : <Card>
            <div className="ld-card-h">{t('noPlan')}</div>
            <p className="ld-p">{t('choosePlan')}</p>
        </Card>}

        {plan ? <Card>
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
        </Card> : null}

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
            <Btn variant="ghost" full onClick={() => go('build')}>{t('buildOwn')}</Btn>
        </Card>

        <Sheet open={!!previewId} onClose={() => setPreviewId(null)} title={t('planWeek')}>
            {previewId ? <PlanPreview planId={previewId} t={t} lang={lang} onUse={() => { db.setSettings({ ...db.settings, planId: previewId, planDay: 0, planCycle: 1 }); setPreviewId(null); }} /> : null}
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

export { fmtDate };
