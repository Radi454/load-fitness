import React, { useMemo, useState } from 'react';
import { Bars, Btn, Card, Line, Num, PageTitle, Seg } from '../ui';
import { useDB } from '../lib/store';
import { EX_BY_ID, exerciseName } from '../data/exercises';
import {
    DAY, checkinTrend, exerciseHistory, fmtClock, fmtDate, personalRecords, r1, sessionRounds, sessionSets, sessionStats,
    sessionVolume, sessionWorkMs, setsByGroup, streakDays, weekStart, weeklySessions, weeklySets, weeklyVolume,
} from '../lib/logic';
import { compareExercise, comparableExercises, fmtLoad } from '../lib/plan';
import type { Checkin, Lang, Session, Unit } from '../lib/types';
import { GROUPS } from '../lib/types';
import type { ShellProps } from '../App';
import { gLabel } from './shared';
import { countLabel, countPhrase, dualText, streakLabel } from '../i18n';

/* Progress, in the Glacier Blue shape: one chart at the top with a switch between
 * the three questions a trainee actually asks it (how often did I train, how much
 * did I move, is this lift going up), the last four weeks by default, and the
 * details and the history kept under it so nothing the old screen showed is gone.
 *
 * Everything on the chart is read from lib/logic: the week buckets, the per-week
 * sums and the per-session history of one exercise. This file formats numbers and
 * lays them out; it does not decide what a session is worth. */

type Mode = 'sessions' | 'volume' | 'exercise';

function cmpSentence(c: ReturnType<typeof compareExercise>, lang: Lang, unit: Unit, t: ShellProps['t'], name: string): string {
    if (!c) return '';
    const w = (v: number) => `${Math.round(v * 10) / 10} ${unit}`;
    /* Numbers stay left-to-right inside the Arabic sentence. */
    const ltr = (v: string) => `\u2066${v}\u2069`;
    const parts: string[] = [];
    if (c.kind === 'reps') parts.push(`${t('cmpRepsUp')}: ${ltr(`${c.from.reps} → ${c.to.reps}`)}`);
    else if (c.kind === 'weight') parts.push(`${t('cmpWeightUp')}: ${ltr(`${w(c.from.weight)} → ${w(c.to.weight)}`)}`);
    else if (c.kind === 'both') parts.push(`${t('cmpBoth')}: ${ltr(`${w(c.from.weight)} × ${c.from.reps} → ${w(c.to.weight)} × ${c.to.reps}`)}`);
    else if (c.kind === 'down') parts.push(`${t('cmpDown')}: ${ltr(`${w(c.from.weight)} × ${c.from.reps} → ${w(c.to.weight)} × ${c.to.reps}`)}`);
    else if (c.kind === 'volume') parts.push(`${t('cmpVolume')}: ${ltr(`${w(c.from.weight)} × ${c.from.reps} → ${w(c.to.weight)} × ${c.to.reps}`)}`);
    else parts.push(t('cmpSame'));
    return `${name}: ${parts.join(' · ')}`;
}

/** A whole number in Latin digits, grouped. The Arabic UI keeps Latin digits
 *  everywhere, so this never asks the locale for its own. */
function num(v: number, decimals = 0): string {
    return v.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: decimals });
}

/** Thousands are what a training volume reaches, and five digits on an axis label
 *  is unreadable at 320 pt: 12,400 becomes 12.4k. */
function compact(v: number): string {
    if (Math.abs(v) >= 10000) return `${Math.round(v / 100) / 10}k`;
    return num(v);
}

/** One line over time: the weeks on the x axis, the value on the y axis, both
 *  labelled, with the points drawn. A single point is a fact, not a trend, so the
 *  line only appears from two. */
