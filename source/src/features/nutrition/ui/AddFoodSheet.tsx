/* Add item (plan §2.3 and §3): search in Arabic, English and local spellings,
 * my own foods, recent and saved, the raw/cooked state and the brand, a quantity
 * by grams, a documented portion or a supported volume, the calories and macros
 * before saving.
 *
 * §3's speed rules, which is what this file is shaped by:
 * - The day and the meal are pinned at the top for the whole search, so the
 *   person never has to remember which meal they are in.
 * - «أضف» writes the item and goes back to the log; «أضف وكمّل» writes it and
 *   comes back to the search for the next one in the same meal; «خلصت» saves the
 *   meal.
 * - The meal's running calories and known macros show while it is being built.
 * - The meal accepts as many items as it needs, any of them can be changed or
 *   taken out before it is saved, and the list scrolls under a footer that keeps
 *   the buttons where a thumb is.
 *
 * The search itself is path A's, and every number shown is path B's: this file
 * only collects what the person chose. */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { Lang } from '../../../lib/types';
import type { FoodRevision, MeasureUnit, MealSlot, NutrientAmounts, Quantity } from '../contracts';
import { basisUnit } from '../contracts';
import { Amount, Failure, Field, Sheet } from './parts';
import { MacroCells, PreviewBlock, QuantityPicker } from './QuantityPicker';
import { dateShort, dayLabel, foodName, mealLabel, MEALS, prepLabel, statusLabel, latin, unitLabel, quantityLabel } from './format';
import { countWord, nt, ntFill } from './i18n';
import type { DayView, FoodRow, ManualFoodInput, NutritionPorts, PortionPreview, PortionTotals, SavedMealView } from './ports';
import { usablePortions } from './ports';
import { addDraft, draftName, removeDraft, replaceDraft, type DraftItem } from './draft';
import { RecipeSheet } from './RecipeSheet';

type Step = 'search' | 'quantity' | 'label' | 'energy';
/** Which list the empty search field shows. The three chips by the field. */
type Browse = 'recent' | 'mine' | 'meals';

type Props = {
    open: boolean;
    onClose: () => void;
    lang: Lang;
    ports: NutritionPorts;
    date: string;
    defaultMeal: MealSlot;
    /** The day as the log already read it: the chosen meal's own rows are added to
     *  the staged items, so the number on screen is the meal, not just this tray. */
    day?: DayView | null;
    todayKey: string;
    /** Called after something was written, so the log can reload the same day and
     *  say which of the two things happened. */
    onDone: (result: { logged: boolean; meal: MealSlot }) => void;
    /** Opens the saved-meals review (owned by the log screen). */
    onOpenSaved: (meal: SavedMealView, slot: MealSlot) => void;
};

/* ------------------------------ the pinned day and meal ------------------- */

