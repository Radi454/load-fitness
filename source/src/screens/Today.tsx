import React, { useMemo, useState } from 'react';
import { Btn, Card, Chip, Hero, HeroBtn, Icon, MetricCard, WeekStrip, Trend, EmptyNote, Sheet } from '../ui';
import type { WeekDay } from '../ui';
import { useDB } from '../lib/store';
import { buildSession, estimateMinutes, prepareDay, trimToMinutes } from '../lib/plan';
import { EX_BY_ID } from '../data/exercises';
import { PROGRAM_BY_ID } from '../data/programs';
import { cardioWeek, fmtDate, fmtMinutes, sessionStats, sessionVolume, sessionsThisWeek, setsByGroup, streakDays, weekStart } from '../lib/logic';
import type { Lang, TemplateEntry } from '../lib/types';
import { NUTRITION } from '../lib/features';
import { nutritionPorts } from '../lib/nutrition-ports';
import { NutritionCard } from '../features/nutrition/ui';
import { GROUPS } from '../lib/types';
import type { ShellProps } from '../App';
import { gLabel } from './shared';
import { EditSession } from './EditSession';
import { countLabel, countPhrase, streakLabel } from '../i18n';

const DAY = 86400000;
const HERO_ART = __HERO_URL__;

/** Local midnight for a timestamp, so "which day was this" is the device's day. */
function dayStart(ts: number): number {
    const d = new Date(ts);
    d.setHours(0, 0, 0, 0);
    return d.getTime();
}

