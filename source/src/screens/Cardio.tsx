import React, { useState } from 'react';
import { Bars, Btn, Card, Chip, Num } from '../ui';
import { useDB } from '../lib/store';
import { EXERCISES, EX_BY_ID } from '../data/exercises';
import { cardioWeek, fmtDate, fmtMinutes, uid } from '../lib/logic';
import type { CardioEntry } from '../lib/types';
import type { ShellProps } from '../App';

export function Cardio({ t, lang }: ShellProps) {
    const db = useDB();
    const kinds = EXERCISES.filter((e) => e.group === 'cardio');
    const [kind, setKind] = useState(kinds.length ? kinds[0].id : '');
    const [min, setMin] = useState(30);
    const [km, setKm] = useState(0);
    const [hr, setHr] = useState(0);
    const [rpe, setRpe] = useState(5);
    const [incline, setIncline] = useState(0);
    const [saved, setSaved] = useState('');
    const week = cardioWeek(db.cardio, 8);
    const thisWeek = week[week.length - 1];

    const save = () => {
        const entry: CardioEntry = { id: uid('cd'), at: Date.now(), kind, min, km: km || undefined, hr: hr || undefined, rpe, incline: incline || undefined };
        db.addCardio(entry);
        setKm(0); setHr(0);
        setSaved(t('saved'));
        window.setTimeout(() => setSaved(''), 1500);
    };

    return <>
        {/* The screen had no header at all, so it opened on a form with nothing
            saying where you were; the week's minutes ride on the header line the
            way the session count does on Progress. */}
        <section className="ld-section">
            <div className="ld-section-k">{t('tabCardio')}</div>
            <div className="ld-section-t">
                <span>{t('cardioTitle')}</span>
                <span className="ld-section-m">{fmtMinutes(thisWeek.min, lang)}</span>
            </div>
        </section>

        <Card>
            {/* No card title here: the primary button already says what the card
                does, and two controls with one name was a defect this screen
                already had once. */}
            <div className="ld-chips ld-chipgrid">{kinds.map((k) => <Chip key={k.id} active={kind === k.id} onClick={() => setKind(k.id)}>{k.name[lang]}</Chip>)}</div>
            <div className="ld-editgrid">
                <label><span>{t('minutes')}</span><Num value={min} onChange={setMin} min={1} max={300} label={t('minutes')} /></label>
                <label><span>{t('distance')}</span><Num value={km} onChange={setKm} step={0.5} min={0} max={100} label={t('distance')} /></label>
                <label><span>{t('avgHr')}</span><Num value={hr} onChange={setHr} step={5} min={0} max={230} label={t('avgHr')} /></label>
                <label><span>{t('incline')}</span><Num value={incline} onChange={setIncline} min={0} max={30} label={t('incline')} /></label>
                <label><span>{t('rpe')}</span><Num value={rpe} onChange={setRpe} min={1} max={10} label={t('rpe')} /></label>
            </div>
            <Btn variant="primary" size="lg" full onClick={save}>{t('logCardio')}</Btn>
            {saved ? <p className="ld-msg" role="status">{saved}</p> : null}
        </Card>
        <Card>
            <div className="ld-card-h">{t('zone2')}</div>
            <p className="ld-p">{t('zone2Body')}</p>
            <div className="ld-zone">
                <div className="ld-zone-row"><span dir="ltr">RPE 4-6 / 10</span><b dir="ltr">60-70% HRmax</b></div>
                <div className="ld-zone-row"><span>{t('thisWeek')}</span><b>{fmtMinutes(thisWeek.min, lang)}</b></div>
            </div>
        </Card>
        <Card>
            <div className="ld-card-h">{t('cardioPerf')}</div>
            <Bars rows={week.map((w) => ({ label: fmtDate(w.at, lang), value: w.min }))} unit="min" />
            {db.cardio.length ? <div className="ld-list">{db.cardio.slice(0, 10).map((c) => {
                const ex = EX_BY_ID[c.kind];
                return <div key={c.id} className="ld-listrow">
                    <div className="ld-listrow-main"><b>{ex ? ex.name[lang] : c.kind}</b><span>{fmtDate(c.at, lang)} · {fmtMinutes(c.min, lang)}{c.km ? ` · ${c.km} km` : ''}{c.hr ? ` · ${c.hr} bpm` : ''}{c.incline ? <> · <span dir="ltr">{c.incline}%</span></> : ''}</span></div>
                    <div className="ld-listrow-v" dir="ltr">RPE {c.rpe}</div>
                </div>;
            })}</div> : <p className="ld-p">{t('cardioEmpty')}</p>}
        </Card>
    </>;
}
