/* Add item (plan §2.1, §2.3 and §2.4): search in Arabic, English and local
 * spellings, recent and saved, the raw/cooked state and the brand, a quantity by
 * grams, a documented portion or a supported volume, the calories and macros
 * before saving, then back to the same log day.
 *
 * §2.1 is the way out of a search that found nothing: the no-match state offers
 * «مش لاقي الصنف؟ أضف صنف جديد», and the same door stays open after results, so a
 * close-but-wrong food is not a dead end. Both open the label form with the
 * searched name filled in and editable, and the day and meal the person started
 * from are kept.
 *
 * §2.3 is the label's own portion against what was eaten: 40 g on the label and
 * 20 g eaten is half the values. The basis and the eaten amount are two fields,
 * and the preview between them is path B's number, never one this file works out.
 *
 * §2.4 is «احفظ وأضف للوجبة»: the food goes into «أصنافي» and the amount into the
 * day and meal in one storage operation. The attempt id is fixed when the form
 * opens, so a second tap or a retry after a failure logs the portion once, and a
 * failure that kept the food says so instead of claiming nothing happened.
 *
 * The search itself is path A's, and every number shown is path B's: this file
 * only collects what the person chose. */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { Lang } from '../../../lib/types';
import type { FoodRevision, MeasureUnit, MealSlot, NutrientAmounts, Quantity } from '../contracts';
import { basisUnit } from '../contracts';
import { Amount, Failure, Field, Sheet } from './parts';
import { PreviewBlock, QuantityPicker } from './QuantityPicker';
import { dateShort, mealLabel, MEALS, prepLabel, statusLabel, latin, unitLabel } from './format';
import { nt, ntFill } from './i18n';
import type { FoodRow, ManualFoodInput, NutritionPorts, PortionPreview, SavedMealView } from './ports';
import { usablePortions } from './ports';

type Step = 'search' | 'quantity' | 'label' | 'energy';

type Props = {
    open: boolean;
    onClose: () => void;
    lang: Lang;
    ports: NutritionPorts;
    date: string;
    defaultMeal: MealSlot;
    /** Called after something was written, so the log can reload the same day and
     *  say which of the two things happened. */
    onDone: (result: { logged: boolean; meal: MealSlot }) => void;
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
    /** 'per100' means the label's numbers are a per-100 column; 'portion' means
     *  they are for the portion the label states. */
    mode: 'per100' | 'portion';
    unit: MeasureUnit;
    /** The portion the label states, when mode is 'portion'. */
    labelAmount: string;
    /** How much the person actually ate, in the label's unit. */
    eaten: string;
    kcal: string;
    protein: string;
    carb: string;
    fat: string;
    brand: string;
    fiber: string;
    sugar: string;
    satfat: string;
    sodium: string;
};

function emptyFields(name: string): ManualFields {
    return {
        name,
        mode: 'portion',
        unit: 'g',
        labelAmount: '100',
        eaten: '100',
        kcal: '', protein: '', carb: '', fat: '', brand: '',
        fiber: '', sugar: '', satfat: '', sodium: '',
    };
}

type FormSubmit = { input: ManualFoodInput; quantity: Quantity };

/** What the form currently says, in the shape the ports take. Null until the two
 *  amounts and the calories are usable. */
function readForm(
    f: ManualFields,
    kind: 'label' | 'energy_only',
    parse: (raw: string) => number | null,
    parseValue: (raw: string) => number | null,
): FormSubmit | null {
    const name = f.name.trim();
    const kcal = parse(f.kcal);
    const labelAmount = f.mode === 'portion' ? parse(f.labelAmount) : 100;
    const eaten = parse(f.eaten);
    if (!name || kcal === null || kcal <= 0 || labelAmount === null || eaten === null) return null;

    const nutrients: NutrientAmounts = { energy_kcal: kcal };
    const rows: [keyof ManualFields, keyof NutrientAmounts][] = kind === 'label'
        ? [
            ['protein', 'protein_g'], ['carb', 'carb_g'], ['fat', 'fat_g'], ['fiber', 'fiber_g'],
            ['sugar', 'sugar_g'], ['satfat', 'satfat_g'], ['sodium', 'sodium'],
        ]
        : [];
    for (const [field, nutrient] of rows) {
        /* A zero the label states is a value; an empty field stays unknown. */
        const value = parseValue(String(f[field]));
        if (value !== null) nutrients[nutrient] = value;
    }

    return {
        input: {
            kind,
            name,
            brand: f.brand.trim() ? f.brand.trim() : null,
            basis: { kind: f.unit === 'ml' ? 'per_100_ml' : 'per_100_g' },
            labelAmount,
            nutrients,
        },
        quantity: { amount: eaten, unit: f.unit },
    };
}

