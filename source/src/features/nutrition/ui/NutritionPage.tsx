/* The daily log (plan §2.2): previous/next day and a date picker, the four
 * meals, edit a quantity, move an entry to another meal or date, delete with
 * undo, repeat an item or a whole meal from a past day, and record into the
 * nearest meal with that choice visible and changeable.
 *
 * This screen renders what path B computed. It never searches, sums or scales
 * anything itself: `ports.log.day` returns the entries, their amounts and the
 * day totals in one object. */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { Lang } from '../../../lib/types';
import type { MealSlot } from '../contracts';
import { Btn, Card } from '../../../ui';
import { Amount, Failure, TargetBar, Toast } from './parts';
import { MacroCells, macroLabel } from './QuantityPicker';
import { AddFoodSheet } from './AddFoodSheet';
import { NUTRITION_SCOPE_EVENT } from '../../../lib/nutrition-bridge';
import { DetailsSheet } from './DetailsSheet';
import { RepeatSheet } from './RepeatSheet';
import { MoveSheet, QuantitySheet } from './EntrySheets';
import { SaveMealSheet, SavedMealSheet } from './SavedMeals';
import {
    addDays, dayLabel, keyOf, latin, mealLabel, nearestMeal, quantityLabel,
} from './format';
import { countWord, nt } from './i18n';
import type { DayView, LoggedEntry, NutritionPorts, SavedMealView } from './ports';
import { knownTotal } from './ports';
import { failureKind } from './errors';

type ToastState = { text: string; undo?: () => void } | null;

export type NutritionPageProps = {
    lang: Lang;
    ports: NutritionPorts;
    /** Day to open first; defaults to today. */
    initialDate?: string;
    /** Open the add sheet straight away, for the card's «أضف أكل». */
    openAddOnMount?: boolean;
    onBack?: () => void;
};

