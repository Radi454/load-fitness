import { useMemo, useState } from 'react';
import { Btn, Card, Chip, Cta, Group, Icon, PageTitle, Row, SessionCard, Sheet } from '../ui';
import { useDB } from '../lib/store';
import { EX_BY_ID } from '../data/exercises';
import { PROGRAMS, PROGRAM_BY_ID } from '../data/programs';
import { buildSession, estimateMinutes, prepareDay, trimToMinutes } from '../lib/plan';
import { fmtDate } from '../lib/logic';
import type { Lang, TemplateEntry } from '../lib/types';
import { GROUPS } from '../lib/types';
import type { ShellProps } from '../App';
import { EditSession } from './EditSession';
import { eqLabel, gLabel, sessionName } from './shared';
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

/* خططي: the next session is the screen. The full schedule, the library and the
 * builder are one press away instead of stacked under it, and the next-session
 * preview the plan keeps is still here. Every number comes from prepareDay, the
 * same call اليوم reads, so the two destinations cannot disagree about what the
 * next session is or how long it takes. */
export function Plans({ t, lang, go, startSession, previewNext }: ShellProps) {
    const db = useDB();
    const [previewId, setPreviewId] = useState<string | null>(null);
    const [scheduleOpen, setScheduleOpen] = useState(false);
    /* The session editor lives here now: composing a session is خططي's job, and
       اليوم is the day's card and the week. */
    const [focus, setFocus] = useState<string[]>(['chest', 'back']);
    const [entries, setEntries] = useState<TemplateEntry[] | null>(null);
    const [editOpen, setEditOpen] = useState(false);
    const plan = db.settings.planId ? PROGRAM_BY_ID[db.settings.planId] : null;
    const dayIndex = plan ? db.settings.planDay % plan.days.length : 0;

    /* The day as this device would actually run it: equipment swapped, and
       shortened to the session length the person set. */
    const prepared = useMemo(() => (plan ? prepareDay({
        programId: plan.id, dayIndex, owned: db.settings.equipment, level: db.settings.level, minutes: db.settings.timeMin,
    }) : null), [plan, dayIndex, db.settings.equipment, db.settings.level, db.settings.timeMin]);

    const suggestion = useMemo(() => buildSession({
        owned: db.settings.equipment,
        minutes: db.settings.timeMin,
        level: db.settings.level,
        focus: focus as never,
        activeSet: db.settings.activeSet,
    }), [db.settings.equipment, db.settings.timeMin, db.settings.level, db.settings.activeSet, focus]);
    const customEntries = entries || suggestion.entries;
    const customMinutes = estimateMinutes(customEntries);

    const nextTitle = prepared && prepared.entries.length ? sessionName(prepared.entries, lang) : (plan ? plan.days[dayIndex].name[lang] : '');
    const nextMeta = prepared && prepared.entries.length
        ? `${countPhrase(lang, prepared.minutes, 'minute')} · ${countPhrase(lang, prepared.entries.length, 'exercise')}`
        : '';

    const startNext = () => {
        if (!plan || !prepared || !prepared.entries.length) return;
        startSession(prepared.entries, nextTitle, { id: plan.id, day: dayIndex });
    };

    return <>
        <PageTitle title={t('tabPlans')} sub={plan ? plan.name[lang] : undefined} />

        {db.active ? <SessionCard
            live
            kicker={t('activeSession')}
            title={db.active.session.name}
            action={<>
                <Cta onClick={() => go('session')}>{t('resumeWorkout')}<Icon name="chevron" size={16} /></Cta>
                {previewNext ? <Cta quiet onClick={previewNext}>{t('nextPreview')}</Cta> : null}
            </>}
        /> : null}

        {plan && prepared && prepared.entries.length ? <SessionCard
            kicker={t('planNext')}
            title={nextTitle}
            meta={nextMeta}
            figure={prepared.entries[0] ? prepared.entries[0].exId : undefined}
            action={<>
                <Cta onClick={startNext} ariaLabel={t('startNext')}>{t('startNext')}<Icon name="chevron" size={16} /></Cta>
                {previewNext ? <Cta quiet onClick={previewNext}>{t('nextPreview')}</Cta> : null}
            </>}
        /> : null}

        <Group>
            <Row icon="plans" title={t('planWeek')} meta={t('fullScheduleHint')} onClick={() => setScheduleOpen(true)} />
            <Row icon="library" title={t('tabLibrary')} meta={t('exercisesTitle')} onClick={() => go('library')} />
            <Row icon="bolt" title={t('buildOwn')} onClick={() => go('build')} />
        </Group>

        <Card>
            <div className="ld-card-hrow">
                <div className="ld-card-h">{t('editSession')}</div>
                <button type="button" className="ld-mini-btn" onClick={() => go('settings')}>{t('settings')}</button>
            </div>
            <div className="ld-chips ld-chips-scroll">
                {GROUPS.filter((g) => g !== 'cardio').map((g) => (
                    <Chip key={g} active={focus.includes(g)} onClick={() => setFocus(focus.includes(g) ? focus.filter((x) => x !== g) : [...focus, g])}>{gLabel(g, lang)}</Chip>
                ))}
            </div>
            <p className="ld-note-fine">
                {sessionName(customEntries, lang)} · {countPhrase(lang, customEntries.length, 'exercise')} · {t('aboutMin')} {countPhrase(lang, customMinutes, 'minute')}
            </p>
            {suggestion.shortfall ? <p className="ld-note-fine">{t('couldNotFill')} {countPhrase(lang, suggestion.shortfall.available, 'exercise')}. {t('relaxHint')}</p> : null}
            {customMinutes > db.settings.timeMin ? <div className="ld-fitbox">
                <div className="ld-warn-h">{t('overBudget')}</div>
                <p className="ld-note-fine">{t('overBudgetHint')}</p>
                <Btn size="sm" variant="primary" onClick={() => setEntries(trimToMinutes(customEntries, db.settings.timeMin))}>{t('shortenTo')} {countPhrase(lang, db.settings.timeMin, 'minute')}</Btn>
            </div> : null}
            <div className="ld-row2">
                <Btn variant="primary" size="lg" full disabled={!customEntries.length} onClick={() => startSession(customEntries, sessionName(customEntries, lang))}>{t('quickStart')}</Btn>
                <Btn variant="ghost" size="lg" onClick={() => setEditOpen(true)} disabled={!customEntries.length}>{t('editSessionList')}</Btn>
            </div>
        </Card>

        {db.templates.length ? <Card>
            <div className="ld-card-h">{t('myTemplates')}</div>
            <div className="ld-tpls">{db.templates.map((tp) => (
                <div key={tp.id} className="ld-tpl">
                    <div className="ld-tpl-name">{tp.name}</div>
                    <div className="ld-tpl-meta">{countPhrase(lang, tp.entries.length, 'exercise')} · {countPhrase(lang, estimateMinutes(tp.entries), 'minute')}</div>
                    <div className="ld-tpl-actions">
                        <Btn size="sm" variant="primary" onClick={() => startSession(tp.entries, tp.name)}>{t('startWorkout')}</Btn>
                        <Btn size="sm" variant="danger" onClick={() => db.deleteTemplate(tp.id)}>{t('delete')}</Btn>
                    </div>
                </div>
            ))}</div>
            <Btn variant="ghost" full onClick={() => go('build')}>{t('buildOwn')}</Btn>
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
                                : <Btn size="sm" variant="primary" onClick={() => db.patchSettings({ planId: p.id, planDay: 0, planCycle: 1 })}>{t('usePlan')}</Btn>}
                        </div>
                    </div>
                ))}
            </div>
        </Card>

        {/* The full schedule is asked for, not always on screen. */}
        <Sheet open={scheduleOpen} onClose={() => setScheduleOpen(false)} title={t('planWeek')}
            subtitle={plan ? `${t('planProgress')} ${dayIndex + 1} ${t('ofWord')} ${plan.days.length}` : undefined}>
            {plan ? <>
                <div className="ld-week">
                    {weekSchedule(plan.id).map((row, i) => {
                        const d = new Date(row.at);
                        const dayName = DAY_NAMES[lang][d.getDay()];
                        const planDay = row.dayIndex !== null ? plan.days[row.dayIndex] : null;
                        const isNext = row.dayIndex !== null && row.dayIndex === dayIndex;
                        return <div key={i} className={`ld-week-row${isNext ? ' is-next' : ''}`}>
                            <span className="ld-week-d">{i === 0 ? t('planToday') : dayName}</span>
                            <span className="ld-week-n">{planDay ? planDay.name[lang] : t('planRest')}</span>
                            {isNext ? <span className="ld-week-b">{t('planNext')}</span> : null}
                        </div>;
                    })}
                </div>
                {prepared ? <div className="ld-hero-list">
                    {prepared.entries.map((e) => <span key={e.exId} className="ld-hero-pill">{EX_BY_ID[e.exId]?.name[lang] || e.exId}</span>)}
                </div> : null}
                {prepared && prepared.replaced.length ? <p className="ld-note-fine">{t('swappedForEquipment')} {prepared.replaced.map((r) => `${EX_BY_ID[r.from]?.name[lang] || r.from} ← ${EX_BY_ID[r.to]?.name[lang] || r.to}`).join(' · ')}</p> : null}
                {prepared && prepared.dropped.length ? <p className="ld-note-fine">{t('droppedForEquipment')} {prepared.dropped.map((d) => EX_BY_ID[d]?.name[lang] || d).join(' · ')}</p> : null}
                {prepared && prepared.trimmed ? <p className="ld-note-fine">{t('shortenedToFit')}</p> : null}
                <Btn variant="primary" size="lg" full onClick={() => { setScheduleOpen(false); startNext(); }}>{t('startNext')}</Btn>
            </> : null}
        </Sheet>

        <EditSession open={editOpen} onClose={() => setEditOpen(false)} entries={customEntries}
            onApply={(next) => { setEntries(next); setEditOpen(false); }}
            onStart={(next) => { setEditOpen(false); startSession(next, sessionName(next, lang)); }} t={t} lang={lang} />

        <Sheet open={!!previewId} onClose={() => setPreviewId(null)} title={t('planWeek')}>
            {previewId ? <PlanPreview planId={previewId} t={t} lang={lang} onUse={() => { db.patchSettings({ planId: previewId, planDay: 0, planCycle: 1 }); setPreviewId(null); }} /> : null}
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
