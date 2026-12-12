import { useMemo, useState } from 'react';
import { Btn, Card, Chip, Cta, EmptyNote, Group, Icon, PageTitle, Row, SessionCard, Trend, WeekStrip } from '../ui';
import type { WeekDay } from '../ui';
import { useDB } from '../lib/store';
import { buildSession, estimateMinutes, prepareDay, trimToMinutes } from '../lib/plan';
import { EX_BY_ID } from '../data/exercises';
import { PROGRAM_BY_ID } from '../data/programs';
import { cardioWeek, fmtDate, fmtMinutes, sessionStats, sessionVolume, sessionsThisWeek, setsByGroup, weekStart } from '../lib/logic';
import type { TemplateEntry } from '../lib/types';
import { NUTRITION } from '../lib/features';
import { nutritionPorts } from '../lib/nutrition-ports';
import { NutritionCard } from '../features/nutrition/ui';
import { GROUPS } from '../lib/types';
import type { ShellProps } from '../App';
import { gLabel, sessionName } from './shared';
import { EditSession } from './EditSession';
import { countPhrase } from '../i18n';

const DAY = 86400000;
const HERO_ART = __HERO_URL__;

/** Local midnight for a timestamp, so "which day was this" is the device's day. */
function dayStart(ts: number): number {
    const d = new Date(ts);
    d.setHours(0, 0, 0, 0);
    return d.getTime();
}

/* اليوم: one card for the session, a small week under it, and the rest of the
 * day's work kept quiet below the fold. Nothing here is new state: every number
 * is the one the old screen read, in the order the reference sets it. */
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
        startSession(prepared.entries, sessionName(prepared.entries, lang), { id: plan.id, day: dayIndex });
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

    /* The reference draws the circles on their own and the count underneath, so
       the weekday name goes: the ring marks today, and the note counts the week. */
    const weekDays = week.days.map((d) => ({ key: d.key, done: d.done, today: d.today }));
    const weekNote = `${countPhrase(lang, doneThisWeek, 'session')} · ${countPhrase(lang, weekSets, 'set')}`;

    const sub = plan && planDay
        ? `${t('planProgress')} ${dayIndex + 1} ${t('ofWord')} ${plan.days.length}`
        : t('greetReady');

    return <>
        <PageTitle title={t('tabToday')} sub={sub} />

        {active ? <SessionCard
            live
            kicker={t('sessionActive')}
            title={active.session.name}
            meta={activeEntry
                ? `${EX_BY_ID[activeEntry.exId]?.name[lang] || ''} · ${t('setOf')} ${Math.min(active.set + 1, activeEntry.sets.length)} ${t('of')} ${activeEntry.sets.length}`
                : undefined}
            image={HERO_ART}
            action={<>
                <Cta onClick={() => go('session')}>{t('resumeWorkout')}<Icon name="chevron" size={16} /></Cta>
                {previewNext ? <Cta quiet onClick={previewNext}>{t('nextPreview')}</Cta> : null}
            </>}
        /> : null}

        {!active && plan && planDay && prepared && prepared.entries.length ? <SessionCard
            kicker={t('todayWorkout')}
            title={sessionName(prepared.entries, lang)}
            meta={`${countPhrase(lang, prepared.entries.length, 'exercise')} · ${t('aboutMin')} ${countPhrase(lang, prepared.minutes, 'minute')}`}
            image={HERO_ART}
            action={<Cta onClick={startPlan} ariaLabel={t('startNow')}>{t('startNow')}<Icon name="chevron" size={16} /></Cta>}
        /> : null}

        {!active && (!plan || !planDay) ? <SessionCard
            kicker={t('freeSession')}
            title={sessionName(sessionEntries, lang)}
            meta={`${countPhrase(lang, sessionEntries.length, 'exercise')} · ${t('aboutMin')} ${countPhrase(lang, minutes, 'minute')}`}
            image={HERO_ART}
            action={<Cta onClick={() => startSession(sessionEntries, sessionName(sessionEntries, lang))} ariaLabel={t('startNow')}>{t('startNow')}<Icon name="chevron" size={16} /></Cta>}
        /> : null}

        <WeekStrip title={t('thisWeek')} days={weekDays} note={weekNote} />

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
                {sessionName(sessionEntries, lang)} · {countPhrase(lang, sessionEntries.length, 'exercise')} · {t('aboutMin')} {countPhrase(lang, minutes, 'minute')}
            </p>
            {suggestion.shortfall ? <p className="ld-note-fine">{t('couldNotFill')} {countPhrase(lang, suggestion.shortfall.available, 'exercise')}. {t('relaxHint')}</p> : null}
            {minutes > db.settings.timeMin ? <div className="ld-fitbox">
                <div className="ld-warn-h">{t('overBudget')}</div>
                <p className="ld-note-fine">{t('overBudgetHint')}</p>
                <Btn size="sm" variant="primary" onClick={() => setEntries(trimToMinutes(sessionEntries, db.settings.timeMin))}>{t('shortenTo')} {countPhrase(lang, db.settings.timeMin, 'minute')}</Btn>
            </div> : null}
            <div className="ld-row2">
                <Btn variant="ghost" size="lg" full disabled={!sessionEntries.length} onClick={() => startSession(sessionEntries, sessionName(sessionEntries, lang))}>{t('quickStart')}</Btn>
                <Btn variant="ghost" size="lg" onClick={() => go('build')}>{t('tabBuild')}</Btn>
            </div>
            <div style={{ display: 'flex' }}>
                <Btn size="sm" variant="quiet" onClick={() => setEditOpen(true)} disabled={!sessionEntries.length}>{t('editSessionList')}</Btn>
            </div>
        </Card>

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

        <Group>
            <Row icon="cardio" title={t('cardioLog')} meta={t('cardioWeek')}
                value={<span dir="ltr">{fmtMinutes(cardioWeek(db.cardio, 1)[0].min, lang)}</span>}
                onClick={() => go('cardio')} />
            {last ? <Row icon="dumbbell" title={t('lastSession')}
                meta={`${last.name} · ${fmtDate(last.at, lang)} · ${countPhrase(lang, sessionStats(last).exercisesDone, 'exercise')}`}
                value={<span dir="ltr">{sessionVolume(last)} kg</span>} staticRow /> : <Row icon="dumbbell" title={t('noData')} meta={t('noDataHint')} staticRow />}
        </Group>

        <EditSession open={editOpen} onClose={() => setEditOpen(false)} entries={sessionEntries}
            onApply={(next) => { setEntries(next); setEditOpen(false); }}
            onStart={(next) => { setEditOpen(false); startSession(next, sessionName(next, lang)); }} t={t} lang={lang} />
    </>;
}

export function firstExerciseName(entries: TemplateEntry[], lang: 'en' | 'ar'): string {
    const ex = entries.length ? EX_BY_ID[entries[0].exId] : null;
    return ex ? ex.name[lang] : '';
}
