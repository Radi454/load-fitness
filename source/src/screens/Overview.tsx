import React, { useEffect, useMemo, useState } from 'react';
import { Btn, Card, Figure, Seg } from '../ui';
import { useDB } from '../lib/store';
import { EX_BY_ID } from '../data/exercises';
import { estimateMinutes } from '../lib/plan';
import { exerciseHistory, fmtDate, sessionStats, sessionVolume } from '../lib/logic';
import { countPhrase } from '../i18n';
import type { GroupId, Lang, TemplateEntry } from '../lib/types';
import type { ShellProps } from '../App';
import { ExerciseSheet, gLabel } from './shared';

/* The workout before it starts.
 *
 * This is the third panel of the reference: the session's own overview, not the
 * running session. Everything on it is read from the workout the trainee just
 * built and from the sessions already in the database, so the numbers are his
 * numbers and the empty states are the app's real ones. Starting goes through
 * the same startSession the rest of the app uses, so a running session still
 * gets the same continue-or-start-fresh sheet.
 */

export type ReviewWorkout = { entries: TemplateEntry[]; name: string; plan?: { id: string; day: number } };

type Tab = 'workout' | 'progress' | 'history';

function groupsOf(entries: TemplateEntry[]): GroupId[] {
    const out: GroupId[] = [];
    entries.forEach((e) => {
        const ex = EX_BY_ID[e.exId];
        if (ex && !out.includes(ex.group)) out.push(ex.group);
    });
    return out;
}

function Ring({ pct }: { pct: number }) {
    const r = 26;
    const c = 2 * Math.PI * r;
    const share = Math.max(0.04, Math.min(1, Math.abs(pct) / 40));
    return <svg className="gx-ring" viewBox="0 0 64 64" role="img" aria-label={`${pct > 0 ? '+' : ''}${pct}%`}>
        <defs>
            <linearGradient id="gxring" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0" stopColor="#29D9EC" />
                <stop offset="1" stopColor="#087BFF" />
            </linearGradient>
        </defs>
        <circle cx="32" cy="32" r={r} fill="none" stroke="#E4EEF9" strokeWidth="7" />
        <circle cx="32" cy="32" r={r} fill="none" stroke="url(#gxring)" strokeWidth="7" strokeLinecap="round"
            strokeDasharray={`${c * share} ${c}`} transform="rotate(-90 32 32)" />
        <text x="32" y="34" textAnchor="middle" className="gx-ring-t">{pct > 0 ? '+' : ''}{pct}%</text>
    </svg>;
}

/** Best set per session, with both axes labelled and the points drawn. Two
    points are a comparison, not a trend, so the line only appears from three. */