function DayMealStrip({ lang, date, todayKey, meal, onChange }: {
    lang: Lang; date: string; todayKey: string; meal: MealSlot; onChange: (m: MealSlot) => void;
}) {
    return <div className="ld-nt-pin">
        <div className="ld-nt-pin-top">
            <span className="ld-nt-pin-k">{nt(lang, 'loggingInto')}</span>
            <span className="ld-nt-pin-day">{dayLabel(lang, date, todayKey)}</span>
        </div>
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

function ManualForm({ lang, kind, busy, error, retry, parse, parseValue, ports, initialName, onCancel, onSaveAndLog, onSaveOnly, onStage }: {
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
    /** §3: save the food and keep it in the meal being built, without closing. */
    onStage: (submit: FormSubmit) => void;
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
            <button type="button" className="ld-btn ld-btn-ghost" disabled={busy} onClick={() => go(onStage)}>
                {nt(lang, 'addAndContinue')}
            </button>
            <button type="button" className="ld-btn ld-btn-primary" disabled={busy} onClick={() => go(onSaveAndLog)}>
                {busy ? nt(lang, 'loading') : nt(lang, retry ? 'retry' : 'saveAndAddMeal')}
            </button>
        </div>
    </div>;
}

/* ---------------------------------- sheet -------------------------------- */

/* ---------------------------------- sheet -------------------------------- */

export function AddFoodSheet({
    open, onClose, lang, ports, date, defaultMeal, day, todayKey, onDone, onOpenSaved,
}: Props) {
    const [step, setStep] = useState<Step>('search');
    const [meal, setMeal] = useState<MealSlot>(defaultMeal);
    const [browse, setBrowse] = useState<Browse>('mine');
    const [query, setQuery] = useState('');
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
    /** The staged row being changed, if the quantity step was opened from the tray. */
    const [editingKey, setEditingKey] = useState<string | null>(null);
    const [draft, setDraft] = useState<DraftItem[]>([]);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    /* A write that failed says «حاول تاني» on the button instead of pretending the
       attempt was a first one: the food may already be stored. */
    const [retryable, setRetryable] = useState(false);
    const [recipeOpen, setRecipeOpen] = useState(false);
    /* The name the label form opens with: the search text, so a missing food is
       typed once. */
    const [manualName, setManualName] = useState('');
    const [notice, setNotice] = useState<string | null>(null);
    /* One write at a time. A double tap lands in the same tick, before React has
       re-rendered with `busy`, so the guard has to be a ref: the meal is written
       once however fast the button is pressed. */
    const writing = useRef(false);
    const [tick, setTick] = useState(0);

    /* Reset each time the sheet opens: the meal is the nearest one again. */
    useEffect(() => {
        if (!open) return;
        setStep('search');
        setMeal(defaultMeal);
        setBrowse('mine');
        setQuery('');
        setFood(null);
        setPreview(null);
        setPreviewError(null);
        setError(null);
        setBusy(false);
        setDraft([]);
        setEditingKey(null);
        setRecipeOpen(false);
        setManualName('');
        setNotice(null);
    }, [open, defaultMeal]);

    /* The label form opens on the text that found nothing, and the day and meal
       stay where they were. */
    const openLabel = (target: 'label' | 'energy') => {
        setManualName(query.trim());
        setError(null);
        setNotice(null);
        setStep(target);
    };

    /* Recent foods, my own foods and saved meals, for the browse state. */
    useEffect(() => {
        if (!open) return;
        let alive = true;
        Promise.allSettled([ports.search.recent(6), ports.search.mine(40), ports.saved.list()])
            .then(([r, m, s]) => {
                if (!alive) return;
                setRecent(r.status === 'fulfilled' ? r.value : []);
                setMine(m.status === 'fulfilled' ? m.value : []);
                setSaved(s.status === 'fulfilled' ? s.value : []);
                setListFailed(r.status === 'rejected' || m.status === 'rejected' || s.status === 'rejected');
            });
        return () => { alive = false; };
    }, [open, ports, tick]);

    /* The search itself. The query goes to path A exactly as typed. */
    useEffect(() => {
        if (!open || step !== 'search') return;
        const q = query.trim();
        let alive = true;
        setSearchFailed(false);
        /* An empty field is the browse state: recent, my foods, saved meals. */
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

    /* The meal's running total: what the day already holds for this meal plus the
       rows staged here. Summed by path B, so an item with no protein makes the
       protein total unknown rather than quietly smaller. */
    const staged = draft.map((item) => item.amounts);
    const mealPreviews = (day?.meals.find((group) => group.meal === meal)?.entries ?? []).map((row) => row.amounts);
    const running: PortionTotals = useMemo(
        () => ports.portion.total([...mealPreviews, ...staged]),
        [ports, mealPreviews, staged],
    );

    const pick = async (row: FoodRow) => {
        setError(null);
        try {
            const full = await ports.search.get(row.foodId, row.revision);
            if (!full) { setError(nt(lang, 'searchFailed')); return; }
            setFood(full);
            /* A row from «الأخيرة» opens on the amount it was last logged at, which
               the person reviews on the quantity step before adding it again. */
            setQuantity(row.lastQuantity ?? { amount: 100, unit: basisUnit(full.basis) });
            setEditingKey(null);
            setStep('quantity');
        } catch (e) {
            setError(String((e as Error)?.message || e));
        }
    };

    /* «خلصت» and «أضف» both land here: the whole tray in one transaction, so the
       meal is written whole or not at all. */
    const commit = async (items: DraftItem[]) => {
        if (!items.length || busy) return;
        setBusy(true);
        await writeTray(items);
    };

    /* The write itself, with the caller owning `busy`: the label form is already
       inside its own busy block when it finishes a one-item meal. */
    const writeTray = async (items: DraftItem[]) => {
        if (writing.current) return;
        writing.current = true;
        setError(null);
        try {
            await ports.log.addMany(items.map((item) => ({
                food: item.food, quantity: item.quantity, date, meal,
            })));
            onDone({ logged: true, meal });
            onClose();
        } catch (e) {
            setError(String((e as Error)?.message || e));
        } finally {
            writing.current = false;
            setBusy(false);
        }
    };

    /* «أضف»: the item joins the tray and the meal is saved with it. */
    const addAndFinish = () => {
        if (!food || !preview) return;
        void commit(addDraft(draft, { food, quantity, amounts: preview }));
    };

    /* «أضف وكمّل»: the item joins the tray and the search comes back for the next
       one in the same meal. */
    const addAndContinue = () => {
        if (!food || !preview) return;
        setDraft((items) => addDraft(items, { food, quantity, amounts: preview }));
        setFood(null);
        setPreview(null);
        setQuery('');
        setBrowse('recent');
        setStep('search');
    };

    const startEdit = (item: DraftItem) => {
        setFood(item.food);
        setQuantity(item.quantity);
        setPreview(item.amounts);
        setEditingKey(item.key);
        setStep('quantity');
    };

    const saveEdit = () => {
        if (!editingKey || !preview) return;
        setDraft((items) => replaceDraft(items, editingKey, { quantity, amounts: preview }));
        setEditingKey(null);
        setFood(null);
        setPreview(null);
        setStep('search');
    };

    /* A food typed from a label becomes a staged row like any other, so a label
       entry can be one of the five in a meal instead of a meal on its own.
       `ports.manual.saveOnly` stores the food and writes no entry, which is what
       the tray needs: nothing is logged until «خلصت» or «أضف». */
    const stageManual = async (submit: { input: ManualFoodInput; quantity: Quantity }, finish: boolean) => {
        setBusy(true);
        setError(null);
        setRetryable(false);
        try {
            const stored = await ports.manual.saveOnly(submit.input);
            const amounts = await ports.portion.calculate(stored.food, submit.quantity);
            const row = { food: stored.food, quantity: submit.quantity, amounts };
            setTick((n) => n + 1);
            setQuery('');
            setBrowse('mine');
            setStep('search');
            if (finish) {
                await writeTray(addDraft(draft, row));
            } else {
                setDraft((items) => addDraft(items, row));
                setNotice(nt(lang, 'stagedSaved'));
            }
        } catch (e) {
            setError(String((e as Error)?.message || e));
            setRetryable(true);
        } finally {
            setBusy(false);
        }
    };

    /* «احفظ الصنف بس»: the food is stored and nothing joins the meal. */
    const saveFoodOnly = async (submit: { input: ManualFoodInput; quantity: Quantity }) => {
        setBusy(true);
        setError(null);
        setRetryable(false);
        try {
            await ports.manual.saveOnly(submit.input);
            setTick((n) => n + 1);
            setBrowse('mine');
            setStep('search');
            setNotice(nt(lang, 'foodSaved'));
        } catch (e) {
            setError(String((e as Error)?.message || e));
            setRetryable(true);
        } finally {
            setBusy(false);
        }
    };

    const title = step === 'label' ? nt(lang, 'labelTitle')
        : step === 'energy' ? nt(lang, 'energyOnlyTitle')
            : editingKey ? nt(lang, 'editQuantity')
                : nt(lang, 'addTitle');


    return <>
    <Sheet open={open && !recipeOpen} onClose={onClose} closeLabel={nt(lang, 'close')} title={title}
        footer={step === 'quantity' ? null : <TrayFoot lang={lang} totals={running} count={draft.length}
            busy={busy} onDone={() => { void commit(draft); }} />}>

        <DayMealStrip lang={lang} date={date} todayKey={todayKey} meal={meal} onChange={setMeal} />

        {step === 'search' ? <>
            <div className="ld-nt-search">
                <input className="ld-input" type="search" value={query} onChange={(e) => setQuery(e.target.value)}
                    placeholder={nt(lang, 'searchPlaceholder')} aria-label={nt(lang, 'searchLabel')} autoComplete="off" />
            </div>
            <div className="ld-chips ld-nt-nearsearch" role="group" aria-label={nt(lang, 'addTitle')}>
                {(['mine', 'recent', 'meals'] as Browse[]).map((id) => <button key={id} type="button"
                    aria-pressed={!query.trim() && browse === id}
                    className={`ld-chip${!query.trim() && browse === id ? ' is-on' : ''}`}
                    onClick={() => { setQuery(''); setBrowse(id); }}>
                    {id === 'mine' ? nt(lang, 'myFoods') : id === 'recent' ? nt(lang, 'recent') : nt(lang, 'savedMeals')}
                </button>)}
            </div>

            {searchFailed ? <Failure title={nt(lang, 'searchFailed')} hint={nt(lang, 'loadFailedHint')}
                retryLabel={nt(lang, 'retry')} onRetry={() => setTick((n) => n + 1)} /> : null}

            {!query.trim() && !searchFailed && browse === 'mine' && mine.length ? <section className="ld-nt-block">
                <div className="ld-nt-block-h">{nt(lang, 'myFoods')}</div>
                <div className="ld-nt-results">{mine.map((r) => (
                    <FoodResult key={`mine-${r.foodId}-${r.revision}`} lang={lang} row={r} onPick={() => { void pick(r); }} />
                ))}</div>
            </section> : null}

            {!query.trim() && !searchFailed && browse === 'meals' ? <section className="ld-nt-block">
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
            </section> : null}

            {!query.trim() && !searchFailed && (browse === 'recent' || (browse === 'mine' && !mine.length)) ? <section className="ld-nt-block">
                <div className="ld-nt-block-h">{nt(lang, 'recent')}</div>
                {recent.length
                    ? <div className="ld-nt-results">{recent.map((r) => (
                        <FoodResult key={`${r.foodId}-${r.revision}`} lang={lang} row={r} onPick={() => { void pick(r); }} />
                    ))}</div>
                    : <p className="ld-note-fine">{listFailed ? nt(lang, 'loadFailed') : nt(lang, 'searchHint')}</p>}
            </section> : null}

            {query.trim() && !searchFailed ? <section className="ld-nt-block">
                <div className="ld-nt-block-hrow">
                    <div className="ld-nt-block-h">{nt(lang, 'searchResults')}</div>
                    {searching ? <span className="ld-note-fine" role="status">{nt(lang, 'loading')}</span> : null}
                </div>
                {rows.length
                    ? <>
                        <div className="ld-nt-results">{rows.map((r) => (
                            <FoodResult key={`${r.foodId}-${r.revision}`} lang={lang} row={r} onPick={() => { void pick(r); }} />
                        ))}</div>
                        {/* §2.1: results that are close but not the food the person
                            has are not a dead end. */}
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

            {draft.length ? <section className="ld-nt-block ld-nt-tray">
                <div className="ld-nt-block-hrow">
                    <div className="ld-nt-block-h">
                        {nt(lang, 'mealInProgress')} · <bdi className="ld-nt-num">{latin(draft.length)}</bdi> {countWord(lang, draft.length, 'item')}
                    </div>
                    <button type="button" className="ld-btn ld-btn-quiet ld-btn-sm" disabled={busy}
                        onClick={() => setRecipeOpen(true)}>{nt(lang, 'saveAsRecipe')}</button>
                </div>
                <ul className="ld-nt-nlist">
                    {draft.map((item) => <li key={item.key} className="ld-nt-nrow">
                        <span className="ld-nt-nrow-l">
                            {draftName(lang, item.food)}
                            <span className="ld-nt-nrow-sub">{quantityLabel(lang, item.quantity, item.food.portions)}</span>
                        </span>
                        <span className="ld-nt-nrow-v">
                            {item.amounts.energy.kcal !== null ? <Amount lang={lang} value={item.amounts.energy.kcal} unit="kcal" /> : null}
                        </span>
                        <span className="ld-nt-nrow-btns">
                            <button type="button" className="ld-nt-act" aria-label={`${nt(lang, 'editStaged')} ${draftName(lang, item.food)}`}
                                onClick={() => startEdit(item)}>{nt(lang, 'editStaged')}</button>
                            <button type="button" className="ld-nt-act is-danger" aria-label={`${nt(lang, 'removeStaged')} ${draftName(lang, item.food)}`}
                                onClick={() => setDraft((items) => removeDraft(items, item.key))}>{nt(lang, 'removeStaged')}</button>
                        </span>
                    </li>)}
                </ul>
                <p className="ld-note-fine">{nt(lang, 'noFixedLimit')}</p>
            </section> : null}

            {notice ? <p className="ld-msg" role="status">{notice}</p> : null}
            {error ? <p className="ld-nt-err" role="alert">{error}</p> : null}

            <div className="ld-nt-actions ld-nt-actions-wrap">
                <button type="button" className="ld-btn ld-btn-ghost" onClick={() => openLabel('label')}>{nt(lang, 'addFromLabel')}</button>
                <button type="button" className="ld-btn ld-btn-quiet" onClick={() => openLabel('energy')}>{nt(lang, 'caloriesOnly')}</button>
            </div>
        </> : null}

        {step === 'quantity' && food ? <>
            <div className="ld-nt-foodhead">
                <div className="ld-nt-foodhead-name">{foodName(lang, food.names)}</div>
                <div className="ld-nt-result-tags">
                    <span className={`ld-nt-tag is-prep-${food.preparation}`}>{prepLabel(lang, food.preparation)}</span>
                    <span className="ld-nt-tag is-quiet">{statusLabel(lang, food.valueStatus)}</span>
                </div>
            </div>
            <QuantityPicker lang={lang} basis={food.basis} portions={portions}
                allowVolume={!!food.density} quantity={quantity} onChange={setQuantity}
                preview={preview} previewError={previewError} parse={ports.parseAmount} />
            {error ? <p className="ld-nt-err" role="alert">{error}</p> : null}
            <div className="ld-nt-actions ld-nt-actions-wrap">
                <button type="button" className="ld-btn ld-btn-ghost"
                    onClick={() => { setEditingKey(null); setFood(null); setPreview(null); setStep('search'); }}>
                    {nt(lang, 'back')}
                </button>
                {editingKey ? <>
                    <button type="button" className="ld-btn ld-btn-primary" disabled={busy || !preview} onClick={saveEdit}>
                        {nt(lang, 'save')}
                    </button>
                </> : <>
                    <button type="button" className="ld-btn ld-btn-quiet" disabled={busy || !preview} onClick={addAndContinue}>
                        {nt(lang, 'addAndContinue')}
                    </button>
                    <button type="button" className="ld-btn ld-btn-primary" disabled={busy || !preview} onClick={addAndFinish}>
                        {busy ? nt(lang, 'loading') : nt(lang, 'addToMeal')}
                    </button>
                </>}
            </div>
        </> : null}

        {step === 'label' ? <>
            <p className="ld-note-fine">{nt(lang, 'labelHint')}</p>
            <ManualForm key={`label-${manualName}`} lang={lang} kind="label" busy={busy} error={error} retry={retryable}
                parse={ports.parseAmount} parseValue={ports.parseValue} ports={ports} initialName={manualName}
                onCancel={() => setStep('search')}
                onSaveAndLog={(submit) => { void stageManual(submit, true); }}
                onSaveOnly={(submit) => { void saveFoodOnly(submit); }}
                onStage={(submit) => { void stageManual(submit, false); }} />
        </> : null}

        {step === 'energy' ? <>
            <p className="ld-note-fine">{nt(lang, 'energyOnlyHint')}</p>
            <ManualForm key={`energy-${manualName}`} lang={lang} kind="energy_only" busy={busy} error={error} retry={retryable}
                parse={ports.parseAmount} parseValue={ports.parseValue} ports={ports} initialName={manualName}
                onCancel={() => setStep('search')}
                onSaveAndLog={(submit) => { void stageManual(submit, true); }}
                onSaveOnly={(submit) => { void saveFoodOnly(submit); }}
                onStage={(submit) => { void stageManual(submit, false); }} />
        </> : null}

    </Sheet>
    {/* The recipe replaces the add sheet on screen instead of opening over it: two
        stacked sheets read as one, and the tray behind is still there when the
        recipe closes. */}
    <RecipeSheet open={recipeOpen} onClose={() => setRecipeOpen(false)} lang={lang} ports={ports}
            items={draft} onSaved={(preview) => {
                /* The dish replaces its ingredients in the tray: one serving of the
                   recipe carries exactly the numbers the six ingredients came to,
                   and the ingredient list is kept inside the recipe. */
                setRecipeOpen(false);
                setDraft([{
                    key: `${preview.food.foodId}#1`,
                    food: preview.food,
                    quantity: { amount: 1, unit: 'portion', portionId: preview.food.portions[0].id },
                    amounts: preview.perServing,
                }]);
                setTick((n) => n + 1);
            }} />
    </>;
}

/* ------------------------------- the footer ------------------------------ */

/** The running meal total and «خلصت», pinned under the scrolling list so the
 *  button never scrolls away from a thumb. */
function TrayFoot({ lang, totals, count, busy, onDone }: {
    lang: Lang; totals: PortionTotals; count: number; busy: boolean; onDone: () => void;
}) {
    return <div className="ld-nt-trayfoot">
        <div className="ld-nt-trayfoot-nums">
            <span className="ld-nt-trayfoot-k">{nt(lang, 'mealSoFar')}</span>
            <span className="ld-nt-trayfoot-kcal"><Amount lang={lang} value={totals.kcal} unit="kcal" /></span>
        </div>
        <MacroCells lang={lang} amounts={{ protein_g: totals.protein, carb_g: totals.carb, fat_g: totals.fat }} />
        {totals.unknownEnergy > 0 ? <p className="ld-note-fine">{nt(lang, 'totalIncomplete')}</p> : null}
        <button type="button" className="ld-btn ld-btn-primary ld-btn-full" disabled={busy || count === 0} onClick={onDone}>
            {busy ? nt(lang, 'loading') : nt(lang, 'finishAdding')}
        </button>
    </div>;
}
