/* Add item (plan §2.3): search in Arabic, English and local spellings, recent
 * and saved, the raw/cooked state and the brand, a quantity by grams, a
 * documented portion or a supported volume, the calories and macros before
 * saving, then back to the same log day. Plus add-from-label and calories-only,
 * each stating which values are missing.
 *
 * The search itself is path A's, and every number shown is path B's: this file
 * only collects what the person chose. */
import React, { useEffect, useMemo, useState } from 'react';
import type { Lang } from '../../../lib/types';
import type { FoodRevision, MeasureUnit, MealSlot, NutrientAmounts, Quantity } from '../contracts';
import { basisUnit } from '../contracts';
import { Amount, Failure, Field, Sheet } from './parts';
import { MacroCells, PreviewBlock, QuantityPicker } from './QuantityPicker';
import { mealLabel, MEALS, prepLabel, statusLabel, latin, unitLabel } from './format';
import { nt } from './i18n';
import type { FoodRow, NutritionPorts, PortionPreview, SavedMealView } from './ports';
import { usablePortions } from './ports';

type Step = 'search' | 'quantity' | 'label' | 'energy';

type Props = {
    open: boolean;
    onClose: () => void;
    lang: Lang;
    ports: NutritionPorts;
    date: string;
    defaultMeal: MealSlot;
    /** Called after an entry was written, so the log can reload the same day. */
    onAdded: (meal: MealSlot) => void;
    /** Opens the saved-meals review (owned by the log screen). */
    /** Carries the meal the sheet was opened for, so the saved meal lands where the
     *  person started, not where the clock says they are. */
    onOpenSaved: (meal: SavedMealView, slot: MealSlot) => void;
};

function MealSelect({ lang, meal, onChange }: { lang: Lang; meal: MealSlot; onChange: (m: MealSlot) => void }) {
    return <div className="ld-nt-mealsel">
        <span className="ld-nt-mealsel-k">{nt(lang, 'repeatInto')}</span>
        <div className="ld-nt-mealsel-row" role="group" aria-label={nt(lang, 'moveToMeal')}>
            {MEALS.map((m) => (
                <button key={m} type="button" aria-pressed={m === meal}
                    className={`ld-chip${m === meal ? ' is-on' : ''}`} onClick={() => onChange(m)}>
                    {mealLabel(lang, m)}
                </button>
            ))}
        </div>
    </div>;
}

function FoodResult({ lang, row, onPick }: { lang: Lang; row: FoodRow; onPick: () => void }) {
    const name = lang === 'ar' ? row.name.ar || row.name.en : row.name.en || row.name.ar || '';
    return <button type="button" className="ld-nt-result" onClick={onPick}>
        <span className="ld-nt-result-main">
            <span className="ld-nt-result-name">{name}</span>
            <span className="ld-nt-result-tags">
                <span className={`ld-nt-tag is-prep-${row.preparation}`}>{prepLabel(lang, row.preparation)}</span>
                {row.brand ? <span className="ld-nt-tag is-quiet">{row.brand}</span> : null}
                <span className="ld-nt-tag is-quiet">{statusLabel(lang, row.valueStatus)}</span>
            </span>
        </span>
        <span className="ld-nt-result-end">
            {row.kcalPer100 !== null
                ? <Amount lang={lang} value={row.kcalPer100} unit="kcal" />
                : <span className="ld-nt-result-none">{nt(lang, 'energyMissing')}</span>}
            <span className="ld-nt-result-basis">
                {nt(lang, 'per')} <bdi className="ld-nt-num">{latin(100)}</bdi> {unitLabel(lang, row.unit)}
            </span>
        </span>
    </button>;
}

/* ------------------------------ label / energy form ----------------------- */

type ManualFields = {
    name: string;
    amount: string;
    unit: MeasureUnit;
    kcal: string;
    protein: string;
    carb: string;
    fat: string;
    fiber: string;
    sugar: string;
    satfat: string;
    sodium: string;
};

