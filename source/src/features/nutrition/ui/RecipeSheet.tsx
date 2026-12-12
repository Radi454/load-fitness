/* A home recipe (plan §3, the recipe requirement at the end of it).
 *
 * The ingredients are the rows already staged in the add sheet, each with the
 * amount that went in. This sheet adds the two facts only the cook knows: what
 * the finished dish weighed, and how many servings it was cut into. LOAD then
 * works out one serving and stores the dish as a food, so «حصة» is a portion like
 * any other and the recipe can be logged in one tap next time.
 *
 * The arithmetic is path B's (`recipe.preview`), never this file's. Nothing is
 * written until «احفظ الوصفة». */
import React, { useEffect, useMemo, useState } from 'react';
import type { Lang } from '../../../lib/types';
import { Amount, Field, Sheet } from './parts';
import { MacroCells } from './QuantityPicker';
import { latin } from './format';
import { nt } from './i18n';
import type { NutritionPorts, RecipePreview } from './ports';
import { draftGrams, draftIngredients, draftName, type DraftItem } from './draft';

export function RecipeSheet({ open, onClose, lang, ports, items, onSaved }: {
    open: boolean;
    onClose: () => void;
    lang: Lang;
    ports: NutritionPorts;
    items: DraftItem[];
    /** The stored recipe, ready to be staged as one serving. */
    onSaved: (preview: RecipePreview) => void;
}) {
    const ingredients = useMemo(() => draftIngredients(items), [items]);
    const gramsSum = useMemo(() => draftGrams(items), [items]);
    const [name, setName] = useState('');
    const [weight, setWeight] = useState('');
    const [servings, setServings] = useState('1');
    const [touchedWeight, setTouchedWeight] = useState(false);
    const [preview, setPreview] = useState<RecipePreview | null>(null);
    const [previewError, setPreviewError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [touched, setTouched] = useState(false);

    useEffect(() => {
        if (!open) return;
        setName('');
        setServings('1');
        setTouchedWeight(false);
        setTouched(false);
        setError(null);
        setPreview(null);
        setPreviewError(null);
        setBusy(false);
        setWeight(Number.isFinite(gramsSum) && gramsSum > 0 ? String(Math.round(gramsSum)) : '');
    }, [open, gramsSum]);

    const weightG = ports.parseAmount(weight);
    const servingsN = ports.parseAmount(servings);
    const servingsOk = servingsN !== null && Number.isInteger(servingsN) && servingsN >= 1 && servingsN <= 1000;
    const weightOk = weightG !== null && weightG > 0;

    /* The preview follows the form, computed by path B, and writes nothing. */
    useEffect(() => {
        if (!open || !ingredients || !weightOk || !servingsOk) { setPreview(null); return; }
        let alive = true;
        const timer = setTimeout(() => {
            ports.recipe.preview({
                name: name.trim() || nt(lang, 'recipeTitle'),
                items: ingredients,
                cookedWeightG: weightG,
                servings: servingsN,
            })
                .then((p) => { if (alive) { setPreview(p); setPreviewError(null); } })
                .catch((e: unknown) => { if (alive) { setPreview(null); setPreviewError(String((e as Error)?.message || e)); } });
        }, 200);
        return () => { alive = false; clearTimeout(timer); };
    }, [open, ingredients, weightOk, weightG, servingsOk, servingsN, name, lang, ports]);

    const save = async () => {
        setTouched(true);
        if (!ingredients || !name.trim() || !weightOk || !servingsOk) return;
        setBusy(true);
        setError(null);
        try {
            const stored = await ports.recipe.create({
                name: name.trim(),
                items: ingredients,
                cookedWeightG: weightG,
                servings: servingsN,
            });
            onSaved(stored);
        } catch (e) {
            setError(String((e as Error)?.message || e));
        } finally {
            setBusy(false);
        }
    };

    return <Sheet open={open} onClose={onClose} closeLabel={nt(lang, 'close')} title={nt(lang, 'recipeTitle')}
        subtitle={nt(lang, 'recipeIngredients')}>
        <p className="ld-note-fine">{nt(lang, 'recipeHint')}</p>

        {!ingredients ? <p className="ld-nt-err" role="alert">{nt(lang, 'recipeNeedsGrams')}</p> : null}
        {ingredients && ingredients.length === 0 ? <p className="ld-nt-err" role="alert">{nt(lang, 'recipeNeedsItems')}</p> : null}

        {ingredients && ingredients.length ? <ul className="ld-nt-nlist">
            {items.map((item) => <li key={item.key} className="ld-nt-nrow">
                <span className="ld-nt-nrow-l">
                    {draftName(lang, item.food)}
                    <span className="ld-nt-nrow-sub">
                        <bdi className="ld-nt-num">{latin(item.amounts.resolved.amount, 1)}</bdi> {nt(lang, 'g')}
                    </span>
                </span>
                <span className="ld-nt-nrow-v">
                    {item.amounts.energy.kcal !== null ? <Amount lang={lang} value={item.amounts.energy.kcal} unit="kcal" /> : null}
                </span>
            </li>)}
        </ul> : null}

        <Field label={nt(lang, 'recipeName')}>
            <input className="ld-input" type="text" value={name} onChange={(e) => setName(e.target.value)}
                placeholder={nt(lang, 'recipeName')} aria-invalid={touched && !name.trim()} />
        </Field>
        {touched && !name.trim() ? <p className="ld-nt-err" role="alert">{nt(lang, 'recipeNameRequired')}</p> : null}

        <div className="ld-nt-two">
            <Field label={nt(lang, 'cookedWeight')} hint={touchedWeight ? nt(lang, 'cookedWeightGiven') : nt(lang, 'cookedWeightFromIngredients')}>
                <input className="ld-input" type="text" inputMode="decimal" value={weight}
                    onChange={(e) => { setWeight(e.target.value); setTouchedWeight(true); }}
                    aria-invalid={touched && !weightOk} />
            </Field>
            <Field label={nt(lang, 'servingsCount')}>
                <input className="ld-input" type="text" inputMode="numeric" value={servings}
                    onChange={(e) => setServings(e.target.value)} aria-invalid={touched && !servingsOk} />
            </Field>
        </div>
        {touched && !weightOk ? <p className="ld-nt-err" role="alert">{nt(lang, 'recipeWeightInvalid')}</p> : null}
        {touched && !servingsOk ? <p className="ld-nt-err" role="alert">{nt(lang, 'recipeServingsInvalid')}</p> : null}

        {previewError ? <p className="ld-nt-err" role="alert">{previewError}</p> : null}

        {preview ? <div className="ld-nt-preview">
            <div className="ld-nt-preview-head">
                <span className="ld-nt-preview-k">{nt(lang, 'perServing')}</span>
                <span className="ld-nt-preview-kcal">
                    {preview.perServing.energy.kcal === null
                        ? <span className="ld-note-fine">{nt(lang, 'energyMissing')}</span>
                        : <Amount lang={lang} value={preview.perServing.energy.kcal} unit="kcal" />}
                </span>
            </div>
            <MacroCells lang={lang} amounts={preview.perServing.nutrients} share={preview.perServing.macroEnergyShare} />
            <p className="ld-note-fine">{nt(lang, 'servingIs').replace('{g}', latin(preview.gramsPerServing, 0))}</p>
            <div className="ld-nt-trayfoot-nums">
                <span className="ld-nt-trayfoot-k">{nt(lang, 'recipeWholeDish')}</span>
                <span className="ld-nt-trayfoot-kcal"><Amount lang={lang} value={preview.total.kcal} unit="kcal" /></span>
            </div>
            {preview.cookedWeightFromIngredients ? <p className="ld-note-fine">{nt(lang, 'cookedWeightFromIngredients')}</p> : null}
        </div> : null}

        {error ? <p className="ld-nt-err" role="alert">{error}</p> : null}

        <div className="ld-nt-actions">
            <button type="button" className="ld-btn ld-btn-ghost" onClick={onClose}>{nt(lang, 'cancel')}</button>
            <button type="button" className="ld-btn ld-btn-primary"
                disabled={busy || !preview || !name.trim() || !weightOk || !servingsOk} onClick={save}>
                {busy ? nt(lang, 'loading') : nt(lang, 'save')}
            </button>
        </div>
    </Sheet>;
}
