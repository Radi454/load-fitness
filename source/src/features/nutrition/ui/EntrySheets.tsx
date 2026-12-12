/* Editing one logged entry: its quantity, and the meal or date it belongs to
 * (plan §2.2). The entry keeps its frozen snapshot, so the numbers shown here
 * are the ones it was logged with, never today's catalog. */
import React, { useEffect, useMemo, useState } from 'react';
import type { Lang } from '../../../lib/types';
import type { FoodRevision, MealSlot, Quantity, ResolvedQuantity } from '../contracts';
import { basisUnit } from '../contracts';
import { Sheet } from './parts';
import { QuantityPicker } from './QuantityPicker';
import { MEALS, mealLabel, dateLong, isDateKey } from './format';
import { nt } from './i18n';
import type { LoggedEntry, NutritionPorts, PortionPreview } from './ports';
import { usablePortions } from './ports';

/** Change the amount of an existing entry. */
export function QuantitySheet({ open, onClose, lang, ports, row, onDone }: {
    open: boolean; onClose: () => void; lang: Lang; ports: NutritionPorts;
    row: LoggedEntry | null; onDone: () => void;
}) {
    const [food, setFood] = useState<FoodRevision | null>(null);
    const [checked, setChecked] = useState(false);
    const [quantity, setQuantity] = useState<Quantity>({ amount: 0, unit: 'g' });
    const [preview, setPreview] = useState<PortionPreview | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        if (!open || !row) return;
        setChecked(false);
        setFood(null);
        setQuantity(row.entry.quantity);
        setPreview(row.amounts);
        setError(null);
        setBusy(false);
        let alive = true;
        ports.search.get(row.entry.foodId, row.entry.foodRevision)
            .then((f) => { if (alive) { setFood(f); setChecked(true); } })
            .catch(() => { if (alive) { setFood(null); setChecked(true); } });
        return () => { alive = false; };
    }, [open, row, ports]);

    /* With the catalog revision still available the full picker is offered;
       without it only the basis unit can be edited, and the sheet says so. */
    useEffect(() => {
        if (!open || !row) return;
        let alive = true;
        const run = async () => {
            try {
                const p = food
                    ? await ports.portion.calculate(food, quantity)
                    : await ports.portion.scaleFromSnapshot(row.entry.snapshot, toResolved(row, quantity));
                if (alive) { setPreview(p); setError(null); }
            } catch (e) {
                if (alive) setError(String((e as Error)?.message || e));
            }
        };
        void run();
        return () => { alive = false; };
    }, [open, row, food, quantity, ports]);

    if (!row) return null;
    const portions = food ? usablePortions(food.portions) : [];
    const basis = food ? food.basis : row.entry.snapshot.basis;
    const name = lang === 'ar'
        ? row.entry.snapshot.name.ar || row.entry.snapshot.name.en
        : row.entry.snapshot.name.en;

    const save = async () => {
        setBusy(true);
        setError(null);
        try {
            await ports.log.update(row.entry.id, { quantity });
            onDone();
            onClose();
        } catch (e) {
            setError(String((e as Error)?.message || e));
        } finally {
            setBusy(false);
        }
    };

    return <Sheet open={open} onClose={onClose} closeLabel={nt(lang, 'close')} title={nt(lang, 'quantityTitle')} subtitle={name}>
        {!checked ? <p className="ld-note-fine">{nt(lang, 'loading')}</p> : <>
            {!food ? <p className="ld-note-fine">{nt(lang, 'gramsOnly')}</p> : null}
            <QuantityPicker lang={lang} basis={basis} portions={portions} allowVolume={!!food?.density}
                quantity={quantity} onChange={setQuantity} preview={preview} previewError={null}
                parse={ports.parseAmount} />
            {error ? <p className="ld-nt-err" role="alert">{error}</p> : null}
            <div className="ld-nt-actions">
                <button type="button" className="ld-btn ld-btn-ghost" onClick={onClose}>{nt(lang, 'cancel')}</button>
                <button type="button" className="ld-btn ld-btn-primary" disabled={busy} onClick={save}>
                    {busy ? nt(lang, 'loading') : nt(lang, 'applyQuantity')}
                </button>
            </div>
        </>}
    </Sheet>;
}

function toResolved(row: LoggedEntry, quantity: Quantity): ResolvedQuantity {
    const unit = basisUnit(row.entry.snapshot.basis);
    return { amount: quantity.amount, unit };
}

/** Move an entry to another meal, another date, or both. */
export function MoveSheet({ open, onClose, lang, ports, row, onDone }: {
    open: boolean; onClose: () => void; lang: Lang; ports: NutritionPorts;
    row: LoggedEntry | null; onDone: () => void;
}) {
    const [meal, setMeal] = useState<MealSlot>('lunch');
    const [date, setDate] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        if (!open || !row) return;
        setMeal(row.entry.meal);
        setDate(row.entry.date);
        setError(null);
        setBusy(false);
    }, [open, row]);

    if (!row) return null;
    const name = lang === 'ar'
        ? row.entry.snapshot.name.ar || row.entry.snapshot.name.en
        : row.entry.snapshot.name.en;
    const dateOk = isDateKey(date);

    const move = async () => {
        setBusy(true);
        setError(null);
        try {
            const change: { meal?: MealSlot; date?: string } = {};
            if (meal !== row.entry.meal) change.meal = meal;
            if (date !== row.entry.date) change.date = date;
            if (!change.meal && !change.date) { onClose(); return; }
            await ports.log.update(row.entry.id, change);
            onDone();
            onClose();
        } catch (e) {
            setError(String((e as Error)?.message || e));
        } finally {
            setBusy(false);
        }
    };

    return <Sheet open={open} onClose={onClose} closeLabel={nt(lang, 'close')} title={nt(lang, 'moveTitle')} subtitle={name}>
        <div className="ld-nt-block">
            <div className="ld-nt-block-h">{nt(lang, 'moveToMeal')}</div>
            <div className="ld-nt-mealsel-row" role="group" aria-label={nt(lang, 'moveToMeal')}>
                {MEALS.map((m) => <button key={m} type="button" aria-pressed={m === meal}
                    className={`ld-chip${m === meal ? ' is-on' : ''}`} onClick={() => setMeal(m)}>{mealLabel(lang, m)}</button>)}
            </div>
        </div>
        <label className="ld-nt-field">
            <span className="ld-nt-field-l">{nt(lang, 'moveToDate')}</span>
            <input className="ld-input" lang="en-GB" type="date" value={date} onChange={(e) => setDate(e.target.value)}
                aria-label={nt(lang, 'pickDate')} />
            <span className="ld-nt-field-h">{dateOk ? dateLong(lang, date) : nt(lang, 'pickDate')}</span>
        </label>
        {error ? <p className="ld-nt-err" role="alert">{error}</p> : null}
        <div className="ld-nt-actions">
            <button type="button" className="ld-btn ld-btn-ghost" onClick={onClose}>{nt(lang, 'cancel')}</button>
            <button type="button" className="ld-btn ld-btn-primary" disabled={busy || !dateOk} onClick={move}>
                {busy ? nt(lang, 'loading') : nt(lang, 'moveConfirm')}
            </button>
        </div>
    </Sheet>;
}