const EMPTY: ManualFields = {
    name: '', amount: '100', unit: 'g', kcal: '', protein: '', carb: '', fat: '',
    fiber: '', sugar: '', satfat: '', sodium: '',
};

function ManualForm({ lang, kind, busy, error, onCancel, onSubmit, parse }: {
    lang: Lang; kind: 'label' | 'energy_only'; busy: boolean; error: string | null;
    onCancel: () => void;
    parse: (raw: string) => number | null;
    onSubmit: (input: { name: string; amount: number; unit: MeasureUnit; nutrients: NutrientAmounts; missing: string[] }) => void;
}) {
    const [f, setF] = useState<ManualFields>(EMPTY);
    const [touched, setTouched] = useState(false);
    const set = (k: keyof ManualFields) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
        setF((prev) => ({ ...prev, [k]: e.target.value }));

    const amount = parse(f.amount);
    const kcal = parse(f.kcal);
    const name = f.name.trim();
    const nameOk = name.length > 0;
    const amountOk = amount !== null && amount > 0;
    const kcalOk = kcal !== null && kcal > 0;

    const rows: { key: keyof ManualFields; nutrient: keyof NutrientAmounts; label: string }[] = kind === 'label'
        ? [
            { key: 'protein', nutrient: 'protein_g', label: nt(lang, 'proteinG') },
            { key: 'carb', nutrient: 'carb_g', label: nt(lang, 'carbG') },
            { key: 'fat', nutrient: 'fat_g', label: nt(lang, 'fatG') },
            { key: 'fiber', nutrient: 'fiber_g', label: nt(lang, 'fiberG') },
            { key: 'sugar', nutrient: 'sugar_g', label: nt(lang, 'sugarG') },
            { key: 'satfat', nutrient: 'satfat_g', label: nt(lang, 'satfatG') },
            { key: 'sodium', nutrient: 'sodium', label: nt(lang, 'sodiumMg') },
        ]
        : [];

    const missing = rows.filter((r) => parse(String(f[r.key])) === null).map((r) => r.label);

    const submit = () => {
        setTouched(true);
        if (!nameOk || !amountOk || !kcalOk) return;
        const nutrients: NutrientAmounts = { energy_kcal: kcal };
        for (const r of rows) {
            const v = parse(String(f[r.key]));
            if (v !== null) nutrients[r.nutrient] = v;
        }
        onSubmit({ name, amount: amount as number, unit: f.unit, nutrients, missing });
    };

    return <div className="ld-nt-form">
        <Field label={nt(lang, 'foodName')}>
            <input className="ld-input" type="text" value={f.name} onChange={set('name')}
                placeholder={nt(lang, 'foodNamePlaceholder')}
                aria-invalid={touched && !nameOk} />
        </Field>
        {touched && !nameOk ? <p className="ld-nt-err" role="alert">{nt(lang, 'nameRequired')}</p> : null}

        <div className="ld-nt-two">
            <Field label={nt(lang, 'servingSize')}>
                <input className="ld-input" type="text" inputMode="decimal" value={f.amount} onChange={set('amount')}
                    aria-invalid={touched && !amountOk} />
            </Field>
            <Field label={nt(lang, 'unitField')}>
                <select className="ld-input" value={f.unit} onChange={set('unit')} aria-label={nt(lang, 'unitField')}>
                    <option value="g">{nt(lang, 'unitGrams')}</option>
                    <option value="ml">{nt(lang, 'unitVolume')}</option>
                </select>
            </Field>
        </div>
        {touched && !amountOk ? <p className="ld-nt-err" role="alert">{nt(lang, 'amountRequired')}</p> : null}

        <Field label={nt(lang, 'energyKcal')}>
            <input className="ld-input" type="text" inputMode="decimal" value={f.kcal} onChange={set('kcal')}
                aria-invalid={touched && !kcalOk} />
        </Field>
        {touched && !kcalOk ? <p className="ld-nt-err" role="alert">{nt(lang, 'energyRequired')}</p> : null}

        {kind === 'label' ? <div className="ld-nt-form-grid">
            {rows.map((r) => <Field key={String(r.key)} label={r.label} hint={nt(lang, 'optional')}>
                <input className="ld-input" type="text" inputMode="decimal" value={String(f[r.key])} onChange={set(r.key)} />
            </Field>)}
        </div> : null}

        <div className="ld-nt-missbox">
            <div className="ld-nt-missbox-h">{nt(lang, 'whatIsMissing')}</div>
            {kind === 'energy_only'
                ? <p className="ld-note-fine">{nt(lang, 'missingMacrosOnly')}</p>
                : missing.length
                    ? <p className="ld-note-fine">{nt(lang, 'missingList')} {missing.join(' · ')}</p>
                    : <p className="ld-note-fine">{nt(lang, 'allKnown')}</p>}
        </div>

        {error ? <p className="ld-nt-err" role="alert">{error}</p> : null}

        <div className="ld-nt-actions">
            <button type="button" className="ld-btn ld-btn-ghost" onClick={onCancel}>{nt(lang, 'cancel')}</button>
            <button type="button" className="ld-btn ld-btn-primary" disabled={busy} onClick={submit}>
                {busy ? nt(lang, 'loading') : nt(lang, 'saveFood')}
            </button>
        </div>
    </div>;
}