function ManualForm({ lang, kind, busy, error, retry, parse, parseValue, ports, initialName, onCancel, onSaveAndLog, onSaveOnly }: {
    lang: Lang;
    kind: 'label' | 'energy_only';
    busy: boolean;
    error: string | null;
    retry: boolean;
    parse: (raw: string) => number | null;
    parseValue: (raw: string) => number | null;
    ports: NutritionPorts;
    initialName: string;
    onCancel: () => void;
    onSaveAndLog: (submit: FormSubmit) => void;
    onSaveOnly: (submit: FormSubmit) => void;
}) {
    const [f, setF] = useState<ManualFields>(() => emptyFields(initialName));
    const [touched, setTouched] = useState(false);
    const [more, setMore] = useState(false);
    const [preview, setPreview] = useState<PortionPreview | null>(null);
    const [previewError, setPreviewError] = useState<string | null>(null);
    /* Until the person types their own amount eaten, it follows the portion the
       label is for: one number to type when they ate the whole portion. */
    const [eatenEdited, setEatenEdited] = useState(false);
    const set = (k: keyof ManualFields) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
        setF((prev) => ({ ...prev, [k]: e.target.value }));
    const setLabelAmount = (e: React.ChangeEvent<HTMLInputElement>) => {
        const value = e.target.value;
        setF((prev) => ({ ...prev, labelAmount: value, eaten: eatenEdited ? prev.eaten : value }));
    };
    const setEaten = (e: React.ChangeEvent<HTMLInputElement>) => {
        setEatenEdited(true);
        setF((prev) => ({ ...prev, eaten: e.target.value }));
    };

    /* The same label, with the amount the label is for kept as the default
       amount eaten: one number to type when the person ate the whole portion. */
    const setMode = (mode: 'per100' | 'portion') => setF((prev) => ({
        ...prev,
        mode,
        eaten: eatenEdited ? prev.eaten : (mode === 'per100' ? '100' : prev.labelAmount),
        labelAmount: mode === 'per100' ? '100' : prev.labelAmount,
    }));

    const nameOk = f.name.trim().length > 0;
    const kcalOk = (parse(f.kcal) ?? 0) > 0;
    const labelOk = f.mode === 'per100' || (parse(f.labelAmount) ?? 0) > 0;
    const eatenOk = (parse(f.eaten) ?? 0) > 0;
    const submit = readForm(f, kind, parse, parseValue);

    const rows: { key: keyof ManualFields; label: string }[] = kind === 'label'
        ? [
            { key: 'protein', label: nt(lang, 'proteinG') },
            { key: 'carb', label: nt(lang, 'carbG') },
            { key: 'fat', label: nt(lang, 'fatG') },
            { key: 'fiber', label: nt(lang, 'fiberG') },
            { key: 'sugar', label: nt(lang, 'sugarG') },
            { key: 'satfat', label: nt(lang, 'satfatG') },
            { key: 'sodium', label: nt(lang, 'sodiumMg') },
        ]
        : [];
    const missing = rows.filter((r) => parseValue(String(f[r.key])) === null).map((r) => r.label);

    /* The preview is path B's: the form sends what it has and shows what comes
       back, including the share between the label's portion and the eaten one. */
    const previewKey = submit ? JSON.stringify(submit) : '';
    useEffect(() => {
        if (!submit) { setPreview(null); setPreviewError(null); return; }
        let alive = true;
        const timer = setTimeout(() => {
            ports.manual.preview(submit.input, submit.quantity)
                .then((p) => { if (alive) { setPreview(p); setPreviewError(null); } })
                .catch((e: unknown) => { if (alive) { setPreview(null); setPreviewError(String((e as Error)?.message || e)); } });
        }, 160);
        return () => { alive = false; clearTimeout(timer); };
        /* The fields that change the answer, as one key: the object itself is new
           on every render. */
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [ports, previewKey]);

    const eatenDiffers = f.mode === 'portion' && submit
        && (parse(f.labelAmount) ?? 0) !== (parse(f.eaten) ?? 0);

    const go = (action: (s: FormSubmit) => void) => {
        setTouched(true);
        if (!submit) return;
        action(submit);
    };

    return <div className="ld-nt-form">
        <Field label={nt(lang, 'foodName')}>
            <input className="ld-input" type="text" value={f.name} onChange={set('name')}
                placeholder={nt(lang, 'foodNamePlaceholder')}
                aria-invalid={touched && !nameOk} />
        </Field>
        {touched && !nameOk ? <p className="ld-nt-err" role="alert">{nt(lang, 'nameRequired')}</p> : null}

        <div className="ld-nt-mealsel">
            <span className="ld-nt-mealsel-k">{nt(lang, 'labelBasisTitle')}</span>
            <div className="ld-nt-mealsel-row" role="group" aria-label={nt(lang, 'labelBasisTitle')}>
                <button type="button" aria-pressed={f.mode === 'portion'}
                    className={`ld-chip${f.mode === 'portion' ? ' is-on' : ''}`} onClick={() => setMode('portion')}>
                    {nt(lang, 'basisPortion')}
                </button>
                <button type="button" aria-pressed={f.mode === 'per100'}
                    className={`ld-chip${f.mode === 'per100' ? ' is-on' : ''}`} onClick={() => setMode('per100')}>
                    {nt(lang, 'basisPer100')}
                </button>
            </div>
        </div>

        <div className="ld-nt-two">
            {f.mode === 'portion' ? <Field label={nt(lang, 'servingSize')}>
                <input className="ld-input" type="text" inputMode="decimal" value={f.labelAmount} onChange={setLabelAmount}
                    aria-invalid={touched && !labelOk} />
            </Field> : <Field label={nt(lang, 'servingSize')}>
                <span className="ld-input ld-nt-static"><bdi className="ld-nt-num">{latin(100)}</bdi></span>
            </Field>}
            <Field label={nt(lang, 'unitField')}>
                <select className="ld-input" value={f.unit} onChange={set('unit')} aria-label={nt(lang, 'unitField')}>
                    <option value="g">{nt(lang, 'unitGrams')}</option>
                    <option value="ml">{nt(lang, 'unitVolume')}</option>
                </select>
            </Field>
        </div>
        {touched && !labelOk ? <p className="ld-nt-err" role="alert">{nt(lang, 'amountRequired')}</p> : null}

        <Field label={nt(lang, 'energyKcal')}>
            <input className="ld-input" type="text" inputMode="decimal" value={f.kcal} onChange={set('kcal')}
                aria-invalid={touched && !kcalOk} />
        </Field>
        {touched && !kcalOk ? <p className="ld-nt-err" role="alert">{nt(lang, 'energyRequired')}</p> : null}

        {kind === 'label' ? <div className="ld-nt-form-grid">
            {rows.slice(0, 3).map((r) => <Field key={String(r.key)} label={r.label} hint={nt(lang, 'optional')}>
                <input className="ld-input" type="text" inputMode="decimal" value={String(f[r.key])} onChange={set(r.key)} />
            </Field>)}
        </div> : null}

        <Field label={nt(lang, 'brandOptional')}>
            <input className="ld-input" type="text" value={f.brand} onChange={set('brand')} />
        </Field>

        {kind === 'label' ? <>
            <button type="button" className="ld-mini-btn" aria-expanded={more} onClick={() => setMore((v) => !v)}>
                {nt(lang, 'moreValues')}
            </button>
            {more ? <div className="ld-nt-form-grid">
                {rows.slice(3).map((r) => <Field key={String(r.key)} label={r.label} hint={nt(lang, 'optional')}>
                    <input className="ld-input" type="text" inputMode="decimal" value={String(f[r.key])} onChange={set(r.key)} />
                </Field>)}
            </div> : null}
        </> : null}

        <Field label={nt(lang, 'eatenAmount')}>
            <input className="ld-input" type="text" inputMode="decimal" value={f.eaten} onChange={setEaten}
                aria-invalid={touched && !eatenOk} />
        </Field>
        {touched && !eatenOk ? <p className="ld-nt-err" role="alert">{nt(lang, 'amountRequired')}</p> : null}
        {eatenDiffers ? <p className="ld-note-fine">{ntFill(lang, 'eatenScaled', {
            eaten: `${latin(parse(f.eaten) ?? 0, 2)} ${unitLabel(lang, f.unit)}`,
            label: `${latin(parse(f.labelAmount) ?? 0, 2)} ${unitLabel(lang, f.unit)}`,
        })}</p> : null}

        <div className="ld-nt-missbox">
            <div className="ld-nt-missbox-h">{nt(lang, 'whatIsMissing')}</div>
            {kind === 'energy_only'
                ? <p className="ld-note-fine">{nt(lang, 'missingMacrosOnly')}</p>
                : missing.length
                    ? <p className="ld-note-fine">{nt(lang, 'missingList')} {missing.join(' · ')}</p>
                    : <p className="ld-note-fine">{nt(lang, 'allKnown')}</p>}
        </div>

        {submit ? <PreviewBlock lang={lang} preview={preview} error={previewError} /> : null}

        {error ? <p className="ld-nt-err" role="alert">{error}</p> : null}

        <div className="ld-nt-actions">
            <button type="button" className="ld-btn ld-btn-ghost" onClick={onCancel}>{nt(lang, 'cancel')}</button>
            <button type="button" className="ld-btn ld-btn-quiet" disabled={busy} onClick={() => go(onSaveOnly)}>
                {nt(lang, 'saveFoodOnly')}
            </button>
            <button type="button" className="ld-btn ld-btn-primary" disabled={busy} onClick={() => go(onSaveAndLog)}>
                {busy ? nt(lang, 'loading') : nt(lang, retry ? 'retry' : 'saveAndAddMeal')}
            </button>
        </div>
    </div>;
}

/* ---------------------------------- sheet -------------------------------- */

function newOpId(): string {
    const c = globalThis.crypto as Crypto | undefined;
    if (c && typeof c.randomUUID === 'function') return c.randomUUID();
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function AddFoodSheet({ open, onClose, lang, ports, date, defaultMeal, onDone, onOpenSaved }: Props) {
    const [step, setStep] = useState<Step>('search');
    const [meal, setMeal] = useState<MealSlot>(defaultMeal);
    const [query, setQuery] = useState('');
    /* The name the label form opens with: the search the person just made. */
    const [manualName, setManualName] = useState('');
    const [rows, setRows] = useState<FoodRow[]>([]);
    const [recent, setRecent] = useState<FoodRow[]>([]);
    const [mine, setMine] = useState<FoodRow[]>([]);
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
    const [retryable, setRetryable] = useState(false);
    const [tick, setTick] = useState(0);

    /* The attempt this sheet is: a second tap, or a retry after a failure, is the
       same attempt and lands on the same entry. A new open is a new attempt. */
    const opId = useRef<string>(newOpId());
    const inFlight = useRef(false);

    /* Reset each time the sheet opens: the meal is the nearest one again. */
    useEffect(() => {
        if (!open) return;
        setStep('search');
        setMeal(defaultMeal);
        setQuery('');
        setManualName('');
        setFood(null);
        setPreview(null);
        setPreviewError(null);
        setError(null);
        setRetryable(false);
        setBusy(false);
        opId.current = newOpId();
        inFlight.current = false;
    }, [open, defaultMeal]);

    /* Recent foods, the person's own foods and saved meals, for the browse state. */
    useEffect(() => {
        if (!open) return;
        let alive = true;
        Promise.allSettled([ports.search.recent(6), ports.search.mine(20), ports.saved.list()])
            .then(([r, m, s]) => {
                if (!alive) return;
                setRecent(r.status === 'fulfilled' ? r.value : []);
                setMine(m.status === 'fulfilled' ? m.value : []);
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
            onDone({ logged: true, meal });
            onClose();
        } catch (e) {
            setError(String((e as Error)?.message || e));
        } finally {
            setBusy(false);
        }
    };

    /* «احفظ وأضف للوجبة»: one storage operation, one attempt id. */
    const saveAndLog = async (submit: FormSubmit) => {
        if (inFlight.current) return;
        inFlight.current = true;
        setBusy(true);
        setError(null);
        setRetryable(false);
        try {
            await ports.manual.saveAndLog(submit.input, { date, meal, quantity: submit.quantity, opId: opId.current });
            onDone({ logged: true, meal });
            onClose();
        } catch {
            /* Say what actually happened: the food may already be in «أصنافي»
               from an earlier save of the same label, and then only the log
               stopped. The attempt id is kept, so the retry cannot double it. */
            const stored = await ports.manual.isStored(submit.input).catch(() => false);
            setError(stored ? nt(lang, 'foodSavedNotLogged') : nt(lang, 'nothingSaved'));
            setRetryable(true);
        } finally {
            inFlight.current = false;
            setBusy(false);
        }
    };

    /* «احفظ الصنف بس»: the food, no entry. */
    const saveOnly = async (submit: FormSubmit) => {
        if (inFlight.current) return;
        inFlight.current = true;
        setBusy(true);
        setError(null);
        setRetryable(false);
        try {
            await ports.manual.saveOnly(submit.input);
            onDone({ logged: false, meal });
            onClose();
        } catch {
            setError(nt(lang, 'nothingSaved'));
            setRetryable(true);
        } finally {
            inFlight.current = false;
            setBusy(false);
        }
    };

    /* Both doors into the label form carry the searched name. */
    const openLabel = (target: 'label' | 'energy') => {
        setManualName(query.trim());
        setError(null);
        setRetryable(false);
        setStep(target);
    };

    const title = step === 'label' ? nt(lang, 'labelTitle')
        : step === 'energy' ? nt(lang, 'energyOnlyTitle')
            : nt(lang, 'addTitle');

    return <Sheet open={open} onClose={onClose} closeLabel={nt(lang, 'close')} title={title}
        subtitle={step === 'search' ? mealLabel(lang, meal) : `${dateShort(lang, date)} · ${mealLabel(lang, meal)}`}>
        {step === 'search' ? <>
            <MealSelect lang={lang} meal={meal} onChange={setMeal} />
            <div className="ld-nt-search">
                <input className="ld-input" type="search" value={query} onChange={(e) => setQuery(e.target.value)}
                    placeholder={nt(lang, 'searchPlaceholder')} aria-label={nt(lang, 'searchLabel')} autoComplete="off" />
            </div>

            {searchFailed ? <Failure title={nt(lang, 'searchFailed')} hint={nt(lang, 'loadFailedHint')}
                retryLabel={nt(lang, 'retry')} onRetry={() => setTick((n) => n + 1)} /> : null}

            {!query.trim() && !searchFailed ? <>
                {mine.length ? <section className="ld-nt-block">
                    <div className="ld-nt-block-h">{nt(lang, 'myFoods')}</div>
                    <div className="ld-nt-results">{mine.map((r) => <FoodResult key={`mine-${r.foodId}-${r.revision}`} lang={lang} row={r} onPick={() => pick(r)} />)}</div>
                </section> : null}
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
                    ? <>
                        <div className="ld-nt-results">{rows.map((r) => <FoodResult key={`${r.foodId}-${r.revision}`} lang={lang} row={r} onPick={() => pick(r)} />)}</div>
                        {/* §2.1: results that are close but not the food the person has
                            are not a dead end. */}
                        <div className="ld-nt-actions">
                            <button type="button" className="ld-btn ld-btn-quiet" onClick={() => openLabel('label')}>
                                {nt(lang, 'addNewFood')}
                            </button>
                        </div>
                    </>
                    : searching ? null : <div className="ld-nt-empty">
                        <p className="ld-p">{nt(lang, 'noResults')}</p>
                        <p className="ld-note-fine">{nt(lang, 'noResultsHint')}</p>
                        <div className="ld-nt-actions">
                            <button type="button" className="ld-btn ld-btn-primary" onClick={() => openLabel('label')}>
                                {nt(lang, 'addNewFoodCta')}
                            </button>
                        </div>
                        <p className="ld-note-fine">{nt(lang, 'addNewFoodHint')}</p>
                    </div>}
            </section> : null}

            {error ? <p className="ld-nt-err" role="alert">{error}</p> : null}

            <div className="ld-nt-actions">
                <button type="button" className="ld-btn ld-btn-ghost" onClick={() => openLabel('label')}>{nt(lang, 'addFromLabel')}</button>
                <button type="button" className="ld-btn ld-btn-quiet" onClick={() => openLabel('energy')}>{nt(lang, 'caloriesOnly')}</button>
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
            <ManualForm key={`label-${manualName}`} lang={lang} kind="label" busy={busy} error={error} retry={retryable}
                parse={ports.parseAmount} parseValue={ports.parseValue} ports={ports} initialName={manualName}
                onCancel={() => setStep('search')}
                onSaveAndLog={(submit) => { void saveAndLog(submit); }}
                onSaveOnly={(submit) => { void saveOnly(submit); }} />
        </> : null}

        {step === 'energy' ? <>
            <p className="ld-note-fine">{nt(lang, 'energyOnlyHint')}</p>
            <MealSelect lang={lang} meal={meal} onChange={setMeal} />
            <ManualForm key={`energy-${manualName}`} lang={lang} kind="energy_only" busy={busy} error={error} retry={retryable}
                parse={ports.parseAmount} parseValue={ports.parseValue} ports={ports} initialName={manualName}
                onCancel={() => setStep('search')}
                onSaveAndLog={(submit) => { void saveAndLog(submit); }}
                onSaveOnly={(submit) => { void saveOnly(submit); }} />
        </> : null}
    </Sheet>;
}
