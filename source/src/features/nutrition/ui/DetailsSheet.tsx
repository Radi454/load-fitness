/* The day's details (plan §2.5): protein, carb and fat in grams and their share
 * of macro energy, then fibre, sugars, saturated fat and sodium, then a vitamins
 * and minerals total that says «القيمة ناقصة في 2 من 5 أطعمة» when it applies.
 *
 * Every number here was summed by path B (DaySummary). Two rules come from that
 * layer and are honoured here:
 * - A nutrient nobody recorded has `knownEntries: 0`. Those rows are not shown:
 *   a dash is not a value, and a wall of dashes hides the values that exist.
 * - `nutrients.energy_kcal` is the sources' kcal only. The day's energy also
 *   includes 4/4/9 estimates, and `energyBreakdown` says how many entries each
 *   part came from, so an estimate is never shown as a label value. */
import React from 'react';
import type { Lang } from '../../../lib/types';
import { MICRO_IDS, NUTRIENTS } from '../contracts';
import type { NutrientId, NutrientTotal } from '../contracts';
import type { DayTotalsView } from './ports';
import { Amount, Sheet } from './parts';
import { MacroCells } from './QuantityPicker';
import { latin } from './format';
import { countWord, missingInFoodsText, nt } from './i18n';

function Row({ lang, id, total, entries }: { lang: Lang; id: NutrientId; total: NutrientTotal | undefined; entries: number }) {
    const def = NUTRIENTS[id];
    const known = total ? total.knownEntries : 0;
    const missing = total ? total.missingEntries : 0;
    const value = known > 0 && total ? total.total : null;
    return <li className="ld-nt-nrow">
        <span className="ld-nt-nrow-l">{def.label[lang]}</span>
        <span className="ld-nt-nrow-v">
            <Amount lang={lang} value={value} unit={def.unit} decimals={def.unit === 'g' ? 1 : def.unit === 'µg' ? 1 : 0} />
        </span>
        {missing > 0 && known > 0 ? <span className="ld-nt-nrow-gap">{missingInFoodsText(lang, missing, entries)}</span> : null}
        {known === 0 ? <span className="ld-nt-nrow-gap">{nt(lang, 'noValueRecorded')}</span> : null}
    </li>;
}

export function DetailsSheet({ open, onClose, lang, totals }: {
    open: boolean; onClose: () => void; lang: Lang; totals: DayTotalsView | null;
}) {
    if (!open) return null;
    const known = (id: NutrientId): number | null => {
        const cell = totals?.nutrients[id];
        return cell && cell.knownEntries > 0 ? cell.total : null;
    };
    const macroAmounts = {
        protein_g: known('protein_g'),
        carb_g: known('carb_g'),
        fat_g: known('fat_g'),
    };
    const share = totals?.macroEnergyShare ?? null;
    const entries = totals?.entries ?? 0;
    const breakdown = totals?.energyBreakdown ?? { fromSource: 0, fromMacros: 0, unknown: 0 };
    const showBreakdown = breakdown.fromMacros > 0 || breakdown.unknown > 0;
    const vitamins = MICRO_IDS.filter((id) => NUTRIENTS[id].group === 'vitamin' && (totals?.nutrients[id]?.knownEntries ?? 0) > 0);
    const minerals = MICRO_IDS.filter((id) => NUTRIENTS[id].group === 'mineral' && (totals?.nutrients[id]?.knownEntries ?? 0) > 0);

    return <Sheet open={open} onClose={onClose} closeLabel={nt(lang, 'close')} title={nt(lang, 'detailsTitle')}>
        {!totals ? <p className="ld-note-fine">{nt(lang, 'loading')}</p> : <>
            <section className="ld-nt-block">
                <div className="ld-nt-block-h">{nt(lang, 'macros')}</div>
                <MacroCells lang={lang} amounts={macroAmounts} share={share} />
                {share
                    ? <p className="ld-note-fine">{nt(lang, 'macroShareNote')}</p>
                    : <p className="ld-note-fine">{nt(lang, 'shareHidden')}</p>}
            </section>

            {showBreakdown ? <section className="ld-nt-block">
                <div className="ld-nt-block-h">{nt(lang, 'caloriesToday')}</div>
                <ul className="ld-nt-nlist">
                    <li className="ld-nt-nrow">
                        <span className="ld-nt-nrow-l">{nt(lang, 'energyFromSource')}</span>
                        <span className="ld-nt-nrow-v"><bdi className="ld-nt-num">{latin(breakdown.fromSource)}</bdi> {countWord(lang, breakdown.fromSource, 'item')}</span>
                    </li>
                    {breakdown.fromMacros > 0 ? <li className="ld-nt-nrow">
                        <span className="ld-nt-nrow-l">{nt(lang, 'energyFromMacros')}</span>
                        <span className="ld-nt-nrow-v"><bdi className="ld-nt-num">{latin(breakdown.fromMacros)}</bdi> {countWord(lang, breakdown.fromMacros, 'item')}</span>
                    </li> : null}
                    {breakdown.unknown > 0 ? <li className="ld-nt-nrow">
                        <span className="ld-nt-nrow-l">{nt(lang, 'energyUnknown')}</span>
                        <span className="ld-nt-nrow-v"><bdi className="ld-nt-num">{latin(breakdown.unknown)}</bdi> {countWord(lang, breakdown.unknown, 'item')}</span>
                    </li> : null}
                </ul>
                {breakdown.fromMacros > 0 ? <p className="ld-note-fine">{nt(lang, 'energyPartlyEstimated')}</p> : null}
                {breakdown.unknown > 0 ? <p className="ld-note-fine">{nt(lang, 'energyPartlyUnknown')}</p> : null}
            </section> : null}

            <section className="ld-nt-block">
                <div className="ld-nt-block-h">{nt(lang, 'other')}</div>
                <ul className="ld-nt-nlist">
                    {(['fiber_g', 'sugar_g', 'satfat_g', 'sodium'] as NutrientId[]).map((id) => (
                        <Row key={id} lang={lang} id={id} total={totals.nutrients[id]} entries={entries} />
                    ))}
                </ul>
            </section>

            <section className="ld-nt-block">
                <div className="ld-nt-block-h">{nt(lang, 'vitaminsAndMinerals')}</div>
                {vitamins.length || minerals.length ? <>
                    {vitamins.length ? <>
                        <div className="ld-nt-subhead">{nt(lang, 'vitamins')}</div>
                        <ul className="ld-nt-nlist">
                            {vitamins.map((id) => <Row key={id} lang={lang} id={id} total={totals.nutrients[id]} entries={entries} />)}
                        </ul>
                    </> : null}
                    {minerals.length ? <>
                        <div className="ld-nt-subhead">{nt(lang, 'minerals')}</div>
                        <ul className="ld-nt-nlist">
                            {minerals.map((id) => <Row key={id} lang={lang} id={id} total={totals.nutrients[id]} entries={entries} />)}
                        </ul>
                    </> : null}
                </> : <p className="ld-note-fine">{nt(lang, 'noMicros')}</p>}
                <p className="ld-note-fine">{nt(lang, 'microsNote')}</p>
            </section>
        </>}
    </Sheet>;
}
