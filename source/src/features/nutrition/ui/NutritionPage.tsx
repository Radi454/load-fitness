/* The daily log (plan §2.2): previous/next day and a date picker, the four
 * meals, edit a quantity, move an entry to another meal or date, delete with
 * undo, repeat an item or a whole meal from a past day, and record into the
 * nearest meal with that choice visible and changeable.
 *
 * This screen renders what path B computed. It never searches, sums or scales
 * anything itself: `ports.log.day` returns the entries, their amounts and the
 * day totals in one object.
 *
 * The shape follows the approved Glacier Blue reference: the day's ring with the
 * calories left in the middle of it, the three macros under it, then the four
 * meals as rows with their own calories, and one primary action to add food. */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { Lang } from '../../../lib/types';
import type { MealSlot } from '../contracts';
import { Btn, Card, Group, PageTitle, Ring } from '../../../ui';
import { Amount, Failure, Toast } from './parts';
import { MacroCells, macroLabel } from './QuantityPicker';
import { AddFoodSheet } from './AddFoodSheet';
import { NUTRITION_SCOPE_EVENT } from '../../../lib/nutrition-bridge';
import { DetailsSheet } from './DetailsSheet';
import { MealSheet } from './MealSheet';
import { RepeatSheet } from './RepeatSheet';
import { MoveSheet, QuantitySheet } from './EntrySheets';
import { SaveMealSheet, SavedMealSheet } from './SavedMeals';
import { TargetSheet } from './TargetSheet';
import {
    addDays, dayLabel, keyOf, latin, mealLabel, nearestMeal, quantityLabel,
} from './format';
import { countWord, nt } from './i18n';
import type { DayView, LoggedEntry, MealView, NutritionPorts, SavedMealView } from './ports';
import { knownTotal } from './ports';
import { failureKind } from './errors';
import { NUTRITION_CHANGED_EVENT } from '../../../lib/nutrition-ports';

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

/* The meal rows carry a small glyph each, the way the reference does: a cup, a
 * covered plate, cutlery, and a bite. Line art only, no colour of its own. */
