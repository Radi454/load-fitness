import React, { useMemo, useState } from 'react';
import { Btn, Card, Chip, Stat, Sheet } from '../ui';
import { useDB } from '../lib/store';
import { buildSession, estimateMinutes, lastPerformance } from '../lib/plan';
import { EX_BY_ID } from '../data/exercises';
import { metaOf } from '../data/extra';
import { PROGRAM_BY_ID } from '../data/programs';
import { fmtDate, sessionsThisWeek, setsByGroup, streakDays, weekStart } from '../lib/logic';
import type { TemplateEntry } from '../lib/types';
import { GROUPS } from '../lib/types';
import type { ShellProps } from '../App';
import { gLabel } from './shared';
import { EditSession } from './EditSession';
import { Cardio } from './Cardio';
import { countLabel, countPhrase, dualText, streakLabel } from '../i18n';

export function Today({ t, lang, go, startSession }: ShellProps) {
    const db = useDB();
    const [editOpen, setEditOpen] = useState(false);
    const [cardioOpen, setCardioOpen] = useState(false);
    const [focus, setFocus] = useState<string[]>([]);
    const [entries, setEntries] = useState<TemplateEntry[] | null>(null);

    const plan = db.settings.planId ? PROGRAM_BY_ID[db.settings.planId] : null;
    const dayIndex = plan ? db.settings.planDay % plan.days.length : 0;
    const planDay = plan ? plan.days[dayIndex] : null;

    const suggestion = useMemo(() => buildSession({
        owned: db.settings.equipment,
        minutes: db.settings.timeMin,
        level: db.settings.level,
        focus: focus as never,
        activeSet: db.settings.activeSet,
    }), [db.settings.equipment, db.settings.timeMin, db.settings.level, db.settings.activeSet, focus]);

    const sessionEntries = entries || suggestion.entries;
    const minutes = estimateMinutes(sessionEntries);
    const weekSets = Object.values(setsByGroup(db.sessions, weekStart(Date.now()))).reduce((a, b) => a + b, 0);
    const last = db.sessions[0];

    const startPlan = () => {
        if (!plan || !planDay) return;
        const built: TemplateEntry[] = planDay.entries.map((e) => {
            const meta = EX_BY_ID[e.exId] ? metaOf(EX_BY_ID[e.exId]) : null;
            const usable = !meta || meta.needs.every((n) => db.settings.equipment.includes(n as never) || (n === 'surface' && db.settings.equipment.includes('bench')) || (n === 'incline-bench' && db.settings.equipment.includes('bench')));
            const exId = usable ? e.exId : (e.alt || e.exId);
            return { exId, sets: e.sets, warmup: e.warmup, reps: e.reps, weight: e.weight, rest: e.rest, active: e.active };
        });
        startSession(built, planDay.name[lang], { id: plan.id, day: dayIndex });
    };

    const startSuggested = () => startSession(sessionEntries, sessionTitle(), undefined);

    const sessionTitle = () => {
        const groups = sessionEntries.map((e) => (EX_BY_ID[e.exId] ? EX_BY_ID[e.exId].group : 'core'));
        const uniq = groups.filter((g, i) => groups.indexOf(g) === i);
        if (uniq.length >= 4) return lang === 'ar' ? 'جسم كامل' : 'Full body';
        return uniq.map((g) => gLabel(g, lang)).join(lang === 'ar' ? ' و' : ' & ');
    };

    const active = db.active;
    const activeEntry = active ? active.session.entries[active.ex] : null;

    return <>
        {db.writeError ? <Card className="ld-warn">
            <div className="ld-warn-h">{t('writeFailed')}</div>
            <Btn size="sm" onClick={db.retryWrite}>{t('retry')}</Btn>
        </Card> : null}

        {active ? <Card className="ld-hero">
            <div className="ld-hero-top">
                <div className="ld-kicker">{t('activeSession')}</div>
                <div className="ld-hero-title">{active.session.name}</div>
                <div className="ld-hero-meta">
                    {activeEntry ? `${EX_BY_ID[activeEntry.exId]?.name[lang] || ''} · ${t('setOf')} ${Math.min(active.set + 1, activeEntry.sets.length)} ${t('of')} ${activeEntry.sets.length}` : ''}
                </div>
            </div>
            <Btn variant="primary" size="lg" full onClick={() => go('session')}>{t('resumeWorkout')}</Btn>
        </Card> : plan && planDay ? <Card className="ld-hero">
            <div className="ld-hero-top">
                <div className="ld-kicker">{t('nextInPlan')} · {plan.name[lang]}</div>
                <div className="ld-hero-title">{planDay.name[lang]}</div>
                <div className="ld-hero-meta">
                    {countPhrase(lang, planDay.entries.length, 'exercise')} · {t('aboutMin')} {countPhrase(lang, plan.minutes, 'minute')}
                </div>
                <div className="ld-hero-list">
                    {planDay.entries.slice(0, 6).map((e) => EX_BY_ID[e.exId] ? <span key={e.exId} className="ld-hero-pill">{EX_BY_ID[e.exId].name[lang]}</span> : null)}
                </div>
            </div>
            <Btn variant="primary" size="lg" full onClick={startPlan}>{t('startNext')}</Btn>
            <div className="ld-row2">
                <Btn onClick={() => go('plans')}>{t('planWeek')}</Btn>
                <Btn onClick={() => go('plans')}>{t('tabPlans')}</Btn>
            </div>
        </Card> : <Card className="ld-hero">
            <div className="ld-hero-top">
                <div className="ld-kicker">{db.sessions.length ? t('todaysSession') : t('suggested')}</div>
                <div className="ld-hero-title">{sessionTitle()}</div>
                <div className="ld-hero-meta">
                    {countPhrase(lang, sessionEntries.length, 'exercise')} · {t('aboutMin')} {countPhrase(lang, minutes, 'minute')}
                </div>
                <div className="ld-hero-list">
                    {sessionEntries.slice(0, 6).map((e) => EX_BY_ID[e.exId] ? <span key={e.exId} className="ld-hero-pill">{EX_BY_ID[e.exId].name[lang]}</span> : null)}
                </div>
                {suggestion.shortfall ? <p className="ld-note-fine">{t('couldNotFill')} {countPhrase(lang, suggestion.shortfall.available, 'exercise')}. {t('relaxHint')}</p> : null}
            </div>
            <Btn variant="primary" size="lg" full disabled={!sessionEntries.length} onClick={startSuggested}>{t('startWorkout')}</Btn>
            <div className="ld-row2">
                <Btn onClick={() => setEditOpen(true)} disabled={!sessionEntries.length}>{t('editSession')}</Btn>
                <Btn onClick={() => setCardioOpen(true)}>{t('cardioLog')}</Btn>
            </div>
        </Card>}

        <div className="ld-stats3">
            <Stat value={sessionsThisWeek(db.sessions)} valueText={dualText(lang, sessionsThisWeek(db.sessions), 'حصتان')} label={sessionsThisWeek(db.sessions) === 2 && lang === 'ar' ? '' : countLabel(lang, sessionsThisWeek(db.sessions), 'session')} />
            <Stat value={weekSets} valueText={dualText(lang, weekSets, 'مجموعتان')} label={weekSets === 2 && lang === 'ar' ? 'هذا الأسبوع' : weekSets >= 3 && weekSets <= 10 ? t('weekSets') : (lang === 'ar' ? 'مجموعة هذا الأسبوع' : t('weekSets'))} />
            <Stat value={streakDays(db.sessions)} valueText={dualText(lang, streakDays(db.sessions), 'يومان')} label={streakDays(db.sessions) === 2 && lang === 'ar' ? 'متتاليان' : streakLabel(lang, streakDays(db.sessions))} />
        </div>

        {!plan ? <Card>
            <div className="ld-card-h">{t('tabPlans')}</div>
            <p className="ld-p">{t('noPlan')}</p>
            <div className="ld-row2">
                <Btn variant="primary" onClick={() => go('plans')}>{t('choosePlan')}</Btn>
                <Btn onClick={() => go('plans')}>{t('buildOwn')}</Btn>
            </div>
        </Card> : null}

        <Card>
            <div className="ld-card-h">{t('muscles')}</div>
            <div className="ld-chips">
                {GROUPS.filter((g) => g !== 'cardio').map((g) => (
                    <Chip key={g} active={focus.includes(g)} onClick={() => setFocus(focus.includes(g) ? focus.filter((x) => x !== g) : [...focus, g])}>{gLabel(g, lang)}</Chip>
                ))}
            </div>
            <p className="ld-note-fine">{t('pickGroups')}</p>
        </Card>

        {last ? <Card>
            <div className="ld-card-h">{t('lastSession')}</div>
            <div className="ld-lastrow">
                <div>
                    <div className="ld-last-name">{last.name}</div>
                    <div className="ld-last-meta">{fmtDate(last.at, lang)} · {countPhrase(lang, last.entries.length, 'exercise')}</div>
                </div>
                <Btn size="sm" onClick={() => go('progress')}>{t('seeProgress')}</Btn>
            </div>
        </Card> : null}

        <EditSession open={editOpen} onClose={() => setEditOpen(false)} entries={sessionEntries}
            onApply={(next) => { setEntries(next); setEditOpen(false); }} onStart={(next) => { setEditOpen(false); startSession(next, sessionTitleOf(next, lang), undefined); }} t={t} lang={lang} />

        <Sheet open={cardioOpen} onClose={() => setCardioOpen(false)} title={t('cardioLog')}>
            <Cardio t={t} lang={lang} go={go} startSession={startSession} />
        </Sheet>
    </>;
}

function sessionTitleOf(entries: TemplateEntry[], lang: 'en' | 'ar'): string {
    const groups = entries.map((e) => (EX_BY_ID[e.exId] ? EX_BY_ID[e.exId].group : 'core'));
    const uniq = groups.filter((g, i) => groups.indexOf(g) === i);
    if (uniq.length >= 4) return lang === 'ar' ? 'جسم كامل' : 'Full body';
    return uniq.map((g) => gLabel(g, lang)).join(lang === 'ar' ? ' و' : ' & ');
}

export function firstExerciseName(entries: TemplateEntry[], lang: 'en' | 'ar'): string {
    const ex = entries.length ? EX_BY_ID[entries[0].exId] : null;
    return ex ? ex.name[lang] : '';
}