/* ---------------------------------- sheet -------------------------------- */

export function AddFoodSheet({ open, onClose, lang, ports, date, defaultMeal, onAdded, onOpenSaved }: Props) {
    const [step, setStep] = useState<Step>('search');
    const [meal, setMeal] = useState<MealSlot>(defaultMeal);
    const [query, setQuery] = useState('');
    const [rows, setRows] = useState<FoodRow[]>([]);
    const [recent, setRecent] = useState<FoodRow[]>([]);
    const [saved, setSaved] = useState<SavedMealView[]>([]);
    /* One read failing must not read as "nothing saved": the section says the
       list could not be read instead of showing an empty state. */
    const [listFailed, setListFailed] = useState(false);
    const [searching, setSearching] = useState(false);
    const [searchFailed, setSearchFailed] = useState(false);
    const [food, setFood] = useState<FoodRevision | null>(null);
    const [quantity, setQuantity] = useState<Quantity>({ amount: 100, unit: 'g' });
    const [preview, setPreview] = useState<PortionPreview | null>(null);
    const [previewError, setPreviewError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [tick, setTick] = useState(0);

    /* Reset each time the sheet opens: the meal is the nearest one again. */
    useEffect(() => {
        if (!open) return;
        setStep('search');
        setMeal(defaultMeal);
        setQuery('');
        setFood(null);
        setPreview(null);
        setPreviewError(null);
        setError(null);
        setBusy(false);
    }, [open, defaultMeal]);

    /* Recent foods and saved meals, for the empty-query state. */
    useEffect(() => {
        if (!open) return;
        let alive = true;
        Promise.allSettled([ports.search.recent(6), ports.saved.list()])
            .then(([r, s]) => {
                if (!alive) return;
                setRecent(r.status === 'fulfilled' ? r.value : []);
                setSaved(s.status === 'fulfilled' ? s.value : []);
                setListFailed(r.status === 'rejected' || s.status === 'rejected');
            });
        return () => { alive = false; };
    }, [open, ports, tick]);

    /* The search itself. The query goes to path A exactly as typed. */
    useEffect(() => {
        if (!open || step !== 'search') return;
        const q = query.trim();
        let alive = true;
        setSearchFailed(false);
        /* An empty field is the browse state: recent foods and saved meals, not
           a full catalog list. */
        if (!q) { setRows([]); setSearching(false); return; }
        setSearching(true);
        const timer = setTimeout(() => {
            ports.search.search(q, 20)
                .then((r) => { if (alive) { setRows(r); setSearching(false); } })
                .catch(() => { if (alive) { setRows([]); setSearching(false); setSearchFailed(true); } });
        }, 180);
        return () => { alive = false; clearTimeout(timer); };
    }, [open, step, query, ports, tick]);

    /* The preview for the chosen quantity, computed by path B. */
    useEffect(() => {
        if (!food || step !== 'quantity') return;
        let alive = true;
        setPreviewError(null);
        ports.portion.calculate(food, quantity)
            .then((p) => { if (alive) setPreview(p); })
            .catch((e: unknown) => { if (alive) { setPreview(null); setPreviewError(String((e as Error)?.message || e)); } });
        return () => { alive = false; };
    }, [food, quantity, step, ports]);

    const portions = useMemo(() => (food ? usablePortions(food.portions) : []), [food]);

    const pick = async (row: FoodRow) => {
        setError(null);
        try {
            const full = await ports.search.get(row.foodId, row.revision);
            if (!full) { setError(nt(lang, 'searchFailed')); return; }
            setFood(full);
            setQuantity({ amount: 100, unit: basisUnit(full.basis) });
            setStep('quantity');
        } catch (e) {
            setError(String((e as Error)?.message || e));
        }
    };

    const saveEntry = async () => {
        if (!food) return;
        setBusy(true);
        setError(null);
        try {
            await ports.log.add({ food, quantity, date, meal });
            onAdded(meal);
            onClose();
        } catch (e) {
            setError(String((e as Error)?.message || e));
        } finally {
            setBusy(false);
        }
    };

    const saveManual = async (kind: 'label' | 'energy_only', input: {
        name: string; amount: number; unit: MeasureUnit; nutrients: NutrientAmounts; missing: string[];
    }) => {
        setBusy(true);
        setError(null);
        try {
            const created = await ports.manual.create({
                kind,
                name: input.name,
                basis: { kind: input.unit === 'ml' ? 'per_100_ml' : 'per_100_g' },
                servingAmount: input.amount,
                nutrients: input.nutrients,
            });
            await ports.log.add({ food: created, quantity: { amount: input.amount, unit: input.unit }, date, meal });
            onAdded(meal);
            onClose();
        } catch (e) {
            setError(String((e as Error)?.message || e));
        } finally {
            setBusy(false);
        }
    };

    const title = step === 'label' ? nt(lang, 'labelTitle')
        : step === 'energy' ? nt(lang, 'energyOnlyTitle')
            : nt(lang, 'addTitle');

    return <Sheet open={open} onClose={onClose} closeLabel={nt(lang, 'close')} title={title} subtitle={step === 'search' ? mealLabel(lang, meal) : undefined}>
        {step === 'search' ? <>
            <MealSelect lang={lang} meal={meal} onChange={setMeal} />
            <div className="ld-nt-search">
                <input className="ld-input" type="search" value={query} onChange={(e) => setQuery(e.target.value)}
                    placeholder={nt(lang, 'searchPlaceholder')} aria-label={nt(lang, 'searchLabel')} autoComplete="off" />
            </div>

            {searchFailed ? <Failure title={nt(lang, 'searchFailed')} hint={nt(lang, 'loadFailedHint')}
                retryLabel={nt(lang, 'retry')} onRetry={() => setTick((n) => n + 1)} /> : null}

            {!query.trim() && !searchFailed ? <>
                <section className="ld-nt-block">
                    <div className="ld-nt-block-h">{nt(lang, 'recent')}</div>
                    {recent.length
                        ? <div className="ld-nt-results">{recent.map((r) => <FoodResult key={`${r.foodId}-${r.revision}`} lang={lang} row={r} onPick={() => pick(r)} />)}</div>
                        : <p className="ld-note-fine">{nt(lang, 'searchHint')}</p>}
                </section>
                <section className="ld-nt-block">
                    <div className="ld-nt-block-h">{nt(lang, 'savedMeals')}</div>
                    {saved.length
                        ? <div className="ld-nt-saved">{saved.map((s) => (
                            <button key={s.meal.id} type="button" className="ld-nt-savedrow" onClick={() => onOpenSaved(s, meal)}>
                                <span className="ld-nt-savedrow-main">
                                    <span className="ld-nt-savedrow-name">{s.meal.name}</span>
                                    <span className="ld-nt-savedrow-meta">
                                        <bdi className="ld-nt-num">{latin(s.itemCount)}</bdi> {nt(lang, 'itemsCount')}
                                    </span>
                                </span>
                                {s.kcal !== null ? <Amount lang={lang} value={s.kcal} unit="kcal" /> : null}
                            </button>
                        ))}</div>
                        : <p className="ld-note-fine">{nt(lang, listFailed ? 'loadFailed' : 'savedMealsEmpty')}</p>}
                </section>
            </> : null}

            {query.trim() && !searchFailed ? <section className="ld-nt-block">
                <div className="ld-nt-block-hrow">
                    <div className="ld-nt-block-h">{nt(lang, 'searchResults')}</div>
                    {searching ? <span className="ld-note-fine" role="status">{nt(lang, 'loading')}</span> : null}
                </div>
                {rows.length
                    ? <div className="ld-nt-results">{rows.map((r) => <FoodResult key={`${r.foodId}-${r.revision}`} lang={lang} row={r} onPick={() => pick(r)} />)}</div>
                    : searching ? null : <div className="ld-nt-empty">
                        <p className="ld-p">{nt(lang, 'noResults')}</p>
                        <p className="ld-note-fine">{nt(lang, 'noResultsHint')}</p>
                    </div>}
            </section> : null}

            {error ? <p className="ld-nt-err" role="alert">{error}</p> : null}

            <div className="ld-nt-actions">
                <button type="button" className="ld-btn ld-btn-ghost" onClick={() => setStep('label')}>{nt(lang, 'addFromLabel')}</button>
                <button type="button" className="ld-btn ld-btn-quiet" onClick={() => setStep('energy')}>{nt(lang, 'caloriesOnly')}</button>
            </div>
        </> : null}

        {step === 'quantity' && food ? <>
            <div className="ld-nt-foodhead">
                <div className="ld-nt-foodhead-name">
                    {lang === 'ar' ? food.names.ar || food.names.en : food.names.en}
                </div>
                <div className="ld-nt-result-tags">
                    <span className={`ld-nt-tag is-prep-${food.preparation}`}>{prepLabel(lang, food.preparation)}</span>
                    <span className="ld-nt-tag is-quiet">{statusLabel(lang, food.valueStatus)}</span>
                </div>
            </div>
            <QuantityPicker lang={lang} basis={food.basis} portions={portions}
                allowVolume={!!food.density} quantity={quantity} onChange={setQuantity}
                preview={preview} previewError={previewError} parse={ports.parseAmount}>
                <MealSelect lang={lang} meal={meal} onChange={setMeal} />
            </QuantityPicker>
            {error ? <p className="ld-nt-err" role="alert">{error}</p> : null}
            <div className="ld-nt-actions">
                <button type="button" className="ld-btn ld-btn-ghost" onClick={() => setStep('search')}>{nt(lang, 'back')}</button>
                <button type="button" className="ld-btn ld-btn-primary" disabled={busy} onClick={saveEntry}>
                    {busy ? nt(lang, 'loading') : nt(lang, 'saveToLog')}
                </button>
            </div>
        </> : null}

        {step === 'label' ? <>
            <p className="ld-note-fine">{nt(lang, 'labelHint')}</p>
            <MealSelect lang={lang} meal={meal} onChange={setMeal} />
            <ManualForm lang={lang} kind="label" busy={busy} error={error} parse={ports.parseAmount}
                onCancel={() => setStep('search')} onSubmit={(input) => { void saveManual('label', input); }} />
        </> : null}

        {step === 'energy' ? <>
            <p className="ld-note-fine">{nt(lang, 'energyOnlyHint')}</p>
            <MealSelect lang={lang} meal={meal} onChange={setMeal} />
            <ManualForm lang={lang} kind="energy_only" busy={busy} error={error} parse={ports.parseAmount}
                onCancel={() => setStep('search')} onSubmit={(input) => { void saveManual('energy_only', input); }} />
        </> : null}
    </Sheet>;
}
