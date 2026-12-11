/* Choosing how much was eaten: grams, millilitres when the food documents a
 * density, or a documented portion. The preview beside it is path B's number,
 * never one this file works out.
 *
 * Rules from the plan and the contracts that this file keeps:
 * - The quantity keeps the unit it was entered in; nothing is converted by
 *   assumption. A per-100 ml drink stays in millilitres.
 * - A portion with no documented amount is not offered: LOAD does not invent a
 *   cup weight.
 * - A typed amount is parsed by path B (`parseAmount`), so Arabic digits, a
 *   decimal comma and thousands separators behave the same everywhere, and a
 *   zero or negative amount is refused instead of clamped. */
import React, { useEffect, useId, useRef, useState } from 'react';
import type { Lang } from '../../../lib/types';
import { NUTRIENTS, basisUnit } from '../contracts';
import type { Basis, MeasureUnit, NutrientId, Portion, Quantity } from '../contracts';
import { latin, unitLabel } from './format';
import { nt } from './i18n';
import type { PortionPreview } from './ports';
import { missingIn } from './ports';
import { Amount } from './parts';

const MACROS: NutrientId[] = ['protein_g', 'carb_g', 'fat_g'];

export function macroLabel(lang: Lang, id: NutrientId): string {
    return NUTRIENTS[id].label[lang];
}

/** The three macros as small cells, used in the preview and in the details sheet. */
export function MacroCells({ lang, amounts, share }: {
    lang: Lang;
    amounts: Partial<Record<NutrientId, number | null>>;
    share?: { protein: number; carb: number; fat: number } | null;
}) {
    return <div className="ld-nt-macros">
        {MACROS.map((id) => {
            const value = amounts[id];
            const pct = share ? (id === 'protein_g' ? share.protein : id === 'carb_g' ? share.carb : share.fat) : null;
            return <div key={id} className="ld-nt-macro">
                <span className="ld-nt-macro-l">{macroLabel(lang, id)}</span>
                <Amount lang={lang} value={value ?? null} unit="g" decimals={1} className="ld-nt-macro-v" />
                {pct !== null ? <span className="ld-nt-macro-s"><bdi className="ld-nt-num">{latin(pct, 1)}</bdi>%</span> : null}
            </div>;
        })}
    </div>;
}

/** What will be saved, before it is saved. Path B's energy label decides whether
 *  the number is the source's kcal or a 4/4/9 estimate. */
export function PreviewBlock({ lang, preview, error }: { lang: Lang; preview: PortionPreview | null; error: string | null }) {
    if (error) return <div className="ld-nt-preview" role="alert"><p className="ld-note-fine">{error}</p></div>;
    if (!preview) return <div className="ld-nt-preview"><p className="ld-note-fine">{nt(lang, 'loading')}</p></div>;
    const missing = missingIn(preview.nutrients, ['energy_kcal', ...MACROS]);
    return <div className="ld-nt-preview">
        <div className="ld-nt-preview-head">
            <span className="ld-nt-preview-k">{nt(lang, 'previewTitle')}</span>
            <span className="ld-nt-preview-kcal">
                {preview.energy.kcal === null
                    ? <span className="ld-note-fine">{nt(lang, 'energyMissing')}</span>
                    : <Amount lang={lang} value={preview.energy.kcal} unit="kcal" />}
            </span>
        </div>
        <MacroCells lang={lang} amounts={preview.nutrients} share={preview.macroEnergyShare} />
        {preview.energy.estimatedFromMacros ? <p className="ld-note-fine">{nt(lang, 'energyEstimated')}</p> : null}
        {missing.length
            ? <p className="ld-note-fine">{nt(lang, 'macroMissingNote')} {missing.map((id) => macroLabel(lang, id)).join(' · ')}</p>
            : <p className="ld-note-fine">{nt(lang, 'allKnown')}</p>}
    </div>;
}

/** Minus / amount / plus, with the amount typed into the same control. */
/** The step grows with the amount, so a household portion (a bowl, a loaf, a
 * cup of rice) is two or three taps instead of fifteen, and a small amount
 * stays fine. The number can always be typed exactly. Portions move by one. */
export function stepFor(value: number, base: number): number {
    if (base <= 1) return base;
    if (value < 100) return base;
    if (value < 500) return base * 5;
    if (value < 1000) return base * 10;
    return base * 25;
}