function WeightChart({ points, unit, lang }: { points: { at: number; top: number }[]; unit: string; lang: Lang }) {
    const w = 300, h = 104, padL = 34, padR = 10, padT = 10, padB = 22;
    const vals = points.map((p) => p.top);
    const min = Math.min(...vals);
    const max = Math.max(...vals);
    const span = max - min || Math.max(1, max * 0.1);
    const lo = Math.max(0, min - span * 0.25);
    const hi = max + span * 0.25;
    const x = (i: number) => padL + (points.length === 1 ? 0 : (i / (points.length - 1)) * (w - padL - padR));
    const y = (v: number) => padT + (1 - (v - lo) / (hi - lo)) * (h - padT - padB);
    const path = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(p.top).toFixed(1)}`).join(' ');
    const mid = (lo + hi) / 2;
    const short = (t: number) => new Date(t).toLocaleDateString(lang === 'ar' ? 'ar-EG' : 'en-GB', { day: 'numeric', month: 'short' });
    return <svg className="gx-chart" viewBox={`0 0 ${w} ${h}`} role="img" aria-label={`${unit}`}>
        {[lo, mid, hi].map((v, i) => <g key={i}>
            <line x1={padL} y1={y(v)} x2={w - padR} y2={y(v)} className="gx-grid-line" />
            <text x={padL - 6} y={y(v) + 3} textAnchor="end" className="gx-axis">{Math.round(v)}</text>
        </g>)}
        {points.length > 2 ? <path d={path} className="gx-chart-line" /> : null}
        {points.map((p, i) => <circle key={i} cx={x(i)} cy={y(p.top)} r="3" className="gx-chart-dot" />)}
        <text x={padL} y={h - 5} className="gx-axis">{short(points[0].at)}</text>
        <text x={w - padR} y={h - 5} textAnchor="end" className="gx-axis">{short(points[points.length - 1].at)}</text>
        <text x={w - padR} y={y(points[points.length - 1].top) - 7} textAnchor="end" className="gx-axis gx-axis-strong" direction="ltr">{points[points.length - 1].top} {unit}</text>
    </svg>;
}

export function Overview({ t, lang, workout, onBack, onStart }: {
    t: ShellProps['t']; lang: Lang; workout: ReviewWorkout; onBack: () => void; onStart: () => void;
}) {
    const db = useDB();
    const [tab, setTab] = useState<Tab>('workout');
    const [open, setOpen] = useState<string | null>(null);
    const [chartEx, setChartEx] = useState<string>(workout.entries[0] ? workout.entries[0].exId : '');

    /* A new screen starts at its top. Without this the overview opens at the
       scroll position of the builder the trainee just left. */
    useEffect(() => { window.scrollTo(0, 0); }, []);

    const entries = workout.entries;
    const minutes = estimateMinutes(entries);
    const groups = useMemo(() => groupsOf(entries), [entries]);
    /* The session will record the warm-up sets too, so the total here counts
       them, and each row says how many of its sets are warm-up. A count that
       disagrees with what the session does is a number the trainee catches. */
    const workSets = entries.reduce((a, e) => a + Math.max(1, e.sets), 0);
    const warmupSets = entries.reduce((a, e) => a + Math.max(0, e.warmup || 0), 0);
    const totalSets = workSets + warmupSets;
    const ids = useMemo(() => entries.map((e) => e.exId), [entries]);

    /* Per exercise: every logged session that trained it, oldest first. */
    const rows = useMemo(() => entries.map((e) => {
        const ex = EX_BY_ID[e.exId];
        const hist = exerciseHistory(db.sessions, e.exId);
        const now = hist.length ? hist[hist.length - 1] : null;
        const was = hist.length > 1 ? hist[hist.length - 2] : null;
        const pct = now && was && was.top > 0 ? Math.round(((now.top - was.top) / was.top) * 100) : null;
        return { e, ex, hist, now, was, pct };
    }), [entries, db.sessions]);

    /* The chart is one exercise at a time, the way the reference shows it: the
       workout's own exercises, and the one being looked at. */
    const charted = rows.find((r) => r.e.exId === chartEx) || rows[0];
    const points = charted ? charted.hist.slice(-8) : [];
    const chartPct = charted && charted.pct !== null ? charted.pct : null;

    /* History is the sessions that trained most of this workout, newest first. */
    const history = useMemo(() => {
        const need = Math.max(2, Math.ceil(ids.length / 2));
        return db.sessions
            .filter((s) => s.entries.filter((x) => ids.includes(x.exId)).length >= need)
            .sort((a, b) => b.at - a.at);
    }, [db.sessions, ids]);
    const last = history[0];

    return <div className="gx-ov">
        <div className="gx-ov-head">
            <button type="button" className="gx-back" aria-label={t('back')} onClick={onBack}>
                <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M15 5l-7 7 7 7" />
                </svg>
            </button>
            <div className="gx-ov-titles">
                <div className="gx-ov-title">{workout.name}</div>
                <div className="gx-ov-sub">{groups.map((g) => gLabel(g, lang)).join(' · ')}</div>
            </div>
            <span className="gx-time">
                <svg width="13" height="13" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                    <circle cx="12" cy="12" r="8.4" /><path d="M12 7.6V12l3 1.8" />
                </svg>
                {minutes} {t('minutesWord')}
            </span>
        </div>

        <Seg label={t('overviewTabs')} value={tab} onChange={(v) => setTab(v)} options={[
            { id: 'workout', label: t('overviewWorkout') },
            { id: 'progress', label: t('overviewProgress') },
            { id: 'history', label: t('overviewHistory') },
        ]} />

        {tab === 'workout' ? <>
            <div className="gx-meta">
                <span>{countPhrase(lang, entries.length, 'exercise')}</span>
                <span className="ld-dot" />
                <span>{countPhrase(lang, totalSets, 'set')}</span>
                {last ? <><span className="ld-dot" /><span>{t('lastDone')} {fmtDate(last.at, lang)}</span></> : null}
            </div>

            <div className="gx-rows">
                {rows.map(({ e, ex }, i) => ex ? <button type="button" key={`${e.exId}-${i}`} className="gx-row" onClick={() => setOpen(e.exId)}>
                    <span className="gx-thumb"><Figure ex={ex} height={46} playing={false} /></span>
                    <span className="gx-row-txt">
                        <span className="gx-row-n">{ex.name[lang]}</span>
                        <span className="gx-row-m">{countPhrase(lang, Math.max(1, e.sets), 'set')} · {e.reps[0]}-{e.reps[1]} {ex.unit === 'sec' ? 's' : t('repsWord')}{e.warmup ? ` · +${e.warmup} ${t('warmupShort')}` : ''}</span>
                    </span>
                    <span className="gx-chev" aria-hidden="true">
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M9 5l7 7-7 7" /></svg>
                    </span>
                </button> : null)}
            </div>

            <Card className="gx-card gx-progress">
                <div className="ld-card-hrow">
                    <div className="ld-card-h">{t('yourProgress')}</div>
                    <select className="gx-select" value={charted ? charted.e.exId : ''} aria-label={t('yourProgress')}
                        onChange={(ev) => setChartEx(ev.target.value)}>
                        {rows.map((r) => r.ex ? <option key={r.e.exId} value={r.e.exId}>{r.ex.name[lang]}</option> : null)}
                    </select>
                </div>
                {points.length > 1
                    ? <WeightChart points={points} unit={db.settings.unit} lang={lang} />
                    : <div className="gx-empty-line" />}
                <div className="gx-progress-foot">
                    <div>
                        <div className="gx-k">{t('bestWeight')}</div>
                        <div className="gx-v" dir="ltr">{charted && charted.now ? `${charted.now.top} ${db.settings.unit}` : '—'}</div>
                    </div>
                    {chartPct !== null ? <Ring pct={chartPct} /> : <span className="gx-first">{t('firstTime')}</span>}
                </div>
                {chartPct === null ? <p className="ld-note-fine">{t('firstTimeHint')}</p> : null}
            </Card>
        </> : null}

        {tab === 'progress' ? (rows.some((r) => r.now) ? <div className="gx-rows">
            {rows.map(({ e, ex, now, was, pct }, i) => ex ? <div className="gx-row is-static" key={`${e.exId}-${i}`}>
                <span className="gx-thumb"><Figure ex={ex} height={46} playing={false} /></span>
                <span className="gx-row-txt">
                    <span className="gx-row-n">{ex.name[lang]}</span>
                    <span className="gx-row-m">{now ? `${t('bestWeight')} ${now.top} ${db.settings.unit}` : t('noHistory')}{was ? ` · ${t('wasWord')} ${was.top} ${db.settings.unit}` : ''}</span>
                </span>
                {pct !== null ? <span className={`gx-pct${pct < 0 ? ' is-down' : ''}`} dir="ltr">{pct > 0 ? '+' : ''}{pct}%</span> : null}
            </div> : null)}
            <p className="gx-foot">{countPhrase(lang, rows.filter((r) => r.now).length, 'exercise')} {t('ofWord')} {countPhrase(lang, rows.length, 'exercise')} · {t('bestWeight')} {db.settings.unit}</p>
        </div> : <Card className="gx-card">
            <div className="ld-card-h">{t('noHistory')}</div>
            <p className="ld-p">{t('firstTimeHint')}</p>
        </Card>) : null}

        {tab === 'history' ? (history.length ? <div className="gx-rows">
            {history.slice(0, 8).map((s) => <div className="gx-row is-static" key={s.id}>
                <span className="gx-row-txt">
                    <span className="gx-row-n">{fmtDate(s.at, lang)}</span>
                    <span className="gx-row-m">{s.name} · {countPhrase(lang, sessionStats(s).exercisesDone, 'exercise')}</span>
                </span>
                <span className="gx-pct" dir="ltr">{sessionVolume(s)} kg</span>
            </div>)}
        </div> : <Card className="gx-card">
            <div className="ld-card-h">{t('noHistory')}</div>
            <p className="ld-p">{t('firstTimeHint')}</p>
        </Card>) : null}

        <div className="gx-cta">
            <Btn variant="primary" size="lg" full onClick={onStart}>
                <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="currentColor"><path d="M8 5l11 7-11 7z" /></svg>
                {t('startWorkout')}
            </Btn>
        </div>
        <div className="gx-tail" aria-hidden="true" />

        <ExerciseSheet ex={open ? EX_BY_ID[open] : null} lang={lang} t={t} onClose={() => setOpen(null)} />
    </div>;
}
