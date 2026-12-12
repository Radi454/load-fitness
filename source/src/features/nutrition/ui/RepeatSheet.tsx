/* Repeat an item, or a whole meal, from a past day (plan §2.2).
 *
 * The past day is read through the same `log.day` the log screen uses, and the
 * repeat is one call to `log.repeat` so path B can do it in a single
 * transaction.
 *
 * The target meal is the person's choice, not the clock's: the sheet opens with
 * nothing picked, says so, and keeps the repeat buttons disabled until a meal is
 * chosen. A copy that quietly lands in the meal nearest the current time is a
 * copy in the wrong place, and moving it afterwards is work the person did not
 * ask for. */
import React, { useEffect, useState } from 'react';
import type { Lang } from '../../../lib/types';
import type { MealSlot } from '../contracts';
import { Amount, Sheet } from './parts';
import { MEALS, addDays, dateLong, mealLabel, quantityLabel } from './format';
import { nt } from './i18n';
import type { DayView, NutritionPorts } from './ports';

export function RepeatSheet({ open, onClose, lang, ports, todayKey, targetDate, onDone }: {
    open: boolean; onClose: () => void; lang: Lang; ports: NutritionPorts;
    todayKey: string; targetDate: string; onDone: () => void;
}) {
    const [source, setSource] = useState(addDays(todayKey, -1));
    const [view, setView] = useState<DayView | null>(null);
    const [loading, setLoading] = useState(false);
    const [failed, setFailed] = useState(false);
    /* Nothing is picked until the person picks it: see the header of this file. */
    const [meal, setMeal] = useState<MealSlot | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        if (!open) return;
        setSource(addDays(todayKey, -1));
        setMeal(null);
        setError(null);
    }, [open, todayKey]);

    useEffect(() => {
        if (!open) return;
        let alive = true;
        setLoading(true);
        setFailed(false);
        ports.log.day(source)
            .then((v) => { if (alive) { setView(v); setLoading(false); } })
            .catch(() => { if (alive) { setView(null); setLoading(false); setFailed(true); } });
        return () => { alive = false; };
    }, [open, source, ports]);

    const repeat = async (mealSlot: MealSlot, index: number | 'all') => {
        if (!view || !meal) return;
        const group = view.meals.find((m) => m.meal === mealSlot);
        if (!group) return;
        const entries = index === 'all' ? group.entries.map((e) => e.entry) : [group.entries[index].entry];
        if (!entries.length) return;
        setBusy(true);
        setError(null);
        try {
            await ports.log.repeat(entries, { date: targetDate, meal });
            onDone();
            onClose();
        } catch (e) {
            setError(String((e as Error)?.message || e));
        } finally {
            setBusy(false);
        }
    };

    const filled = view ? view.meals.filter((m) => m.entries.length > 0) : [];

    return <Sheet open={open} onClose={onClose} closeLabel={nt(lang, 'close')} title={nt(lang, 'repeatTitle')} subtitle={dateLong(lang, targetDate)}>
        <label className="ld-nt-field">
            <span className="ld-nt-field-l">{nt(lang, 'pickDate')}</span>
            <input className="ld-input" lang="en-GB" type="date" value={source} max={todayKey}
                onChange={(e) => setSource(e.target.value)} aria-label={nt(lang, 'pickDate')} />
            <span className="ld-nt-field-h">{dateLong(lang, source)}</span>
        </label>

        <div className="ld-nt-mealsel">
            <span className="ld-nt-mealsel-k">{meal ? nt(lang, 'repeatInto') : nt(lang, 'chooseTargetMeal')}</span>
            <div className="ld-nt-mealsel-row" role="group" aria-label={nt(lang, 'chooseTargetMeal')}>
                {MEALS.map((m) => <button key={m} type="button" aria-pressed={m === meal}
                    className={`ld-chip${m === meal ? ' is-on' : ''}`} onClick={() => setMeal(m)}>{mealLabel(lang, m)}</button>)}
            </div>
            {meal ? null : <p className="ld-note-fine" role="status">{nt(lang, 'pickMealFirst')}</p>}
        </div>

        {loading ? <p className="ld-note-fine">{nt(lang, 'loading')}</p> : null}
        {failed ? <p className="ld-nt-err" role="alert">{nt(lang, 'loadFailed')}</p> : null}
        {!loading && !failed && !filled.length ? <p className="ld-note-fine">{nt(lang, 'repeatNothing')}</p> : null}

        {filled.map((group) => <section key={group.meal} className="ld-nt-block">
            <div className="ld-nt-block-hrow">
                <div className="ld-nt-block-h">{mealLabel(lang, group.meal)}</div>
                <button type="button" className="ld-btn ld-btn-ghost ld-btn-sm" disabled={busy || !meal}
                    onClick={() => repeat(group.meal, 'all')}>{nt(lang, 'repeatMeal')}</button>
            </div>
            <ul className="ld-nt-nlist">
                {group.entries.map((row, index) => {
                    const name = lang === 'ar'
                        ? row.entry.snapshot.name.ar || row.entry.snapshot.name.en
                        : row.entry.snapshot.name.en;
                    return <li key={row.entry.id} className="ld-nt-nrow">
                        <span className="ld-nt-nrow-l">
                            {name}
                            <span className="ld-nt-nrow-sub">{quantityLabel(lang, row.entry.quantity)}</span>
                        </span>
                        <span className="ld-nt-nrow-v">
                            {row.amounts.energy.kcal !== null ? <Amount lang={lang} value={row.amounts.energy.kcal} unit="kcal" /> : null}
                        </span>
                        <button type="button" className="ld-btn ld-btn-quiet ld-btn-sm" disabled={busy || !meal}
                            aria-label={`${nt(lang, 'repeatItem')} ${name}`}
                            onClick={() => repeat(group.meal, index)}>{nt(lang, 'addToMeal')}</button>
                    </li>;
                })}
            </ul>
        </section>)}

        {error ? <p className="ld-nt-err" role="alert">{error}</p> : null}
        <div className="ld-nt-actions">
            <button type="button" className="ld-btn ld-btn-ghost" onClick={onClose}>{nt(lang, 'cancel')}</button>
        </div>
    </Sheet>;
}