export function AmountStepper({ lang, value, step: base, unit, onChange, label, parse }: {
    lang: Lang; value: number; step: number; unit: string; onChange: (n: number) => void;
    label: string; parse: (raw: string) => number | null;
}) {
    const [draft, setDraft] = useState<string | null>(null);
    const [invalid, setInvalid] = useState(false);
    const id = useId();
    const increment = stepFor(value, base);

    /* A quick tap moves one increment. Holding repeats, and the increments grow
     * as the amount crosses each step, so a long way is a short hold. */
    const live = useRef({ value, base, onChange });
    live.current = { value, base, onChange };
    const held = useRef<number | null>(null);
    const acc = useRef<number | null>(null);
    const timers = useRef<{ wait?: number; repeat?: number }>({});

    const move = (dir: 1 | -1) => {
        const { base: b } = live.current;
        const from = acc.current ?? live.current.value;
        const inc = stepFor(from, b);
        const next = dir > 0 ? from + inc : Math.max(inc, from - inc);
        acc.current = next;
        live.current.onChange(Math.round(next * 100) / 100);
    };
    const stopHold = () => {
        window.clearTimeout(timers.current.wait);
        window.clearInterval(timers.current.repeat);
        timers.current = {};
    };
    const startHold = (dir: 1 | -1) => {
        acc.current = null;
        held.current = null;
        stopHold();
        timers.current.wait = window.setTimeout(() => {
            held.current = dir;
            acc.current = live.current.value;
            move(dir);
            timers.current.repeat = window.setInterval(() => move(dir), 110);
        }, 450);
    };
    useEffect(() => stopHold, []);

    const tap = (dir: 1 | -1) => {
        if (held.current !== null) { held.current = null; acc.current = null; return; }
        acc.current = null;
        move(dir);
    };
    const holdProps = (dir: 1 | -1) => ({
        onPointerDown: () => startHold(dir),
        onPointerUp: stopHold,
        onPointerCancel: stopHold,
        onPointerLeave: stopHold,
    });

    const commit = (raw: string) => {
        const n = parse(raw);
        if (n !== null) { onChange(n); setInvalid(false); } else { setInvalid(true); }
        setDraft(null);
    };
    return <div className="ld-nt-amount-wrap">
        <div className={`ld-nt-amount${invalid ? ' is-invalid' : ''}`}>
            <button type="button" className="ld-nt-amount-b" aria-label={`${label} −${increment}`}
                {...holdProps(-1)} onClick={() => tap(-1)}>−</button>
            {draft === null
                ? <button type="button" className="ld-nt-amount-v" aria-label={`${label}: ${latin(value, 2)} ${unit}. Tap to type`} onClick={() => setDraft(String(value))}>
                    <bdi className="ld-nt-num">{latin(value, 2)}</bdi><span className="ld-nt-amount-u">{unit}</span>
                </button>
                : <input id={id} className="ld-nt-amount-i" type="text" inputMode="decimal" autoFocus value={draft}
                    aria-label={label} aria-invalid={invalid}
                    onChange={(e) => setDraft(e.target.value)}
                    onBlur={() => commit(draft)}
                    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commit(draft); } }} />}
            <button type="button" className="ld-nt-amount-b" aria-label={`${label} +${increment}`}
                {...holdProps(1)} onClick={() => tap(1)}>+</button>
        </div>
        {invalid ? <p className="ld-nt-err" role="alert">{nt(lang, 'amountInvalid')}</p> : null}
    </div>;
}

export type QuantityPickerProps = {
    lang: Lang;
    basis: Basis;
    /** Documented portions only: the caller filters out the ones with no amount. */
    portions: Portion[];
    /** True when the food documents a density, which is the only way g and ml may cross. */
    allowVolume: boolean;
    quantity: Quantity;
    onChange: (q: Quantity) => void;
    preview: PortionPreview | null;
    previewError: string | null;
    parse: (raw: string) => number | null;
    /** Extra control shown under the amount, e.g. the meal the entry goes to. */
    children?: React.ReactNode;
};

export function QuantityPicker(props: QuantityPickerProps) {
    const { lang, basis, portions, allowVolume, quantity, onChange, preview, previewError, parse, children } = props;
    const base = basisUnit(basis);
    const units: MeasureUnit[] = base === 'ml' ? (allowVolume ? ['ml', 'g'] : ['ml']) : (allowVolume ? ['g', 'ml'] : ['g']);
    const unitChoices = portions.length ? [...units, 'portion' as const] : units;
    const activeUnit = quantity.unit;
    const amountRef = useRef(quantity.amount);

    /* A unit change keeps the number the person already chose, except that a
       portion count starts at one. */
    const pickUnit = (next: MeasureUnit | 'portion') => {
        if (next === activeUnit) return;
        if (next === 'portion') onChange({ amount: 1, unit: 'portion', portionId: portions[0].id });
        else onChange({ amount: amountRef.current, unit: next });
    };
    useEffect(() => { amountRef.current = quantity.amount; }, [quantity.amount]);

    const unitWord = activeUnit === 'portion' ? nt(lang, 'unitPortion') : unitLabel(lang, activeUnit);

    return <div className="ld-nt-picker">
        <div className="ld-nt-units" role="group" aria-label={nt(lang, 'chooseQuantity')}>
            {unitChoices.map((u) => (
                <button key={u} type="button" aria-pressed={activeUnit === u}
                    className={`ld-chip${activeUnit === u ? ' is-on' : ''}`}
                    onClick={() => pickUnit(u)}>
                    {u === 'g' ? nt(lang, 'unitGrams') : u === 'ml' ? nt(lang, 'unitVolume') : nt(lang, 'unitPortion')}
                </button>
            ))}
        </div>

        {activeUnit === 'portion' ? <div className="ld-nt-portions">
            {portions.map((p) => {
                const label = lang === 'ar' ? p.label.ar || p.label.en : p.label.en;
                const on = quantity.unit === 'portion' && quantity.portionId === p.id;
                return <button key={p.id} type="button" aria-pressed={on}
                    className={`ld-nt-portion${on ? ' is-on' : ''}`}
                    onClick={() => onChange({ amount: on && quantity.unit === 'portion' ? quantity.amount : 1, unit: 'portion', portionId: p.id })}>
                    <span className="ld-nt-portion-l">{label}</span>
                    <span className="ld-nt-portion-a">
                        <bdi className="ld-nt-num">{latin(p.amount as number, 2)}</bdi> {unitLabel(lang, p.unit)}
                    </span>
                </button>;
            })}
        </div> : null}

        <AmountStepper lang={lang} value={quantity.amount} unit={unitWord} parse={parse}
            step={activeUnit === 'portion' ? 1 : 10}
            label={nt(lang, 'chooseQuantity')}
            onChange={(n) => {
                if (quantity.unit === 'portion') onChange({ amount: n, unit: 'portion', portionId: quantity.portionId });
                else onChange({ amount: n, unit: quantity.unit });
            }} />

        {children}

        <PreviewBlock lang={lang} preview={preview} error={previewError} />
    </div>;
}
