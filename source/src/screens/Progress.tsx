import React, { useMemo, useState } from 'react';
import { Bars, Btn, Card, Line, Num } from '../ui';
import { useDB } from '../lib/store';
import { EX_BY_ID, exerciseName } from '../data/exercises';
import {
    DAY, checkinTrend, exerciseHistory, fmtDate, personalRecords, r1, sessionSets, sessionStats, sessionVolume,
    sessionsThisWeek, setsByGroup, streakDays, weekStart, weeklySets, weeklyVolume,
} from '../lib/logic';
import { compareExercise, comparableExercises, fmtLoad } from '../lib/plan';
import type { Checkin, Lang, Session, Unit } from '../lib/types';
import { GROUPS } from '../lib/types';
import type { ShellProps } from '../App';
import { gLabel } from './shared';
import { countLabel, countPhrase, dualText, streakLabel } from '../i18n';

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

export function Progress({ t, lang, go }: ShellProps) {
    const db = useDB();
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

    if (!sessions.length) {
        return <>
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
        </>;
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

    return <>
        <section className="ld-section">
            <div className="ld-section-k">{t('tabProgress')}</div>
            <div className="ld-section-t">
                <span>{t('numbersTitle')}</span>
                <span className="ld-section-m">{countPhrase(lang, sessions.length, 'session')}</span>
            </div>
        </section>

        {/* The week leads the screen: one number, how it moved, and the two counts
            that sit beside it. The three-stat box it replaces gave the same weight
            to a number that is the point and two that are context. */}
        <section className="gb-card">
            <div className="gb-card-h">
                <div className="gb-card-t">{t('thisWeek')}</div>
                {weekDelta !== null ? <span className={`gb-chip-delta ${weekDeltaTone}`}>
                    <span dir="ltr">{`${weekDelta > 0 ? '+' : ''}${weekDelta}%`}</span>
                </span> : null}
            </div>
            <div className="gb-lead">
                <div className="gb-lead-v" dir="ltr">{thisWeekSets}</div>
                <div className="gb-lead-l">{thisWeekSets === 2 && lang === 'ar' ? 'مجموعتان' : t('weekSets')}</div>
            </div>
            <div className="ld-kv">
                <div><span>{t('prevWeek')}</span><b dir="ltr">{prevTotalSets}</b></div>
                <div><span>{t('streak')}</span><b>{streakDays(sessions) === 2 && lang === 'ar' ? 'يومان متتاليان' : streakLabel(lang, streakDays(sessions))}</b></div>
            </div>
        </section>

        <Card>
            <div className="ld-card-h">{t('weekSummary')}</div>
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
                {Array.from(new Set(sessions.flatMap((s) => s.entries.map((e) => e.exId)))).map((id) => (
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
            <div className="ld-card-h">{t('history')}</div>
            <div className="ld-list">{sessions.slice(0, 12).map((s: Session) => (
                <div key={s.id} className="ld-listrow">
                    <div className="ld-listrow-main"><b>{s.name}</b><span>{fmtDate(s.at, lang)} · {countPhrase(lang, sessionSets(s), 'set')} · {countPhrase(lang, sessionStats(s).exercisesDone, 'exercise')}</span></div>
                    <div className="ld-listrow-v" dir="ltr">{sessionVolume(s)} kg</div>
                </div>
            ))}</div>
        </Card>
    </>;
}