function Chart({ points, unit, lang, label, emptyText }: {
    points: { at: number; v: number }[]; unit: string; lang: Lang; label: string; emptyText: string;
}) {
    const w = 320, h = 132, padL = 38, padR = 12, padT = 12, padB = 24;
    if (!points.length) {
        return <div className="gx-pg-empty">
            <div className="gx-empty-line" aria-hidden="true" />
            <p className="gx-foot">{emptyText}</p>
        </div>;
    }
    const vals = points.map((p) => p.v);
    const max = Math.max(...vals);
    const min = Math.min(...vals);
    const hi = max === min ? max + 1 : max + (max - min) * 0.15;
    const lo = 0;
    /* Right to left, time runs right to left: the oldest week sits at the right
       edge and the axis labels move to that edge too, so the one chart on the
       screen is not the one element still reading as English. */
    const rtl = lang === 'ar';
    const x = (i: number) => (points.length === 1
        ? (w - padL - padR) / 2 + padL
        : rtl
            ? (w - padR) - (i / (points.length - 1)) * (w - padL - padR)
            : padL + (i / (points.length - 1)) * (w - padL - padR));
    const axisX = rtl ? w - padR + 6 : padL - 6;
    const axisAnchor = rtl ? 'start' : 'end';
    const y = (v: number) => padT + (1 - (v - lo) / (hi - lo || 1)) * (h - padT - padB);
    const path = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(p.v).toFixed(1)}`).join(' ');
    const area = `${path} L${x(points.length - 1).toFixed(1)},${h - padB} L${x(0).toFixed(1)},${h - padB} Z`;
    const short = (t: number) => new Date(t).toLocaleDateString(lang === 'ar' ? 'ar-EG' : 'en-GB', { day: 'numeric', month: 'short' });
    const gridVals = [lo, (lo + hi) / 2, hi];
    return <svg className="gx-chart gx-pg-svg" viewBox={`0 0 ${w} ${h}`} role="img" aria-label={label}>
        <defs>
            <linearGradient id="gxpgarea" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor="#087BFF" stopOpacity="0.22" />
                <stop offset="1" stopColor="#087BFF" stopOpacity="0" />
            </linearGradient>
        </defs>
        {gridVals.map((v, i) => <g key={i}>
            <line x1={padL} y1={y(v)} x2={w - padR} y2={y(v)} className="gx-grid-line" />
            <text x={axisX} y={y(v) + 3} textAnchor={axisAnchor} className="gx-axis">{compact(v)}</text>
        </g>)}
        {points.length > 1 ? <path d={area} fill="url(#gxpgarea)" stroke="none" /> : null}
        {points.length > 1 ? <path d={path} className="gx-chart-line" /> : null}
        {points.map((p, i) => <circle key={i} cx={x(i)} cy={y(p.v)} r="3" className="gx-chart-dot" />)}
        <text x={rtl ? w - padR : padL} y={h - 6} textAnchor={rtl ? 'end' : 'start'}
            className="gx-axis">{short(points[0].at)}</text>
        <text x={rtl ? padL : w - padR} y={h - 6} textAnchor={rtl ? 'start' : 'end'}
            className="gx-axis">{short(points[points.length - 1].at)}</text>
        <text x={rtl ? padL : w - padR} y={y(points[points.length - 1].v) - 8} textAnchor={rtl ? 'start' : 'end'}
            className="gx-axis gx-axis-strong" direction="ltr">{num(points[points.length - 1].v)} {unit}</text>
    </svg>;
}

export function Progress({ t, lang, go }: ShellProps) {
    const db = useDB();
    const [mode, setMode] = useState<Mode>('sessions');
    const [weeks, setWeeks] = useState(4);
    const [exId, setExId] = useState<string>('');
    const [bw, setBw] = useState(0);
    const [bf, setBf] = useState(0);
    const [sleep, setSleep] = useState(7);
    const [fatigue, setFatigue] = useState(3);
    const [soreness, setSoreness] = useState(2);
    const sessions = db.sessions;
    const unit = db.settings.unit;

    const comparisons = useMemo(() => {
        const ids = comparableExercises(sessions).slice(0, 6);
        return ids.map((id) => {
            const ex = EX_BY_ID[id];
            const c = compareExercise(sessions, id, ex ? ex.unit === 'sec' : false);
            return c ? { c, name: exerciseName(id, lang), id } : null;
        }).filter(Boolean) as { c: NonNullable<ReturnType<typeof compareExercise>>; name: string; id: string }[];
    }, [sessions, lang]);

    /* The exercises this person has trained, so the third view has something to
       chart and the picker is not a wall of 87 names. */
    const trained = useMemo(() => Array.from(new Set(sessions.flatMap((s) => s.entries.map((e) => e.exId)))), [sessions]);
    const chartEx = exId || trained[0] || '';

    /* Two equal windows, so the number under the chart has something honest to be
       compared with: the same chart asked for twice the weeks and cut in half. */
    const series = useMemo(() => {
        const double = weeks * 2;
        if (mode === 'sessions') {
            const rows = weeklySessions(sessions, double);
            return { now: rows.slice(weeks).map((r) => ({ at: r.at, v: r.n })), before: rows.slice(0, weeks).map((r) => ({ at: r.at, v: r.n })) };
        }
        if (mode === 'volume') {
            const rows = weeklyVolume(sessions, double);
            return { now: rows.slice(weeks).map((r) => ({ at: r.at, v: r.v })), before: rows.slice(0, weeks).map((r) => ({ at: r.at, v: r.v })) };
        }
        const from = weekStart(Date.now()) - (weeks - 1) * 7 * DAY;
        const beforeFrom = from - weeks * 7 * DAY;
        const all = chartEx ? exerciseHistory(sessions, chartEx) : [];
        return {
            now: all.filter((p) => p.at >= from).map((p) => ({ at: p.at, v: p.top })),
            before: all.filter((p) => p.at >= beforeFrom && p.at < from).map((p) => ({ at: p.at, v: p.top })),
        };
    }, [mode, weeks, sessions, chartEx]);

    const sum = (rows: { v: number }[]) => rows.reduce((a, r) => a + r.v, 0);
    /* Sessions and volume are totals over the window. One exercise is not: adding
       up the top set of every session would be a number nobody asked for, so that
       view reports the best set inside the window, and the window before it for
       the change. */
    const best = (rows: { v: number }[]) => (rows.length ? Math.max(...rows.map((r) => r.v)) : 0);
    const nowTotal = mode === 'exercise' ? best(series.now) : sum(series.now);
    const beforeTotal = mode === 'exercise' ? best(series.before) : sum(series.before);
    const delta = beforeTotal > 0 ? Math.round(((nowTotal - beforeTotal) / beforeTotal) * 100) : null;
    const deltaTone = delta === null || delta === 0 ? 'is-flat' : delta > 0 ? '' : 'is-down';

    const modeLabel = mode === 'sessions' ? t('pgSessions') : mode === 'volume' ? t('pgVolume') : t('pgExerciseMode');
    const chartUnit = mode === 'sessions' ? '' : mode === 'volume' ? 'kg' : db.settings.unit;
    const chartLabel = mode === 'sessions' ? t('pgChartHintSessions') : mode === 'volume' ? t('pgChartHintVolume') : t('pgChartHintExercise');
    const rangeLabel = weeks === 4 ? t('pgW4') : weeks === 8 ? t('pgW8') : t('pgW12');

    if (!sessions.length) {
        return <div className="gx-pg">
        <section className="ld-section">
            <div className="ld-section-k">{t('tabProgress')}</div>
            <div className="ld-section-t"><span>{t('numbersTitle')}</span></div>
        </section>
        <Card className="ld-hero">
            <div className="ld-hero-top">
                <div className="ld-kicker">{t('tabProgress')}</div>
                <div className="ld-hero-title">{t('firstInvite')}</div>
                <div className="ld-hero-meta">{t('firstInviteBody')}</div>
            </div>
            <Btn variant="primary" size="lg" full onClick={() => go('today')}>{t('startWorkout')}</Btn>
        </Card>
        </div>;
    }

    const week = weeklySets(sessions, 8);
    const vol = weeklyVolume(sessions, 8);
    const prs = personalRecords(sessions);
    const hist = exId ? exerciseHistory(sessions, exId) : [];
    const groups = GROUPS.filter((g) => g !== 'cardio');
    const weekSets = setsByGroup(sessions, weekStart(Date.now()));
    const prevStart = weekStart(Date.now()) - 7 * DAY;
    const prevWeek = sessions.filter((s) => s.at >= prevStart && s.at < weekStart(Date.now()));
    const prevSets = setsByGroup(prevWeek, prevStart);
    const bwSorted = [...db.body].sort((a, b) => a.d.localeCompare(b.d));
    const today = new Date().toISOString().slice(0, 10);
    const sleepSeries = checkinTrend(db.checkins, 14).map((p) => p.v).filter((v): v is number => v !== null);
    const last = sessions[0];
    const thisWeekSets = Object.values(weekSets).reduce((a, b) => a + b, 0);
    const prevTotalSets = Object.values(prevSets).reduce((a, b) => a + b, 0);
    const weekDelta = prevTotalSets > 0 ? Math.round(((thisWeekSets - prevTotalSets) / prevTotalSets) * 100) : null;
    const weekDeltaTone = weekDelta === null || weekDelta === 0 ? 'is-flat' : weekDelta > 0 ? '' : 'is-down';
    /* The noun alone is not a number: the row used to print «يوم متتالي» and the
       count it belongs to was the previous week's, one line up. */
    const streak = streakDays(sessions);
    const streakValue = streak === 0 ? t('streakNone') : `${streak} ${streakLabel(lang, streak)}`;

    return <div className="gx-pg">
        <PageTitle title={t('numbersTitle')} sub={countPhrase(lang, sessions.length, 'session')} />

        {/* One chart, three questions. The switch decides what the line is, the
            chips decide how far back it looks, and the number above it is the
            total for exactly that window. */}
        <section className="gx-pg-card">
            <div className="gx-pg-top">
                <div className="gx-pg-lead">
                    <div className="gx-pg-k">{modeLabel} · {mode === 'exercise' ? t('bestSet') : t('pgInRange')}</div>
                    <div className="gx-pg-v" dir="ltr">
                        {num(nowTotal)}{chartUnit ? <span className="gx-pg-u">{chartUnit}</span> : null}
                    </div>
                    <div className="gx-pg-sub">
                        {delta === null
                            ? <span className="gx-pg-flat">{t('pgNoPrev')}</span>
                            : <span className={`gb-chip-delta ${deltaTone}`} dir="ltr">{`${delta > 0 ? '+' : ''}${delta}%`}</span>}
                        <span className="gx-pg-range">{rangeLabel}</span>
                        {/* What the percentage is measured against, said out loud:
                            «+12%» alone does not say «of the 4 weeks before». */}
                        {delta !== null
                            ? <span className="gx-pg-flat">{weeks === 4 ? t('pgVs4') : weeks === 8 ? t('pgVs8') : t('pgVs12')}</span>
                            : null}
                    </div>
                </div>
            </div>

            <Seg label={t('pgRange')} value={mode} onChange={(v) => setMode(v as Mode)} options={[
                { id: 'sessions' as Mode, label: t('pgSessions') },
                { id: 'volume' as Mode, label: t('pgVolume') },
                { id: 'exercise' as Mode, label: t('pgExerciseMode') },
            ]} />

            {mode === 'exercise' ? <select className="gx-select gx-pg-select" value={chartEx}
                onChange={(e) => setExId(e.target.value)} aria-label={t('pickExercise')}>
                {trained.map((id) => <option key={id} value={id}>{exerciseName(id, lang)}</option>)}
            </select> : null}

            <Chart points={series.now} unit={chartUnit} lang={lang} label={`${modeLabel} · ${rangeLabel}`}
                emptyText={`${t('pgEmpty')} ${t('pgEmptyHint')}`} />

            <div className="gx-pg-chips" role="group" aria-label={t('pgRange')}>
                {[4, 8, 12].map((n) => <button key={n} type="button" aria-pressed={weeks === n}
                    className={`ld-chip${weeks === n ? ' is-on' : ''}`}
                    onClick={() => setWeeks(n)}>{n === 4 ? t('pgW4') : n === 8 ? t('pgW8') : t('pgW12')}</button>)}
            </div>
            <p className="gx-foot">{chartLabel}</p>
        </section>

        {/* The week, as the old screen had it: the number that is the point, how it
            moved, and the two counts beside it. */}
        <section className="gb-card">
            <div className="gb-card-h">
                <div className="gb-card-t">{t('thisWeek')}</div>
                {weekDelta !== null ? <span className="gb-week-delta">
                    <span className={`gb-chip-delta ${weekDeltaTone}`} dir="ltr">{`${weekDelta > 0 ? '+' : ''}${weekDelta}%`}</span>
                    <span className="gb-chip-note">{t('pgVsLastWeek')}</span>
                </span> : null}
            </div>
            <div className="gb-lead">
                <div className="gb-lead-v" dir="ltr">{thisWeekSets}</div>
                <div className="gb-lead-l">{thisWeekSets === 2 && lang === 'ar' ? 'مجموعتان' : t('weekSets')}</div>
            </div>
            <div className="ld-kv">
                <div><span>{t('prevWeek')}</span><b dir="ltr">{prevTotalSets}</b></div>
                <div><span>{t('streak')}</span><b>{streakValue}</b></div>
            </div>
        </section>

        <Card>
            <div className="ld-card-h">{t('pgLastSession')}</div>
            {/* One run of a date, a plan name, a count and a volume cannot be read:
                each part gets its own label, and the unit sits after its own number
                in both languages rather than landing before it in Arabic. */}
            <div className="ld-kv">
                <div><span>{t('lastSession')}</span><b>{last.name}</b></div>
                <div><span>{t('dateWord')}</span><b>{fmtDate(last.at, lang)}</b></div>
                <div><span>{t('setsLabel')}</span><b>{countPhrase(lang, sessionSets(last), 'set')}</b></div>
                <div><span>{t('totalVolume')}</span><b><span dir="ltr">{sessionVolume(last)} kg</span></b></div>
            </div>
        </Card>

        <Card>
            <div className="ld-card-h">{t('comparison')}</div>
            {comparisons.length ? <div className="ld-list">
                {comparisons.map(({ c, name }) => (
                    <div key={name} className="ld-listrow">
                        <div className="ld-listrow-main">
                            <b>{name}</b>
                            <span>{cmpSentence(c, lang, unit, t, name).split(': ').slice(1).join(': ')}</span>
                        </div>
                        <div className="ld-listrow-v">{fmtDate(c.at, lang)}</div>
                    </div>
                ))}
            </div> : <p className="ld-p">{t('cmpNone')}</p>}
        </Card>

        <Card>
            <div className="ld-card-h">{t('weeklySets')}</div>
            <Bars rows={groups.map((g) => ({ label: gLabel(g, lang), value: weekSets[g] || 0 }))} />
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
            <select className="ld-input" value={exId} onChange={(e) => setExId(e.target.value)} aria-label={t('pickExercise')}>
                <option value="">{t('pickExercise')}</option>
                {trained.map((id) => (
                    <option key={id} value={id}>{exerciseName(id, lang)}</option>
                ))}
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
                    <div className="ld-listrow-main"><b>{exerciseName(p.exId, lang)}</b><span>{fmtLoad(p.weight, p.reps, db.settings.unit, false, lang)} · <span dir="ltr">e1RM {p.e1}</span></span></div>
                    <div className="ld-listrow-v">{fmtDate(p.at, lang)}</div>
                </div>
            ))}</div> : <p className="ld-p">{t('noHistory')}</p>}
        </Card>

        <Card>
            <div className="ld-card-h">{t('bodyweight')}</div>
            {bwSorted.length > 1 ? <Line points={bwSorted.map((b) => b.w || 0).filter((v) => v > 0)} height={64} /> : null}
            <div className="ld-editgrid">
                <label><span>{t('bodyweight')} (kg)</span><Num value={bw} onChange={setBw} step={0.5} min={0} max={300} label={t('bodyweight')} /></label>
                <label><span>{t('bodyFat')}</span><Num value={bf} onChange={setBf} step={0.5} min={0} max={60} label={t('bodyFat')} /></label>
            </div>
            <Btn onClick={() => { if (bw > 0 || bf > 0) { db.addBody({ d: today, w: bw || undefined, bf: bf || undefined }); setBw(0); setBf(0); } }}>{t('addEntry')}</Btn>
        </Card>

        <Card>
            <div className="ld-card-h">{t('recovery')}</div>
            {sleepSeries.length > 1 ? <Line points={sleepSeries} height={56} /> : null}
            <div className="ld-editgrid">
                <label><span>{t('sleepH')}</span><Num value={sleep} onChange={setSleep} step={0.5} min={0} max={14} label={t('sleepH')} /></label>
                <label><span>{t('fatigue')}</span><Num value={fatigue} onChange={setFatigue} min={1} max={5} label={t('fatigue')} /></label>
                <label><span>{t('soreness')}</span><Num value={soreness} onChange={setSoreness} min={1} max={5} label={t('soreness')} /></label>
            </div>
            <Btn onClick={() => { const c: Checkin = { d: today, sleep, fatigue, soreness }; db.addCheckin(c); }}>{t('addEntry')}</Btn>
        </Card>

        <Card>
            <div className="ld-card-hrow">
                <div className="ld-card-h">{t('history')}</div>
                <span className="ld-section-m">{countPhrase(lang, sessions.length, 'session')}</span>
            </div>
            <div className="ld-list">{sessions.slice(0, 12).map((s: Session) => (
                <div key={s.id} className="ld-listrow">
                    {/* An interval session's history is its rounds: a set count of 0 and a
                        volume of 0 kg would be true and useless. The work is the rounds'
                        own stamps, so a round that was cut short counts only what it ran. */}
                    <div className="ld-listrow-main"><b>{s.name}</b><span>{s.mode === 'interval'
                        ? `${fmtDate(s.at, lang)} · ${countPhrase(lang, sessionRounds(s), 'round')} · ${t('pgWork')} ${fmtClock(Math.round(sessionWorkMs(s) / 1000))}`
                        : `${fmtDate(s.at, lang)} · ${countPhrase(lang, sessionSets(s), 'set')} · ${countPhrase(lang, sessionStats(s).exercisesDone, 'exercise')}`}</span></div>
                    {s.mode === 'interval' ? null : <div className="ld-listrow-v" dir="ltr">{sessionVolume(s)} kg</div>}
                </div>
            ))}</div>
        </Card>
        </div>;
}