const MEAL_GLYPH: Record<MealSlot, React.ReactNode> = {
    breakfast: <><path d="M5 9h9v5a3.5 3.5 0 0 1-3.5 3.5h-2A3.5 3.5 0 0 1 5 14z" /><path d="M14 10.5h1.6a2 2 0 0 1 0 4H14" /><path d="M7 6.2c0-.9 1-1.2 1-2.2M10.5 6.2c0-.9 1-1.2 1-2.2" /></>,
    lunch: <><path d="M3.6 14.6h16.8" /><path d="M5.4 14.6a6.6 6.6 0 0 1 13.2 0" /><path d="M12 6.2v1.6" /><path d="M4.6 18.2h14.8" /></>,
    dinner: <><path d="M7 3.6v7.2M7 10.8c-1 0-1.8-.8-1.8-1.8V3.6M7 10.8c1 0 1.8-.8 1.8-1.8V3.6M7 10.8v9.6" /><path d="M16.4 20.4v-6.2c-1.6-.5-2.6-2-2.6-3.7 0-2.7 1.4-4.9 2.6-4.9s2.6 2.2 2.6 4.9c0 1.7-1 3.2-2.6 3.7z" /></>,
    snack: <><path d="M12 8.4c2.6 0 4.6 2.1 4.6 4.9 0 3-2.1 5.1-4.6 5.1s-4.6-2.1-4.6-5.1c0-2.8 2-4.9 4.6-4.9z" /><path d="M12 8.4c0-1.9 1.2-3.3 3-3.6" /></>,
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
    const [targetOpen, setTargetOpen] = useState(false);
    /* A meal is open unless the person closed it. A meal with food in it opens
       itself, so the day's items are never hidden behind a tap. */
    const [closed, setClosed] = useState<MealSlot[]>([]);
    const [mealOpen, setMealOpen] = useState<MealSlot | null>(null);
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
        window.addEventListener(NUTRITION_CHANGED_EVENT, onSynced);
        return () => {
            window.removeEventListener('load:food-synced', onSynced);
            window.removeEventListener(NUTRITION_SCOPE_EVENT, onSynced);
            window.removeEventListener(NUTRITION_CHANGED_EVENT, onSynced);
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
    /* What the ring counts down: the target less what is known to be eaten. A day
       with an unknown calorie total has no honest remainder, so it has none. */
    const left = hasTarget && kcal !== null ? Math.max(0, (targetKcal as number) - kcal) : null;
    const empty = view !== null && view.totals.entries === 0;
    const openMeals = view ? view.meals.filter((g) => g.entries.length > 0) : [];

    const isOpen = (group: MealView) => group.entries.length > 0 && !closed.includes(group.meal);
    const toggleMeal = (group: MealView) => setClosed((list) => (
        list.includes(group.meal) ? list.filter((m) => m !== group.meal) : [...list, group.meal]
    ));

    return <>
        <PageTitle title={nt(lang, 'logTitle')}
            sub={view && !empty ? `${latin(view.totals.entries)} ${countWord(lang, view.totals.entries, 'item')}` : undefined}
            onBack={onBack} backLabel={nt(lang, 'back')} />

        <div className="ld-nt-daynav">
            {/* Previous first in the DOM, and the glyph is flipped for Arabic, so the
                right-hand button is the previous day there and the left-hand one in
                English. A literal ‹ › pair pointed the same way in both. */}
            <button type="button" className="ld-nt-daynav-b" aria-label={nt(lang, 'prevDay')}
                onClick={() => setDate((d) => addDays(d, -1))}>
                <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor"
                    strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M14.5 5.5 8 12l6.5 6.5" /></svg>
            </button>
            <label className="ld-nt-daynav-mid">
                <span className="ld-nt-daynav-l">{dayLabel(lang, date, todayKey)}</span>
                <input className="ld-nt-dateinput" lang="en-GB" type="date" value={date} aria-label={nt(lang, 'pickDate')}
                    onChange={(e) => { if (e.target.value) setDate(e.target.value); }} />
            </label>
            <button type="button" className="ld-nt-daynav-b" aria-label={nt(lang, 'nextDay')}
                onClick={() => setDate((d) => addDays(d, 1))}>
                <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor"
                    strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9.5 5.5 16 12l-6.5 6.5" /></svg>
            </button>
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

        {view ? <Card className="ld-nt-summary ld-nt-sumcard">
            <div className={`ld-nt-ringwrap${over ? ' is-over' : ''}`}>
            <Ring progress={hasTarget && kcal !== null ? kcal / (targetKcal as number) : 0} size={216} stroke={16}>
                <div className="ld-nt-ringmid">
                    <span className="ld-nt-ring-big">
                        <Amount lang={lang} value={hasTarget ? left : kcal} className="ld-nt-ring-num" />
                    </span>
                    <span className="ld-nt-ring-l">{nt(lang, hasTarget ? 'remainingKcal' : 'kcalEaten')}</span>
                </div>
            </Ring>
            </div>

            <div className="ld-nt-ring-foot ld-nt-card-kcal">
                <Amount lang={lang} value={kcal} unit="kcal" className="ld-nt-card-big" />
                {hasTarget
                    ? <>
                        <span className="ld-nt-card-of">{nt(lang, 'ofTargetWord')}</span>
                        <Amount lang={lang} value={targetKcal} unit="kcal" className="ld-nt-card-target" />
                    </>
                    : <><span className="ld-nt-card-sep" aria-hidden="true">·</span><span className="ld-nt-card-of">{nt(lang, 'noTarget')}</span></>}
            </div>
            {over ? <p className="ld-note-fine ld-nt-over">
                {nt(lang, 'overBy')} <Amount lang={lang} value={kcal !== null ? kcal - (targetKcal as number) : null} unit="kcal" />
            </p> : null}
            {view.totals.energyBreakdown.fromMacros > 0 ? <p className="ld-note-fine">{nt(lang, 'energyPartlyEstimated')}</p> : null}
            {view.totals.energyBreakdown.unknown > 0 ? <p className="ld-note-fine">{nt(lang, 'energyPartlyUnknown')}</p> : null}

            <div className="ld-nt-hr" aria-hidden="true" />

            <MacroCells lang={lang} amounts={{
                /* A nutrient nobody recorded is unknown, not zero: path B reports
                   total 0 with knownEntries 0, and 0 would claim more than it knows. */
                protein_g: knownTotal(view.totals, 'protein_g'),
                carb_g: knownTotal(view.totals, 'carb_g'),
                fat_g: knownTotal(view.totals, 'fat_g'),
            }} share={view.totals.macroEnergyShare} />

            {hasTarget ? null : <div className="ld-nt-targetprompt">
                <div className="ld-nt-targetprompt-txt">
                    <div className="ld-nt-targetprompt-h">{nt(lang, 'targetPromptH')}</div>
                    <p className="ld-note-fine">{nt(lang, 'targetPromptB')}</p>
                </div>
                <button type="button" className="ld-btn ld-btn-ghost ld-btn-sm" onClick={() => setTargetOpen(true)}>
                    {nt(lang, 'setTargetNow')}
                </button>
            </div>}

            <div className="ld-nt-sumlinks">
                <button type="button" className="ld-nt-act" onClick={() => setDetailsOpen(true)}>{nt(lang, 'details')}</button>
                <button type="button" className="ld-nt-act" onClick={() => setRepeatOpen(true)}>{nt(lang, 'repeatFromPast')}</button>
            </div>
        </Card> : loading ? <Card><p className="ld-note-fine">{nt(lang, 'loading')}</p></Card> : null}

        {view && empty ? <Card className="ld-nt-emptycard">
            <div className="ld-card-h">{nt(lang, 'noEntries')}</div>
            <p className="ld-p">{nt(lang, 'noEntriesHint')}</p>
        </Card> : null}

        {view ? <Group>
            {view.meals.map((group) => {
                const shown = isOpen(group);
                return <section key={group.meal} className={`ld-nt-meal${shown ? ' is-open' : ''}`}>
                    <div className="ld-nt-mealrow">
                        <button type="button" className="ld-nt-mealtoggle" aria-expanded={shown}
                            aria-label={`${shown ? nt(lang, 'close') : nt(lang, 'openMeal')} · ${mealLabel(lang, group.meal)}`}
                            onClick={() => toggleMeal(group)}>
                            <span className="ld-nt-mealicon" aria-hidden="true">
                                <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor"
                                    strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">{MEAL_GLYPH[group.meal]}</svg>
                            </span>
                            <span className="ld-nt-mealname">{mealLabel(lang, group.meal)}</span>
                            <span className="ld-nt-mealkcal">
                                {!group.entries.length
                                    ? <span className="ld-nt-mealnone">{nt(lang, 'emptyMeal')}</span>
                                    : group.kcal !== null ? <Amount lang={lang} value={group.kcal} unit="kcal" /> : null}
                            </span>
                        </button>
                        <button type="button" className="ld-nt-mealadd" aria-label={`${nt(lang, 'addToMeal')} · ${mealLabel(lang, group.meal)}`}
                            onClick={() => { setAddMeal(group.meal); setAddOpen(true); }}>+</button>
                    </div>

                    {shown ? <div className="ld-nt-mealbody">
                        <ul className="ld-nt-entries">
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
                        </ul>
                        {group.entries.length ? <div className="ld-nt-mealbtns">
                            <button type="button" className="ld-btn ld-btn-quiet ld-btn-sm"
                                onClick={() => setSaveMealFor({ meal: group.meal, entries: group.entries })}>
                                {nt(lang, 'saveMeal')}
                            </button>
                            <button type="button" className="ld-btn ld-btn-quiet ld-btn-sm"
                                onClick={() => setMealOpen(group.meal)}>
                                {nt(lang, 'mealDetailTitle')}
                            </button>
                        </div> : <p className="ld-note-fine">{nt(lang, 'emptyMeal')}</p>}
                    </div> : null}
                </section>;
            })}
        </Group> : null}

        {view ? <div className="ld-nt-page-actions">
            <Btn variant="primary" size="lg" full onClick={() => setAddOpen(true)}>
                {empty ? nt(lang, 'addFirstMeal') : nt(lang, 'addFood')}
            </Btn>
        </div> : null}

        {view && openMeals.length ? <p className="ld-nt-dayfoot">
            <bdi className="ld-nt-num">{latin(view.totals.entries)}</bdi> {countWord(lang, view.totals.entries, 'item')}
        </p> : null}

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

        <MealSheet open={mealOpen !== null} onClose={() => setMealOpen(null)} lang={lang} ports={ports}
            meal={view ? view.meals.find((m) => m.meal === mealOpen) ?? null : null} date={date} />

        <TargetSheet open={targetOpen} onClose={() => setTargetOpen(false)} lang={lang} ports={ports}
            target={targetKcal} onSaved={() => { refresh(); setToast({ text: nt(lang, 'targetSaved') }); }} />

        <DetailsSheet open={detailsOpen} onClose={() => setDetailsOpen(false)} lang={lang} totals={view ? view.totals : null} />

        <Toast text={toast?.text ?? null} actionLabel={toast?.undo ? nt(lang, 'undo') : undefined}
            onAction={toast?.undo} onDismiss={() => setToast(null)} />
    </>;
}
