import { useMemo, useState } from 'react';
import { Btn, Card, Chip, Cta, Group, Icon, PageTitle, Row, SessionCard, Sheet } from '../ui';
import { useDB } from '../lib/store';
import { EX_BY_ID } from '../data/exercises';
import { PROGRAMS, PROGRAM_BY_ID } from '../data/programs';
import { estimateMinutes, prepareDay } from '../lib/plan';
import { fmtDate } from '../lib/logic';
import type { Lang } from '../lib/types';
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
 * same draft اليوم reads, so the two destinations cannot disagree about what the
 * next session is or how long it takes. */
export function Plans({ t, lang, go, startSession, previewNext }: ShellProps) {
    const db = useDB();
    const [previewId, setPreviewId] = useState<string | null>(null);
    const [scheduleOpen, setScheduleOpen] = useState(false);
    const [editOpen, setEditOpen] = useState(false);
    /* The one session, from the store: اليوم, this screen and «بداية سريعة» all read
       it, so the muscle picker here changes what اليوم offers, and a reload comes
       back to the same list. */
    const draft = db.planDraft;
    const plan = db.settings.planId ? PROGRAM_BY_ID[db.settings.planId] : null;
    const dayIndex = plan ? db.settings.planDay % plan.days.length : 0;
    const customEntries = draft.entries;
    const customMinutes = draft.minutes;

    /* What the plan day resolves to on this equipment, for the notes under the
       schedule: which movements were swapped and which were dropped. The list
       itself is the draft's, so there is one answer to «what am I doing». */
    const prepared = useMemo(() => (draft.plan ? prepareDay({
        programId: draft.plan.id, dayIndex: draft.plan.day, owned: db.settings.equipment, level: db.settings.level,
    }) : null), [draft.plan, db.settings.equipment, db.settings.level]);

    const nextTitle = sessionName(draft.entries, lang);
    const nextMeta = `${countPhrase(lang, draft.minutes, 'minute')} · ${countPhrase(lang, draft.entries.length, 'exercise')}`;

    const startNext = () => {
        if (!draft.entries.length) return;
        startSession(draft.entries, nextTitle, draft.plan);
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

        {draft.entries.length ? <SessionCard
            kicker={draft.plan ? t('planNext') : t('freeSession')}
            title={nextTitle}
            meta={<span data-draft-minutes={draft.minutes} data-draft-fits={draft.fits ? '1' : '0'} data-draft-exercises={draft.entries.length} data-draft-ex={draft.entries.map((e) => e.exId).join(',')}>
                {nextMeta}
            </span>}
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
                    <Chip key={g} active={draft.focus.includes(g)} onClick={() => db.composeDraft(draft.focus.includes(g) ? draft.focus.filter((x) => x !== g) : [...draft.focus, g])}>{gLabel(g, lang)}</Chip>
                ))}
            </div>
            <p className="ld-note-fine" data-draft-minutes={draft.minutes} data-draft-fits={draft.fits ? '1' : '0'} data-draft-exercises={draft.entries.length} data-draft-ex={draft.entries.map((e) => e.exId).join(',')}>
                {sessionName(customEntries, lang)} · {countPhrase(lang, customEntries.length, 'exercise')} · {t('aboutMin')} {countPhrase(lang, customMinutes, 'minute')}
            </p>
            {draft.shortfall ? <p className="ld-note-fine">{t('couldNotFill')} {countPhrase(lang, draft.shortfall.available, 'exercise')}. {t('relaxHint')}</p> : null}
            {/* The time asked for cannot be met at the floor of the rule: say what the
                session really takes before the start, and do not offer a shorten that
                cannot get there. */}
            {!draft.fits ? <div className="ld-fitbox" data-draft-short="1">
                <div className="ld-warn-h">{t('minDuration')} {countPhrase(lang, draft.minutes, 'minute')}</div>
                <p className="ld-note-fine">{t('minDurationHint')}</p>
            </div> : customMinutes > draft.budget ? <div className="ld-fitbox">
                <div className="ld-warn-h">{t('overBudget')}</div>
                <p className="ld-note-fine">{t('overBudgetHint')}</p>
                <Btn size="sm" variant="primary" onClick={() => db.fitDraft()}>{t('shortenTo')} {countPhrase(lang, draft.budget, 'minute')}</Btn>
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
                {draft.entries.length ? <div className="ld-hero-list">
                    {draft.entries.map((e) => <span key={e.exId} className="ld-hero-pill">{EX_BY_ID[e.exId]?.name[lang] || e.exId}</span>)}
                </div> : null}
                {prepared && prepared.replaced.length ? <p className="ld-note-fine">{t('swappedForEquipment')} {prepared.replaced.map((r) => `${EX_BY_ID[r.from]?.name[lang] || r.from} ← ${EX_BY_ID[r.to]?.name[lang] || r.to}`).join(' · ')}</p> : null}
                {prepared && prepared.dropped.length ? <p className="ld-note-fine">{t('droppedForEquipment')} {prepared.dropped.map((d) => EX_BY_ID[d]?.name[lang] || d).join(' · ')}</p> : null}
                {draft.trimmed || draft.setsReduced ? <p className="ld-note-fine">{t('shortenedToFit')}</p> : null}
                <Btn variant="primary" size="lg" full onClick={() => { setScheduleOpen(false); startNext(); }}>{t('startNext')}</Btn>
            </> : null}
        </Sheet>

        <EditSession open={editOpen} onClose={() => setEditOpen(false)} entries={customEntries}
            onApply={(next) => { db.editDraft(next); setEditOpen(false); }}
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
