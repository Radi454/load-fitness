/* Saved meals (plan §2.4): save a set of entries under a name and log it again
 * in one tap, with the quantities reviewable first.
 *
 * A saved meal carries the frozen snapshot of every item (contract rule 2c), so
 * logging it again never needs the catalog. Re-logging creates new entry ids;
 * that is path B's job, not this file's. */
import React, { useEffect, useState } from 'react';
import type { Lang } from '../../../lib/types';
import type { FoodLogEntry, MealSlot, Quantity, ResolvedQuantity } from '../contracts';
import { basisUnit } from '../contracts';
import { Amount, Field, Sheet } from './parts';
import { AmountStepper } from './QuantityPicker';
import { latin, mealLabel, MEALS, unitLabel } from './format';
import { nt } from './i18n';
import type { NutritionPorts, PortionPreview, SavedMealReview, SavedMealView } from './ports';

function MealChips({ lang, meal, onChange }: { lang: Lang; meal: MealSlot; onChange: (m: MealSlot) => void }) {
    return <div className="ld-nt-mealsel">
        <span className="ld-nt-mealsel-k">{nt(lang, 'repeatInto')}</span>
        <div className="ld-nt-mealsel-row" role="group" aria-label={nt(lang, 'moveToMeal')}>
            {MEALS.map((m) => <button key={m} type="button" aria-pressed={m === meal}
                className={`ld-chip${m === meal ? ' is-on' : ''}`} onClick={() => onChange(m)}>{mealLabel(lang, m)}</button>)}
        </div>
    </div>;
}

/** Re-log a saved meal: every item, its quantity, and one button to log it. */
export function SavedMealSheet({ open, onClose, lang, ports, view, date, defaultMeal, onLogged }: {
    open: boolean; onClose: () => void; lang: Lang; ports: NutritionPorts;
    view: SavedMealView | null; date: string; defaultMeal: MealSlot; onLogged: (meal: MealSlot) => void;
}) {
    const [review, setReview] = useState<SavedMealReview | null>(null);
    const [failed, setFailed] = useState(false);
    const [meal, setMeal] = useState<MealSlot>(defaultMeal);
    const [overrides, setOverrides] = useState<(Quantity | null)[]>([]);
    const [previews, setPreviews] = useState<(PortionPreview | null)[]>([]);
    /* Items taken out before logging: a saved meal is a template, and the plan
       asks for one item to be droppable without editing the saved meal itself. */
    const [dropped, setDropped] = useState<number[]>([]);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        if (!open || !view) return;
        setReview(null); setFailed(false); setMeal(defaultMeal); setOverrides([]); setPreviews([]);
        setDropped([]); setError(null);
        let alive = true;
        ports.saved.review(view.meal.id)
            .then((r) => {
                if (!alive) return;
                setReview(r);
                setOverrides(r.items.map(() => null));
                setPreviews(r.items.map((i) => i.amounts));
            })
            .catch(() => { if (alive) setFailed(true); });
        return () => { alive = false; };
    }, [open, view, ports, defaultMeal]);

    const setAmount = async (index: number, amount: number) => {
        if (!review) return;
        const item = review.items[index].item;
        const unit = basisUnit(item.snapshot.basis);
        const quantity: Quantity = { amount, unit };
        setOverrides((prev) => prev.map((q, i) => (i === index ? quantity : q)));
        const resolved: ResolvedQuantity = { amount, unit };
        try {
            const p = await ports.portion.scaleFromSnapshot(item.snapshot, resolved);
            setPreviews((prev) => prev.map((x, i) => (i === index ? p : x)));
        } catch {
            setPreviews((prev) => prev.map((x, i) => (i === index ? null : x)));
        }
    };

    const log = async () => {
        if (!view) return;
        setBusy(true);
        setError(null);
        try {
            await ports.saved.log({ mealId: view.meal.id, date, meal, quantities: overrides, omit: dropped });
            onLogged(meal);
            onClose();
        } catch (e) {
            setError(String((e as Error)?.message || e));
        } finally {
            setBusy(false);
        }
    };

    return <Sheet open={open} onClose={onClose} closeLabel={nt(lang, 'close')} title={view ? view.meal.name : nt(lang, 'savedMeals')}
        subtitle={nt(lang, 'reviewQuantities')}>
        {failed ? <p className="ld-nt-err" role="alert">{nt(lang, 'loadFailed')}</p> : null}
        {!review && !failed ? <p className="ld-note-fine">{nt(lang, 'loading')}</p> : null}
        {review ? <>
            <p className="ld-note-fine">{nt(lang, 'reviewHint')}</p>
            <ul className="ld-nt-reviewlist">
                {review.items.map((row, index) => {
                    if (dropped.includes(index)) return null;
                    const name = lang === 'ar' ? row.item.snapshot.name.ar || row.item.snapshot.name.en : row.item.snapshot.name.en;
                    const unit = basisUnit(row.item.snapshot.basis);
                    const current = overrides[index]?.unit === unit ? (overrides[index] as { amount: number }).amount : row.item.resolved.amount;
                    const preview = previews[index] || row.amounts;
                    return <li key={`${row.item.foodId}-${index}`} className="ld-nt-reviewrow">
                        <div className="ld-nt-reviewrow-head">
                            <span className="ld-nt-reviewrow-name">{name}</span>
                            {preview.energy.kcal !== null ? <Amount lang={lang} value={preview.energy.kcal} unit="kcal" /> : null}
                        </div>
                        <AmountStepper lang={lang} value={current} unit={unitLabel(lang, unit)} step={10}
                            label={name} parse={ports.parseAmount} onChange={(n) => { void setAmount(index, n); }} />
                        <button type="button" className="ld-nt-act is-danger"
                            aria-label={`${nt(lang, 'removeStaged')} ${name}`}
                            onClick={() => setDropped((list) => [...list, index])}>{nt(lang, 'removeStaged')}</button>
                    </li>;
                })}
            </ul>
            {dropped.length ? <p className="ld-note-fine">
                <bdi className="ld-nt-num">{latin(dropped.length)}</bdi> {nt(lang, 'removedFromMeal')}
                <button type="button" className="ld-nt-act" onClick={() => setDropped([])}>{nt(lang, 'undo')}</button>
            </p> : null}
            <MealChips lang={lang} meal={meal} onChange={setMeal} />
            {error ? <p className="ld-nt-err" role="alert">{error}</p> : null}
            <div className="ld-nt-actions">
                <button type="button" className="ld-btn ld-btn-ghost" onClick={onClose}>{nt(lang, 'cancel')}</button>
                <button type="button" className="ld-btn ld-btn-primary" disabled={busy} onClick={log}>
                    {busy ? nt(lang, 'loading') : nt(lang, 'logSavedMeal')}
                </button>
            </div>
        </> : null}
    </Sheet>;
}