export function Today({ t, lang, go, startSession, previewNext }: ShellProps) {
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

    const prepared = useMemo(() => (plan ? prepareDay({
        programId: plan.id, dayIndex, owned: db.settings.equipment, level: db.settings.level, minutes: db.settings.timeMin,
    }) : null), [plan, dayIndex, db.settings.equipment, db.settings.level, db.settings.timeMin]);

    /* The session is named by the exercises prepareDay actually selected, which
       is also what the card shows. The plan day's stored label can describe a
       different workout: on the seeded plan it says Chest & Back while the day
       resolves to a goblet squat, an incline press, a one-arm row and a lateral
       raise. One workout, one name, taken from the workout. */
    const startPlan = () => {
        if (!plan || !planDay || !prepared || !prepared.entries.length) return;
        startSession(prepared.entries, sessionTitle(prepared.entries), { id: plan.id, day: dayIndex });
    };

    const sessionTitle = (list: TemplateEntry[]) => {
        const groups = list.map((e) => (EX_BY_ID[e.exId] ? EX_BY_ID[e.exId].group : 'core'));
        const uniq = groups.filter((g, i) => groups.indexOf(g) === i);
        if (uniq.length >= 4) return lang === 'ar' ? 'جسم كامل' : 'Full body';
        return uniq.map((g) => gLabel(g, lang)).join(lang === 'ar' ? ' و' : ' & ');
    };

    /* ---- the week, and the volume line ------------------------------------
       Real sessions only: a day is filled when something was logged on it, and
       the chart draws the weight moved on each day of this week. */
    const now = Date.now();
    const week = useMemo(() => {
        const start = weekStart(now);
        const wd = new Intl.DateTimeFormat(lang === 'ar' ? 'ar' : 'en-US', { weekday: 'short' });
        const days: WeekDay[] = [];
        const points: number[] = [];
        const labels: string[] = [];
        for (let i = 0; i < 7; i += 1) {
            const at = start + i * DAY;
            const onThatDay = db.sessions.filter((s) => dayStart(s.at) === at);
            const volume = onThatDay.reduce((sum, s) => sum + sessionVolume(s), 0);
            const label = wd.format(new Date(at));
            days.push({ key: String(at), label, done: onThatDay.length > 0, today: dayStart(now) === at });
            points.push(volume);
            labels.push(label);
        }
        const prev = db.sessions
            .filter((s) => dayStart(s.at) >= start - 7 * DAY && dayStart(s.at) < start)
            .reduce((sum, s) => sum + sessionVolume(s), 0);
        const cur = points.reduce((a, b) => a + b, 0);
        return { days, points, labels, cur, prev, hasVolume: cur > 0 };
    }, [db.sessions, lang, now]);

    const delta = week.prev > 0 ? Math.round(((week.cur - week.prev) / week.prev) * 100) : null;
    const deltaTone = delta === null || delta === 0 ? 'is-flat' : delta > 0 ? '' : 'is-down';
    const doneThisWeek = sessionsThisWeek(db.sessions);

    const hour = new Date(now).getHours();
    const greetKey = hour < 12 ? 'greetMorning' : hour < 17 ? 'greetAfternoon' : 'greetEvening';

    return <>
        <div className="ld-section" style={{ display: 'none' }} aria-hidden="true">
            <div className="ld-section-k">{t('tabToday')}</div>
        </div>

        <div className="gb-greet">
            <div className="gb-greet-k">{t(greetKey)}</div>
            <h1 className="gb-greet-t">{t('todayTitle')}</h1>
            {/* The card below already names the workout, and the plan's name can
                start with those same words ("Full body · 3 days" over a Full body
                card), so the line under the greeting carries where he is in the
                plan instead of repeating either name. */}
            <div className="gb-greet-s">{plan && planDay
                ? `${t('planProgress')} ${dayIndex + 1} ${t('ofWord')} ${plan.days.length}`
                : t('greetReady')}</div>
        </div>

        {active ? <Hero
            kicker={t('sessionActive')}
            icon="bolt"
            title={active.session.name}
            meta={activeEntry ? `${EX_BY_ID[activeEntry.exId]?.name[lang] || ''} · ${t('setOf')} ${Math.min(active.set + 1, activeEntry.sets.length)} ${t('of')} ${activeEntry.sets.length}` : undefined}
            image={HERO_ART}
            action={<>
                <HeroBtn onClick={() => go('session')}>{t('resumeWorkout')}<Icon name="chevron" size={16} /></HeroBtn>
                {previewNext ? <HeroBtn ghost onClick={previewNext}>{t('nextPreview')}</HeroBtn> : null}
            </>}
        /> : null}

        {!active && plan && planDay && prepared && prepared.entries.length ? <Hero
            kicker={t('todayWorkout')}
            icon="dumbbell"
            title={sessionTitle(prepared.entries)}
            meta={`${countPhrase(lang, prepared.entries.length, 'exercise')} · ${t('aboutMin')} ${countPhrase(lang, prepared.minutes, 'minute')}`}
            image={HERO_ART}
            action={<HeroBtn onClick={startPlan} ariaLabel={t('startNow')}>{t('startNow')}<Icon name="chevron" size={16} /></HeroBtn>}
        /> : null}

        {!active && (!plan || !planDay) ? <Hero
            kicker={t('freeSession')}
            icon="dumbbell"
            title={sessionTitle(sessionEntries)}
            meta={`${countPhrase(lang, sessionEntries.length, 'exercise')} · ${t('aboutMin')} ${countPhrase(lang, minutes, 'minute')}`}
            image={HERO_ART}
            action={<HeroBtn onClick={() => startSession(sessionEntries, sessionTitle(sessionEntries))} ariaLabel={t('startNow')}>{t('startNow')}<Icon name="chevron" size={16} /></HeroBtn>}
        /> : null}

        <WeekStrip
            title={t('thisWeek')}
            meta={plan
                ? <><span dir="ltr">{`${doneThisWeek} / ${plan.days.length}`}</span> {t('daysOfWeek')}</>
                : <><span dir="ltr">{doneThisWeek}</span> {t('daysOfWeek')}</>}
            days={week.days}
            note={`${streakDays(db.sessions)} ${streakLabel(lang, streakDays(db.sessions))}`}
        />

        <div className="gb-metrics">
            <MetricCard icon="dumbbell" value={doneThisWeek} label={t('workoutsDone')} />
            <MetricCard icon="bolt" value={weekSets} label={t('weekSets')} />
        </div>

        <section className="gb-card">
            <div className="gb-card-h">
                <div className="gb-card-t">{t('volumeTrend')}</div>
                {week.hasVolume ? <span className={`gb-chip-delta ${deltaTone}`}>
                    {/* dir=ltr: a signed number is not reordered by the bidi
                        algorithm, the same rule the digits follow. */}
                    <span dir="ltr">{delta === null ? '\u2014' : `${delta > 0 ? '+' : ''}${delta}%`}</span>
                </span> : null}
            </div>
            {week.hasVolume
                ? <Trend points={week.points} labels={week.labels} />
                : <EmptyNote title={t('volumeEmpty')} hint={t('volumeEmptyHint')} />}
        </section>

        {NUTRITION ? <NutritionCard lang={lang} ports={nutritionPorts()} onOpen={() => go('nutrition')} onAdd={() => go('nutrition')} /> : null}

        <Card>
            <div className="ld-card-hrow">
                <div className="ld-card-h">{t('editSession')}</div>
                <button type="button" className="ld-mini-btn" onClick={() => go('settings')}>{t('settings')}</button>
            </div>
            <div className="ld-chips">
                {GROUPS.filter((g) => g !== 'cardio').map((g) => (
                    <Chip key={g} active={focus.includes(g)} onClick={() => setFocus(focus.includes(g) ? focus.filter((x) => x !== g) : [...focus, g])}>{gLabel(g, lang)}</Chip>
                ))}
            </div>
            <p className="ld-note-fine">
                {sessionTitle(sessionEntries)} · {countPhrase(lang, sessionEntries.length, 'exercise')} · {t('aboutMin')} {countPhrase(lang, minutes, 'minute')}
            </p>
            {suggestion.shortfall ? <p className="ld-note-fine">{t('couldNotFill')} {countPhrase(lang, suggestion.shortfall.available, 'exercise')}. {t('relaxHint')}</p> : null}
            {minutes > db.settings.timeMin ? <div className="ld-fitbox">
                <div className="ld-warn-h">{t('overBudget')}</div>
                <p className="ld-note-fine">{t('overBudgetHint')}</p>
                <Btn size="sm" variant="primary" onClick={() => setEntries(trimToMinutes(sessionEntries, db.settings.timeMin))}>{t('shortenTo')} {countPhrase(lang, db.settings.timeMin, 'minute')}</Btn>
            </div> : null}
            <div className="ld-row2">
                <Btn variant="primary" size="lg" full disabled={!sessionEntries.length} onClick={() => startSession(sessionEntries, sessionTitle(sessionEntries))}>{t('quickStart')}</Btn>
                <Btn variant="ghost" size="lg" onClick={() => go('build')}>{t('tabBuild')}</Btn>
            </div>
            <div style={{ display: 'flex' }}>
                <Btn size="sm" variant="quiet" onClick={() => setEditOpen(true)} disabled={!sessionEntries.length}>{t('editSessionList')}</Btn>
            </div>
        </Card>

        <Card>
            <div className="ld-card-h">{t('cardioLog')}</div>
            <div className="ld-lastrow">
                <div>
                    <div className="ld-last-name">{t('cardioWeek')}</div>
                    <div className="ld-last-meta">{fmtMinutes(cardioWeek(db.cardio, 1)[0].min, lang)}</div>
                </div>
                <Btn size="sm" onClick={() => go('cardio')}>{t('logCardio')}</Btn>
            </div>
        </Card>

        {last ? <Card>
            <div className="ld-card-h">{t('lastSession')}</div>
            <div className="ld-lastrow">
                <div>
                    <div className="ld-last-name">{last.name}</div>
                    <div className="ld-last-meta">{fmtDate(last.at, lang)} · {countPhrase(lang, sessionStats(last).exercisesDone, 'exercise')}</div>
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
