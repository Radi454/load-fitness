import { useEffect, useMemo } from 'react';
import { Cta, EmptyNote, Group, Icon, PageTitle, Row, SessionCard, Trend, WeekStrip } from '../ui';
import type { WeekDay } from '../ui';
import { useDB } from '../lib/store';
import { EX_BY_ID } from '../data/exercises';
import { PROGRAM_BY_ID } from '../data/programs';
import { cardioWeek, fmtDate, fmtMinutes, sessionStats, sessionVolume, sessionsThisWeek, setsByGroup, weekStart } from '../lib/logic';
import type { TemplateEntry } from '../lib/types';
import { NUTRITION } from '../lib/features';
import { nutritionPorts } from '../lib/nutrition-ports';
import { NutritionCard } from '../features/nutrition/ui';
import type { ShellProps } from '../App';
import { sessionName } from './shared';
import { INTERVAL_PRESETS, intervalTitleName } from '../features/workout/state/interval';
import { countPhrase } from '../i18n';
import { prefetchGridPanels } from '../lib/grid-prefetch';

const DAY = 86400000;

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

    /* The interval door: a session of work, rest and rounds, opened with the cardio
       or timed movement this device would start, so the screen opens with the name
       of what the person is about to do. Tabata is only the starting plan; the ready
       screen edits it before the first round. Preview build only: production keeps
       the card exactly as it is. */
    /* The one session: اليوم, خططي and «بداية سريعة» read this draft and start these
       entries, so the number on the card is the session that starts. It is built in
       the store from the settings and the plan day (lib/plan.ts `nextDraft`), fitted
       to the time, and it is the same draft after a reload. */
    const draft = db.planDraft;
    const draftName = sessionName(draft.entries, lang);

    /* The movements this screen is about to show get their Info art warmed while
       the person is still reading the card, so the sheet opens offline in a gym
       basement instead of showing empty frames. The plan day is eight to ten
       movements; the rest of the library stays on demand. See lib/grid-prefetch. */
    const draftKey = draft.entries.map((e) => e.exId).join(',');
    useEffect(() => { prefetchGridPanels(draftKey ? draftKey.split(',') : []); }, [draftKey]);
    const plan = draft.plan ? PROGRAM_BY_ID[draft.plan.id] : null;
    const dayIndex = draft.plan && plan ? draft.plan.day % plan.days.length : 0;
    const planDay = plan ? plan.days[dayIndex] : null;

    const startDraft = (asPlan: boolean) => {
        if (!draft.entries.length) return;
        startSession(draft.entries, draftName, asPlan && draft.plan ? draft.plan : undefined);
    };

    const startIntervals = async () => {
        /* Only a movement that is cardio or timed can name an interval session. When
           the draft has neither, the session is called what it is — «فترات» —
           instead of borrowing a bench press it will never ask anyone to do. */
        const timed = draft.entries.find((e) => {
            const ex = EX_BY_ID[e.exId];
            return !!ex && (ex.group === 'cardio' || ex.unit === 'sec');
        });
        const started = await db.startInterval({
            plan: INTERVAL_PRESETS.tabata,
            name: intervalTitleName(draft.entries, lang, t('intervalMode'), (id: string) => EX_BY_ID[id]),
            exId: timed?.exId ?? 'cardio-bike',
        });
        if (started) go('session');
    };

    const weekSets = Object.values(setsByGroup(db.sessions, weekStart(Date.now()))).reduce((a, b) => a + b, 0);
    const last = db.sessions[0];
    const active = db.active;
    const activeEntry = active ? active.session.entries[active.ex] : null;

    /* ---- the week, and the volume line ------------------------------------
       Real sessions only: a day is filled when something was logged on it, and
       the chart draws the weight moved on each day of this week. */
    const now = Date.now();
    const week = useMemo(() => {
        const start = weekStart(now);
        const wd = new Intl.DateTimeFormat(lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-US', { weekday: 'short' });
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
            action={<>
                <Cta onClick={() => go('session')}>{t('resumeWorkout')}<Icon name="chevron" size={16} /></Cta>
                {previewNext ? <Cta quiet onClick={previewNext}>{t('nextPreview')}</Cta> : null}
            </>}
        /> : null}

        {!active && draft.entries.length ? <SessionCard
            kicker={draft.plan ? t('todayWorkout') : t('freeSession')}
            title={draftName}
            meta={<span data-draft-minutes={draft.minutes} data-draft-fits={draft.fits ? '1' : '0'} data-draft-exercises={draft.entries.length} data-draft-ex={draft.entries.map((e) => e.exId).join(',')}>
                {`${countPhrase(lang, draft.entries.length, 'exercise')} · ${t('aboutMin')} ${countPhrase(lang, draft.minutes, 'minute')}`}
            </span>}
            action={<>
                <Cta onClick={() => startDraft(true)} ariaLabel={t('startNow')}>{t('startNow')}<Icon name="chevron" size={16} /></Cta>
                <Cta quiet onClick={() => startDraft(false)}>{t('quickStart')}</Cta>
                {__FOCUS_MODE__ ? <Cta quiet onClick={startIntervals}>{t('intervalMode')}</Cta> : null}
            </>}
        /> : null}

        {/* The time asked for cannot be met without dropping a rest or a warm-up set,
            and neither is dropped: the card says what the session really takes, before
            the start, instead of offering a 41-minute session to a 20-minute budget. */}
        {!active && draft.entries.length && !draft.fits ? <p className="ld-note-fine" data-draft-short="1">
            {`${t('minDuration')} ${countPhrase(lang, draft.minutes, 'minute')} · ${t('minDurationHint')}`}
        </p> : null}

        {/* «خلّي إضافة الأكل ظاهرة من أول شاشة»: the card used to sit below the
            week strip and the volume chart, so adding food was two scrolls down on
            the screen the app opens on. It sits under the session card now, above
            the week, with its «أضف أكل» / «أضف أول أكلة» button in the first
            viewport. */}
        {NUTRITION ? <NutritionCard lang={lang} ports={nutritionPorts()} onOpen={() => go('nutrition')} onAdd={() => go('nutrition')} /> : null}

        <WeekStrip title={t('thisWeek')} days={weekDays} note={weekNote} />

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

        <Group>
            <Row icon="cardio" title={t('cardioLog')} meta={t('cardioWeek')}
                value={<span dir="ltr">{fmtMinutes(cardioWeek(db.cardio, 1)[0].min, lang)}</span>}
                onClick={() => go('cardio')} />
            {last ? <Row icon="dumbbell" title={t('lastSession')}
                meta={`${last.name} · ${fmtDate(last.at, lang)} · ${countPhrase(lang, sessionStats(last).exercisesDone, 'exercise')}`}
                value={<span dir="ltr">{sessionVolume(last)} kg</span>} staticRow /> : <Row icon="dumbbell" title={t('noData')} meta={t('noDataHint')} staticRow />}
        </Group>

    </>;
}

export function firstExerciseName(entries: TemplateEntry[], lang: 'en' | 'ar'): string {
    const ex = entries.length ? EX_BY_ID[entries[0].exId] : null;
    return ex ? ex.name[lang] : '';
}