/** Save the entries of one meal under a name. */
export function SaveMealSheet({ open, onClose, lang, ports, entries, meal, onSaved }: {
    open: boolean; onClose: () => void; lang: Lang; ports: NutritionPorts;
    entries: FoodLogEntry[]; meal: MealSlot; onSaved: () => void;
}) {
    const [name, setName] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [touched, setTouched] = useState(false);

    useEffect(() => {
        if (!open) return;
        setName('');
        setError(null);
        setTouched(false);
        setBusy(false);
    }, [open]);

    const save = async () => {
        setTouched(true);
        if (!name.trim()) return;
        setBusy(true);
        setError(null);
        try {
            await ports.saved.save({ name: name.trim(), entries });
            onSaved();
            onClose();
        } catch (e) {
            setError(String((e as Error)?.message || e));
        } finally {
            setBusy(false);
        }
    };

    return <Sheet open={open} onClose={onClose} closeLabel={nt(lang, 'close')} title={nt(lang, 'saveMealTitle')} subtitle={mealLabel(lang, meal)}>
        <p className="ld-note-fine">{nt(lang, 'saveMealHint')}</p>
        <p className="ld-note-fine"><bdi className="ld-nt-num">{latin(entries.length)}</bdi> {nt(lang, 'itemsCount')}</p>
        <Field label={nt(lang, 'saveMealName')}>
            <input className="ld-input" type="text" value={name} onChange={(e) => setName(e.target.value)}
                placeholder={meal === 'breakfast' ? 'فطاري المعتاد' : nt(lang, 'saveMealName')}
                aria-invalid={touched && !name.trim()} />
        </Field>
        {touched && !name.trim() ? <p className="ld-nt-err" role="alert">{nt(lang, 'nameRequired')}</p> : null}
        {error ? <p className="ld-nt-err" role="alert">{error}</p> : null}
        <div className="ld-nt-actions">
            <button type="button" className="ld-btn ld-btn-ghost" onClick={onClose}>{nt(lang, 'cancel')}</button>
            <button type="button" className="ld-btn ld-btn-primary" disabled={busy} onClick={save}>
                {busy ? nt(lang, 'loading') : nt(lang, 'save')}
            </button>
        </div>
    </Sheet>;
}
