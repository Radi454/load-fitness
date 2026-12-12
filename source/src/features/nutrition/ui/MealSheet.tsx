/* One meal, opened: its ingredients, what each one carries, and the meal's own
 * totals.
 *
 * This is the detail the plan asks for when a meal is opened (§2.5): the
 * ingredients first, then the vitamins and minerals the meal actually knows.
 * Nothing here is summed by the screen: the meal's own totals come from path B
 * (`ports.portion.total`), and an ingredient's row lists the values frozen in its
 * snapshot, so a food whose revision left the catalog still shows what it was
 * logged with.
 *
 * A nutrient nobody recorded is not shown as zero. The row says the value is
 * missing instead, which is what the day's details sheet does too. */
import React, { useMemo, useState } from 'react';
import type { Lang } from '../../../lib/types';
import { MICRO_IDS, NUTRIENTS } from '../contracts';
import type { NutrientId } from '../contracts';
import { Amount, Sheet, Tag } from './parts';
import { MacroCells, macroLabel } from './QuantityPicker';
import { dateLong, latin, mealLabel, quantityLabel } from './format';
import { nt } from './i18n';
import type { LoggedEntry, MealView, NutritionPorts } from './ports';

function microRows(amounts: LoggedEntry['amounts'], group: 'vitamin' | 'mineral'): NutrientId[] {
    return MICRO_IDS.filter((id) => NUTRIENTS[id].group === group && amounts.nutrients[id] !== null && amounts.nutrients[id] !== undefined);
}

export function MealSheet({ open, onClose, lang, ports, meal, date }: {
    open: boolean; onClose: () => void; lang: Lang; ports: NutritionPorts;
    meal: MealView | null;
    /** The day the meal belongs to, so the sheet can say which one it is. */
    date: string;
}) {
    const [openEntry, setOpenEntry] = useState<string | null>(null);

    /* The meal's running total, computed by path B from the portions it already
       scaled. Absent entries (an empty meal) give an empty total, not zeroes. */
    const total = useMemo(() => {
        if (!meal) return null;
        return ports.portion.total(meal.entries.map((row) => row.amounts));
    }, [meal, ports]);

    if (!meal) return null;

    return <Sheet open={open} onClose={onClose} closeLabel={nt(lang, 'close')}
        title={mealLabel(lang, meal.meal)} subtitle={`${dateLong(lang, date)} · ${nt(lang, 'mealDetailTitle')}`}>
        <section className="ld-nt-block">
            <div className="ld-nt-block-hrow">
                <div className="ld-nt-block-h">{nt(lang, 'mealNutrients')}</div>
                {total && total.kcal !== null ? <Amount lang={lang} value={total.kcal} unit="kcal" /> : null}
            </div>
            <MacroCells lang={lang} amounts={{
                protein_g: total ? total.protein : null,
                carb_g: total ? total.carb : null,
                fat_g: total ? total.fat : null,
            }} />
            {total && total.unknownEnergy > 0 ? <p className="ld-note-fine">{nt(lang, 'totalIncomplete')}</p> : null}
        </section>

        <section className="ld-nt-block">
            <div className="ld-nt-block-h">{nt(lang, 'ingredients')}</div>
            {meal.entries.length ? <ul className="ld-nt-nlist">
                {meal.entries.map((row) => {
                    const name = lang === 'ar'
                        ? row.entry.snapshot.name.ar || row.entry.snapshot.name.en
                        : row.entry.snapshot.name.en;
                    const vitamins = microRows(row.amounts, 'vitamin');
                    const minerals = microRows(row.amounts, 'mineral');
                    const shown = openEntry === row.entry.id;
                    return <li key={row.entry.id} className="ld-nt-ing">
                        <button type="button" className="ld-nt-ing-head" aria-expanded={shown}
                            aria-label={`${shown ? nt(lang, 'hideEntry') : nt(lang, 'openEntry')} · ${name}`}
                            onClick={() => setOpenEntry(shown ? null : row.entry.id)}>
                            <span className="ld-nt-ing-name">{name}</span>
                            <span className="ld-nt-ing-qty">{quantityLabel(lang, row.entry.quantity)}</span>
                            {row.amounts.energy.kcal !== null ? <Amount lang={lang} value={row.amounts.energy.kcal} unit="kcal" /> : null}
                        </button>
                        <div className="ld-nt-ing-macros">
                            {(['protein_g', 'carb_g', 'fat_g'] as const).map((id, index) => <span key={id} className="ld-nt-entry-macro">
                                {index > 0 ? <span className="ld-nt-sep" aria-hidden="true">·</span> : null}
                                <span className="ld-nt-entry-macro-l">{macroLabel(lang, id)}</span>
                                <Amount lang={lang} value={row.amounts.nutrients[id] ?? null} unit="g" decimals={1} />
                            </span>)}
                        </div>
                        {shown ? <div className="ld-nt-ing-more">
                            <div className="ld-nt-subhead">{nt(lang, 'vitamins')}</div>
                            {vitamins.length ? <ul className="ld-nt-nlist">
                                {vitamins.map((id) => <li key={id} className="ld-nt-nrow">
                                    <span className="ld-nt-nrow-l">{NUTRIENTS[id].label[lang]}</span>
                                    <span className="ld-nt-nrow-v"><Amount lang={lang} value={row.amounts.nutrients[id] ?? null}
                                        unit={NUTRIENTS[id].unit} decimals={NUTRIENTS[id].unit === 'g' ? 1 : 0} /></span>
                                </li>)}
                            </ul> : <p className="ld-note-fine">{nt(lang, 'noValueRecorded')}</p>}
                            <div className="ld-nt-subhead">{nt(lang, 'minerals')}</div>
                            {minerals.length ? <ul className="ld-nt-nlist">
                                {minerals.map((id) => <li key={id} className="ld-nt-nrow">
                                    <span className="ld-nt-nrow-l">{NUTRIENTS[id].label[lang]}</span>
                                    <span className="ld-nt-nrow-v"><Amount lang={lang} value={row.amounts.nutrients[id] ?? null}
                                        unit={NUTRIENTS[id].unit} decimals={NUTRIENTS[id].unit === 'g' ? 1 : 0} /></span>
                                </li>)}
                            </ul> : <p className="ld-note-fine">{nt(lang, 'noValueRecorded')}</p>}
                            <p className="ld-note-fine">{nt(lang, 'microsNote')}</p>
                        </div> : null}
                    </li>;
                })}
            </ul> : <p className="ld-note-fine">{nt(lang, 'emptyMeal')}</p>}
        </section>

        {meal.entries.length ? <p className="ld-note-fine">
            <Tag tone="quiet"><bdi className="ld-nt-num">{latin(meal.entries.length)}</bdi> {nt(lang, 'itemsCount')}</Tag>
        </p> : null}
    </Sheet>;
}
