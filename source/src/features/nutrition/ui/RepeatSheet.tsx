/* Repeat an item, or a whole meal, from a past day (plan §2.2).
 *
 * The past day is read through the same `log.day` the log screen uses, and the
 * copy is one call to `log.repeatAs`, so the whole meal lands in one transaction
 * or not at all.
 *
 * Two things the sheet is careful about:
 * - The target meal is the person's choice, not the clock's: the sheet opens with
 *   nothing picked, says so, and keeps the repeat buttons disabled until a meal is
 *   chosen. A copy that quietly lands in the meal nearest the current time is a
 *   copy in the wrong place, and moving it afterwards is work the person did not
 *   ask for.
 * - Every ingredient is reviewable before the copy is written: the amount starts
 *   at what was logged and can be changed, and the number beside it is path B's
 *   own preview of that amount, never this screen's arithmetic. */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { Lang } from '../../../lib/types';
import type { MealSlot, Quantity } from '../contracts';
import { basisUnit } from '../contracts';
import { Amount, Sheet } from './parts';
import { AmountStepper } from './QuantityPicker';
import { MEALS, addDays, dateLong, mealLabel, quantityLabel, unitLabel } from './format';
import { nt } from './i18n';
import type { DayView, LoggedEntry, NutritionPorts, PortionPreview } from './ports';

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
    /* The amount each ingredient is copied at, by entry id. Absent means the
       amount it was logged at. */
    const [amounts, setAmounts] = useState<Record<string, number>>({});
    /* The same amounts, readable at the instant the confirm is pressed: the copy
       must use what the person last confirmed, not what the previous render saw. */
    const amountsNow = useRef<Record<string, number>>({});
    const [previews, setPreviews] = useState<Record<string, PortionPreview>>({});
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        if (!open) return;
        setSource(addDays(todayKey, -1));
        setMeal(null);
        setError(null);
        setAmounts({});
        setPreviews({});
        amountsNow.current = {};
    }, [open, todayKey]);

    /* `ports` is deliberately not a dependency: the screen builds the ports object
       on every render, so depending on it re-ran this effect and wiped the amounts
       the person had just confirmed. The staged amounts belong to the open sheet
       and the source day, and nothing else clears them. */
    useEffect(() => {
        if (!open) return;
        let alive = true;
        setLoading(true);
        setFailed(false);
        setAmounts({});
        setPreviews({});
        amountsNow.current = {};
        ports.log.day(source)
            .then((v) => { if (alive) { setView(v); setLoading(false); } })
            .catch(() => { if (alive) { setView(null); setLoading(false); setFailed(true); } });
        return () => { alive = false; };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open, source]);

    const amountOf = (row: LoggedEntry): number => {
        const edited = amountsNow.current[row.entry.id];
        return typeof edited === 'number' ? edited : row.entry.resolved.amount;
    };

    /* The quantity a row is copied at, in the unit its food is measured in. */
    const quantityOf = (row: LoggedEntry): Quantity => {
        const unit = basisUnit(row.entry.snapshot.basis);
        return { amount: amountOf(row), unit };
    };

    const setAmount = async (row: LoggedEntry, amount: number) => {
        amountsNow.current = { ...amountsNow.current, [row.entry.id]: amount };
        setAmounts(amountsNow.current);
        const unit = basisUnit(row.entry.snapshot.basis);
        try {
            const preview = await ports.portion.scaleFromSnapshot(row.entry.snapshot, { amount, unit });
            setPreviews((prev) => ({ ...prev, [row.entry.id]: preview }));
        } catch {
            setPreviews((prev) => {
                const next = { ...prev };
                delete next[row.entry.id];
                return next;
            });
        }
    };

    const repeat = async (mealSlot: MealSlot, index: number | 'all') => {
        if (!view || !meal) return;
        const group = view.meals.find((m) => m.meal === mealSlot);
        if (!group) return;
        const rows = index === 'all' ? group.entries : [group.entries[index]];
        if (!rows.length) return;
        setBusy(true);
        setError(null);
        try {
            await ports.log.repeatAs(
                rows.map((row) => ({ entry: row.entry, quantity: quantityOf(row) })),
                { date: targetDate, meal },
            );
            onDone();
            onClose();
        } catch (e) {
            setError(String((e as Error)?.message || e));
        } finally {
            setBusy(false);
        }
    };

    const filled = view ? view.meals.filter((m) => m.entries.length > 0) : [];
    /* How many amounts were changed, so the confirm button can say the copy is
       not the original. */
    const edited = useMemo(() => Object.keys(amounts).length, [amounts]);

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

        {filled.length ? <p className="ld-note-fine">{nt(lang, 'repeatHint')}</p> : null}

        {filled.map((group) => <section key={group.meal} className="ld-nt-block">
            <div className="ld-nt-block-hrow">
                <div className="ld-nt-block-h">{mealLabel(lang, group.meal)}</div>
                <button type="button" className="ld-btn ld-btn-primary ld-btn-sm" disabled={busy || !meal}
                    onClick={() => repeat(group.meal, 'all')}>{nt(lang, 'repeatMeal')}</button>
            </div>
            <ul className="ld-nt-nlist">
                {group.entries.map((row, index) => {
                    const name = lang === 'ar'
                        ? row.entry.snapshot.name.ar || row.entry.snapshot.name.en
                        : row.entry.snapshot.name.en;
                    const preview = previews[row.entry.id] || row.amounts;
                    const unit = basisUnit(row.entry.snapshot.basis);
                    return <li key={row.entry.id} className="ld-nt-nrow ld-nt-repearrow">
                        <span className="ld-nt-nrow-l">
                            {name}
                            <span className="ld-nt-nrow-sub">{quantityLabel(lang, row.entry.quantity)}</span>
                        </span>
                        <span className="ld-nt-nrow-v">
                            {preview.energy.kcal !== null ? <Amount lang={lang} value={preview.energy.kcal} unit="kcal" /> : null}
                        </span>
                        <AmountStepper lang={lang} value={amountOf(row)} step={10} unit={unitLabel(lang, unit)}
                            label={name} parse={ports.parseAmount} onChange={(n) => { void setAmount(row, n); }} />
                        <button type="button" className="ld-btn ld-btn-quiet ld-btn-sm" disabled={busy || !meal}
                            aria-label={`${nt(lang, 'repeatItem')} ${name}`}
                            onClick={() => repeat(group.meal, index)}>{nt(lang, 'addToMeal')}</button>
                    </li>;
                })}
            </ul>
        </section>)}

        {edited ? <p className="ld-note-fine" role="status">
            <bdi className="ld-nt-num">{edited}</bdi> {nt(lang, 'repeatChanged')}
            <button type="button" className="ld-nt-act" onClick={() => { amountsNow.current = {}; setAmounts({}); setPreviews({}); }}>{nt(lang, 'undo')}</button>
        </p> : null}

        {error ? <p className="ld-nt-err" role="alert">{error}</p> : null}
        <div className="ld-nt-actions">
            <button type="button" className="ld-btn ld-btn-ghost" onClick={onClose}>{nt(lang, 'cancel')}</button>
        </div>
    </Sheet>;
}