export function NutritionPage({ lang, ports, initialDate, openAddOnMount, onBack }: NutritionPageProps) {
    const todayKey = useMemo(() => keyOf(ports.now()), [ports]);
    const [date, setDate] = useState(initialDate || todayKey);
    const [view, setView] = useState<DayView | null>(null);
    const [loading, setLoading] = useState(true);
    const [failed, setFailed] = useState(false);
    const [loadFailure, setLoadFailure] = useState<'storage_unavailable' | 'failed' | null>(null);
    const [writeFailure, setWriteFailure] = useState<'storage_unavailable' | 'failed' | null>(null);
    const [tick, setTick] = useState(0);
    const [toast, setToast] = useState<ToastState>(null);
    const [targetKcal, setTargetKcal] = useState<number | null>(null);

    const [addOpen, setAddOpen] = useState(!!openAddOnMount);
    const [addMeal, setAddMeal] = useState<MealSlot>(nearestMeal(ports.now()));
    /* The slot the person opened Add food from, carried into a saved meal. */
    const [savedMealTo, setSavedMealTo] = useState<MealSlot | null>(null);
    const [detailsOpen, setDetailsOpen] = useState(false);
    const [repeatOpen, setRepeatOpen] = useState(false);
    const [qtyRow, setQtyRow] = useState<LoggedEntry | null>(null);
    const [moveRow, setMoveRow] = useState<LoggedEntry | null>(null);
    const [savedView, setSavedView] = useState<SavedMealView | null>(null);
    const [saveMealFor, setSaveMealFor] = useState<{ meal: MealSlot; entries: LoggedEntry[] } | null>(null);

    const load = useCallback(async (d: string) => {
        setLoading(true);
        setFailed(false);
        try {
            const next = await ports.log.day(d);
            setView(next);
            setLoadFailure(null);
        } catch (e) {
            setFailed(true);
            setLoadFailure(failureKind(e));
            setView(null);
        } finally {
            setLoading(false);
        }
    }, [ports]);

    useEffect(() => { void load(date); }, [date, load, tick]);

    /* The undo offer expires on its own, so a stale button never deletes or
       restores something the person has moved on from. */
    useEffect(() => {
        if (!toast) return;
        const timer = setTimeout(() => setToast(null), 8000);
        return () => clearTimeout(timer);
    }, [toast]);

    const refresh = useCallback(() => { setTick((n) => n + 1); }, []);

    /* A sync pass that brought food from another device re-reads the day, so the
       screen never shows a log the account has already changed. */
    useEffect(() => {
        const onSynced = () => setTick((n) => n + 1);
        window.addEventListener('load:food-synced', onSynced);
        /* And when the account behind the storage changes: until this re-read the
           log on screen is the previous account's. */
        window.addEventListener(NUTRITION_SCOPE_EVENT, onSynced);
        return () => {
            window.removeEventListener('load:food-synced', onSynced);
            window.removeEventListener(NUTRITION_SCOPE_EVENT, onSynced);
        };
    }, []);

    const run = async (action: () => Promise<void>, after?: () => void) => {
        setWriteFailure(null);
        try {
            await action();
            refresh();
            if (after) after();
        } catch (e) {
            setWriteFailure(failureKind(e));
        }
    };

    const removeEntry = (row: LoggedEntry) => run(
        () => ports.log.remove(row.entry.id),
        () => setToast({ text: nt(lang, 'deleted'), undo: () => run(() => ports.log.restore(row.entry), () => setToast({ text: nt(lang, 'restored') })) }),
    );

    const kcal = view?.totals.energy.kcal ?? null;

    useEffect(() => {
        let alive = true;
        ports.settings.get()
            .then((s) => { if (alive) setTargetKcal(s.targetKcal); })
            .catch(() => { if (alive) setTargetKcal(null); });
        return () => { alive = false; };
    }, [ports, tick]);

    const hasTarget = targetKcal !== null && targetKcal > 0;
    const over = hasTarget && kcal !== null && kcal > (targetKcal as number);
    const empty = view !== null && view.totals.entries === 0;

    return <>
        <section className="ld-section">
            <div className="ld-section-k">{nt(lang, 'cardKicker')}</div>
            <div className="ld-section-t">
                <span>{nt(lang, 'logTitle')}</span>
                {onBack ? <button type="button" className="ld-mini-btn" onClick={onBack}>{nt(lang, 'back')}</button> : null}
            </div>
        </section>

        <div className="ld-nt-daynav">
            <button type="button" className="ld-nt-daynav-b" aria-label={nt(lang, 'prevDay')}
                onClick={() => setDate((d) => addDays(d, -1))}>‹</button>
            <label className="ld-nt-daynav-mid">
                <span className="ld-nt-daynav-l">{dayLabel(lang, date, todayKey)}</span>
                <input className="ld-nt-dateinput" lang="en-GB" type="date" value={date} aria-label={nt(lang, 'pickDate')}
                    onChange={(e) => { if (e.target.value) setDate(e.target.value); }} />
            </label>
            <button type="button" className="ld-nt-daynav-b" aria-label={nt(lang, 'nextDay')}
                onClick={() => setDate((d) => addDays(d, 1))}>›</button>
        </div>
        {date !== todayKey ? <div className="ld-nt-daynav-quick">
            <button type="button" className="ld-chip" onClick={() => setDate(todayKey)}>{nt(lang, 'today')}</button>
            <button type="button" className="ld-chip" onClick={() => setDate(addDays(todayKey, -1))}>{nt(lang, 'yesterday')}</button>
        </div> : null}

        {failed ? <Card>
            <Failure
                title={loadFailure === 'storage_unavailable' ? nt(lang, 'storageUnavailable') : nt(lang, 'loadFailed')}
                hint={loadFailure === 'storage_unavailable' ? nt(lang, 'storageUnavailableHint') : nt(lang, 'loadFailedHint')}
                retryLabel={nt(lang, 'retry')} onRetry={refresh} />
        </Card> : null}

        {writeFailure ? <Card className="ld-warn">
            <div className="ld-warn-h">
                {writeFailure === 'storage_unavailable' ? nt(lang, 'storageUnavailable') : nt(lang, 'writeFailed')}
            </div>
            <p className="ld-note-fine">
                {writeFailure === 'storage_unavailable' ? nt(lang, 'storageUnavailableHint') : nt(lang, 'writeFailedHint')}
            </p>
            <Btn size="sm" onClick={refresh}>{nt(lang, 'retry')}</Btn>
        </Card> : null}

        {view ? <Card className="ld-nt-summary">
            <div className="ld-nt-card-main">
                <div className="ld-nt-card-kcal">
                    <Amount lang={lang} value={kcal} unit="kcal" className="ld-nt-card-big" />
                    {hasTarget ? <>
                        <span className="ld-nt-card-of">{nt(lang, 'ofTargetWord')}</span>
                        <Amount lang={lang} value={targetKcal} unit="kcal" className="ld-nt-card-target" />
                    </> : null}
                </div>
                {view.totals.entries === 0 ? null : <div className="ld-nt-card-sub">
                    <bdi className="ld-nt-num">{latin(view.totals.entries)}</bdi> {countWord(lang, view.totals.entries, 'item')}
                </div>}
            </div>
            {hasTarget && kcal !== null ? <TargetBar ratio={kcal / (targetKcal as number)} over={over} /> : null}
            {view.totals.energyBreakdown.fromMacros > 0 ? <p className="ld-note-fine">{nt(lang, 'energyPartlyEstimated')}</p> : null}
            {view.totals.energyBreakdown.unknown > 0 ? <p className="ld-note-fine">{nt(lang, 'energyPartlyUnknown')}</p> : null}
            <MacroCells lang={lang} amounts={{
                /* A nutrient nobody recorded is unknown, not zero: path B reports
                   total 0 with knownEntries 0, and 0 would claim more than it knows. */
                protein_g: knownTotal(view.totals, 'protein_g'),
                carb_g: knownTotal(view.totals, 'carb_g'),
                fat_g: knownTotal(view.totals, 'fat_g'),
            }} share={view.totals.macroEnergyShare} />
            <div className="ld-nt-actions">
                <Btn variant="primary" size="lg" full onClick={() => setAddOpen(true)}>
                    {empty ? nt(lang, 'addFirstMeal') : nt(lang, 'addFood')}
                </Btn>
                <Btn variant="quiet" onClick={() => setDetailsOpen(true)}>{nt(lang, 'details')}</Btn>
            </div>
        </Card> : loading ? <Card><p className="ld-note-fine">{nt(lang, 'loading')}</p></Card> : null}

        {view && empty ? <Card>
            <div className="ld-card-h">{nt(lang, 'noEntries')}</div>
            <p className="ld-p">{nt(lang, 'noEntriesHint')}</p>
        </Card> : null}

        {view ? view.meals.map((group) => <Card key={group.meal} className="ld-nt-meal">
            <div className="ld-card-hrow">
                <div className="ld-card-h">{mealLabel(lang, group.meal)}</div>
                <div className="ld-nt-meal-right">
                    {group.kcal !== null ? <Amount lang={lang} value={group.kcal} unit="kcal" /> : null}
                    <button type="button" className="ld-mini-btn" aria-label={`${nt(lang, 'addToMeal')} · ${mealLabel(lang, group.meal)}`}
                        onClick={() => { setAddMeal(group.meal); setAddOpen(true); }}>{nt(lang, 'addToMeal')}</button>
                </div>
            </div>

            {group.entries.length ? <ul className="ld-nt-entries">
                {group.entries.map((row) => {
                    const name = lang === 'ar'
                        ? row.entry.snapshot.name.ar || row.entry.snapshot.name.en
                        : row.entry.snapshot.name.en;
                    return <li key={row.entry.id} className="ld-nt-entry">
                        <div className="ld-nt-entry-top">
                            <span className="ld-nt-entry-name">{name}</span>
                            {row.amounts.energy.kcal !== null ? <Amount lang={lang} value={row.amounts.energy.kcal} unit="kcal" /> : null}
                        </div>
                        <div className="ld-nt-entry-meta">
                            <span className="ld-nt-entry-qty">{quantityLabel(lang, row.entry.quantity)}</span>
                            <span className="ld-nt-entry-macros">
                                {(['protein_g', 'carb_g', 'fat_g'] as const).map((id, index) => (
                                    <span key={id} className="ld-nt-entry-macro">
                                        {index > 0 ? <span className="ld-nt-sep" aria-hidden="true">·</span> : null}
                                        <span className="ld-nt-entry-macro-l">{macroLabel(lang, id)}</span>
                                        <Amount lang={lang} value={row.amounts.nutrients[id] ?? null} unit="g" decimals={1} />
                                    </span>
                                ))}
                            </span>
                        </div>
                        <div className="ld-nt-entry-actions">
                            <button type="button" className="ld-nt-act" aria-label={`${nt(lang, 'editQuantity')} · ${name}`}
                                onClick={() => setQtyRow(row)}>{nt(lang, 'editQuantity')}</button>
                            <button type="button" className="ld-nt-act" aria-label={`${nt(lang, 'moveEntry')} · ${name}`}
                                onClick={() => setMoveRow(row)}>{nt(lang, 'moveEntry')}</button>
                            <button type="button" className="ld-nt-act is-danger" aria-label={`${nt(lang, 'deleteEntry')} · ${name}`}
                                onClick={() => removeEntry(row)}>{nt(lang, 'deleteEntry')}</button>
                        </div>
                    </li>;
                })}
            </ul> : <p className="ld-note-fine">{nt(lang, 'emptyMeal')}</p>}

            {group.entries.length ? <button type="button" className="ld-btn ld-btn-quiet ld-btn-sm"
                onClick={() => setSaveMealFor({ meal: group.meal, entries: group.entries })}>
                {nt(lang, 'saveMeal')}
            </button> : null}
        </Card>) : null}

        <div className="ld-nt-page-actions">
            <Btn variant="ghost" full onClick={() => setRepeatOpen(true)}>{nt(lang, 'repeatFromPast')}</Btn>
        </div>

        <AddFoodSheet open={addOpen} onClose={() => setAddOpen(false)} lang={lang} ports={ports} date={date}
            defaultMeal={addMeal} todayKey={todayKey}
            /* The day's own rows, so the sheet can show the meal's running total
               and not only the items it is staging. */
            day={view}
            onDone={({ logged }) => { refresh(); setToast({ text: nt(lang, logged ? 'added' : 'foodSaved') }); }}
            onOpenSaved={(s, slot) => { setAddOpen(false); setSavedView(s); setSavedMealTo(slot); }} />

        <SavedMealSheet open={!!savedView} onClose={() => setSavedView(null)} lang={lang} ports={ports}
            view={savedView} date={date} defaultMeal={savedMealTo ?? nearestMeal(ports.now())}
            onLogged={() => { refresh(); setToast({ text: nt(lang, 'loggedMeal') }); }} />

        <QuantitySheet open={!!qtyRow} onClose={() => setQtyRow(null)} lang={lang} ports={ports}
            row={qtyRow} onDone={() => { refresh(); setToast({ text: nt(lang, 'saved') }); }} />

        <MoveSheet open={!!moveRow} onClose={() => setMoveRow(null)} lang={lang} ports={ports}
            row={moveRow} onDone={() => { refresh(); setToast({ text: nt(lang, 'saved') }); }} />

        <SaveMealSheet open={!!saveMealFor} onClose={() => setSaveMealFor(null)} lang={lang} ports={ports}
            entries={saveMealFor ? saveMealFor.entries.map((e) => e.entry) : []}
            meal={saveMealFor ? saveMealFor.meal : 'breakfast'}
            onSaved={() => setToast({ text: nt(lang, 'saved') })} />

        <RepeatSheet open={repeatOpen} onClose={() => setRepeatOpen(false)} lang={lang} ports={ports}
            todayKey={todayKey} targetDate={date}
            onDone={() => { refresh(); setToast({ text: nt(lang, 'added') }); }} />

        <DetailsSheet open={detailsOpen} onClose={() => setDetailsOpen(false)} lang={lang} totals={view ? view.totals : null} />

        <Toast text={toast?.text ?? null} actionLabel={toast?.undo ? nt(lang, 'undo') : undefined}
            onAction={toast?.undo} onDismiss={() => setToast(null)} />
    </>;
}
