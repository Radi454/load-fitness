import React, { useMemo, useState } from 'react';
import { Btn, Card, Chip, Stat, Sheet } from '../ui';
import { useDB } from '../lib/store';
import { buildSession, estimateMinutes } from '../lib/plan';
import { EX_BY_ID } from '../data/exercises';
import { PROGRAM_BY_ID } from '../data/programs';
import { fmtDate, sessionVolume, sessionsThisWeek, setsByGroup, streakDays, weekStart } from '../lib/logic';
import type { TemplateEntry } from '../lib/types';
import { GROUPS } from '../lib/types';
import type { ShellProps } from '../App';
import { gLabel } from './shared';
import { EditSession } from './EditSession';
import { countLabel, countPhrase, dualText, streakLabel } from '../i18n';

export function Today({ t, lang, go, startSession }: ShellProps) {
    const db = useDB();
    const [editOpen, setEditOpen] = useState(false);
    const [focus, setFocus] = useState<string[]>(['chest', 'back']);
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
    const active = db.active;
    const activeEntry = active ? active.session.entries[active.ex] : null;

    const startPlan = () => {
        if (!plan || !planDay) return;
        const built: TemplateEntry[] = planDay.entries.map((e) => ({ exId: e.exId, sets: e.sets, warmup: e.warmup, reps: e.reps, weight: e.weight, rest: e.rest, active: e.active }));
        startSession(built, planDay.name[lang], { id: plan.id, day: dayIndex });
    };

    const sessionTitle = (list: TemplateEntry[]) => {
        const groups = list.map((e) => (EX_BY_ID[e.exId] ? EX_BY_ID[e.exId].group : 'core'));
        const uniq = groups.filter((g, i) => groups.indexOf(g) === i);
        if (uniq.length >= 4) return lang === 'ar' ? 'جسم كامل' : 'Full body';
        return uniq.map((g) => gLabel(g, lang)).join(lang === 'ar' ? ' و' : ' & ');
    };

    return <>
        <section className="ld-section">
            <div className="ld-section-k">{t('tabToday')}</div>
            <div className="ld-section-t">
                <span>{t('todayTitle')}</span>
                <span className="ld-section-m">{countPhrase(lang, sessionEntries.length, 'exercise')}</span>
            </div>
        </section>

        {db.writeError ? <Card className="ld-warn">
            <div className="ld-warn-h">{t('writeFailed')}</div>
            <Btn size="sm" onClick={db.retryWrite}>{t('retry')}</Btn>
        </Card> : null}

        {active ? <Card className="ld-hero">
            <div className="ld-kicker">{t('activeSession')}</div>
            <div className="ld-hero-title">{active.session.name}</div>
            <div className="ld-hero-meta">
                {activeEntry ? `${EX_BY_ID[activeEntry.exId]?.name[lang] || ''} · ${t('setOf')} ${Math.min(active.set + 1, activeEntry.sets.length)} ${t('of')} ${activeEntry.sets.length}` : ''}
            </div>
            <Btn variant="primary" size="lg" full onClick={() => go('session')}>{t('resumeWorkout')}</Btn>
        </Card> : null}

        {!active && plan && planDay ? <Card>
            <div className="ld-card-h">{plan.name[lang]} · {planDay.name[lang]}</div>
            <div className="ld-lastrow">
                <div>
                    <div className="ld-last-name">{t('nextInPlan')}</div>
                    <div className="ld-last-meta">{countPhrase(lang, planDay.entries.length, 'exercise')} · {t('aboutMin')} {countPhrase(lang, plan.minutes, 'minute')}</div>
                </div>
                <span className="ld-tag ld-tag-1">{`${dayIndex + 1}/${plan.days.length}`}</span>
            </div>
            <Btn variant="primary" size="lg" full onClick={startPlan}>{t('startNext')}</Btn>
            <Btn variant="ghost" full onClick={() => go('plans')}>{t('planWeek')}</Btn>
        </Card> : null}

        <div className="ld-stats3">
            <Stat value={sessionsThisWeek(db.sessions)} valueText={dualText(lang, sessionsThisWeek(db.sessions), 'حصتان')} label={sessionsThisWeek(db.sessions) === 2 && lang === 'ar' ? t('thisWeek') : countLabel(lang, sessionsThisWeek(db.sessions), 'session')} />
            <Stat value={weekSets} valueText={dualText(lang, weekSets, 'مجموعتان')} label={weekSets === 2 && lang === 'ar' ? t('thisWeek') : weekSets >= 3 && weekSets <= 10 ? t('weekSets') : (lang === 'ar' ? 'مجموعة هذا الأسبوع' : t('weekSets'))} />
            <Stat value={streakDays(db.sessions)} valueText={dualText(lang, streakDays(db.sessions), 'يومان')} label={streakDays(db.sessions) === 2 && lang === 'ar' ? 'متتاليان' : streakLabel(lang, streakDays(db.sessions))} />
        </div>

        <Card>
            <div className="ld-card-h">{t('muscles')}</div>
            <div className="ld-chips">
                {GROUPS.filter((g) => g !== 'cardio').map((g) => (
                    <Chip key={g} active={focus.includes(g)} onClick={() => setFocus(focus.includes(g) ? focus.filter((x) => x !== g) : [...focus, g])}>{gLabel(g, lang)}</Chip>
                ))}
            </div>
            <p className="ld-note-fine">
                {sessionTitle(sessionEntries)} · {countPhrase(lang, sessionEntries.length, 'exercise')} · {t('aboutMin')} {countPhrase(lang, minutes, 'minute')}
            </p>
            {suggestion.shortfall ? <p className="ld-note-fine">{t('couldNotFill')} {countPhrase(lang, suggestion.shortfall.available, 'exercise')}. {t('relaxHint')}</p> : null}
            <div className="ld-row2">
                <Btn variant="primary" size="lg" full disabled={!sessionEntries.length} onClick={() => startSession(sessionEntries, sessionTitle(sessionEntries))}>{t('quickStart')}</Btn>
                <Btn variant="ghost" size="lg" onClick={() => go('build')}>{t('tabBuild')}</Btn>
            </div>
            <div style={{ display: 'flex' }}>
                <Btn size="sm" variant="quiet" onClick={() => setEditOpen(true)} disabled={!sessionEntries.length}>{t('editSession')}</Btn>
            </div>
        </Card>

        {last ? <Card>
            <div className="ld-card-h">{t('lastSession')}</div>
            <div className="ld-lastrow">
                <div>
                    <div className="ld-last-name">{last.name}</div>
                    <div className="ld-last-meta">{fmtDate(last.at, lang)} · {countPhrase(lang, last.entries.length, 'exercise')}</div>
                </div>
                <div className="ld-last-vol" dir="ltr">{sessionVolume(last)} kg</div>
            </div>
        </Card> : <Card>
            <div className="ld-card-h">{t('noData')}</div>
            <p className="ld-p">{t('noDataHint')}</p>
        </Card>}

        <EditSession open={editOpen} onClose={() => setEditOpen(false)} entries={sessionEntries}
            onApply={(next) => { setEntries(next); setEditOpen(false); }}
            onStart={(next) => { setEditOpen(false); startSession(next, sessionTitle(next)); }} t={t} lang={lang} />
    </>;
}

export function firstExerciseName(entries: TemplateEntry[], lang: 'en' | 'ar'): string {
    const ex = entries.length ? EX_BY_ID[entries[0].exId] : null;
    return ex ? ex.name[lang] : '';
}
