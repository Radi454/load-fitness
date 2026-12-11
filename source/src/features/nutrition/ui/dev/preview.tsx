/* Screenshot harness for the nutrition UI. DEV ONLY: not imported by the app.
 *
 *   ?screen=card|card-empty|card-notarget|log|log-empty|add|settings
 *         |sheet-details|sheet-saved|sheet-qty|sheet-move|sheet-repeat|sheet-savemeal
 *   &lang=ar|en  &theme=light|dark  &fail=search|write
 *
 * Every screen runs against the fixture ports, so what the screenshots show is
 * the real components with stand-in data. */
import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '../../../../style.css';
import '../nutrition.css';
import type { Lang } from '../../../../lib/types';
import type { DayView, NutritionPorts, SavedMealView } from '../ports';
import { NutritionCard } from '../NutritionCard';
import { NutritionPage } from '../NutritionPage';
import { NutritionSettingsRow } from '../NutritionSettingsRow';
import { DetailsSheet } from '../DetailsSheet';
import { QuantitySheet, MoveSheet } from '../EntrySheets';
import { RepeatSheet } from '../RepeatSheet';
import { SaveMealSheet, SavedMealSheet } from '../SavedMeals';
import { Card } from '../../../../ui';
import { createFixturePorts } from './ports-fixture';
import { keyOf } from '../format';
import { nt } from '../i18n';

const params = new URLSearchParams(window.location.search);
const screen = params.get('screen') || 'log';
const lang = (params.get('lang') as Lang) || 'ar';
const theme = params.get('theme') || 'light';
document.documentElement.setAttribute('data-ld-theme', theme);
document.documentElement.setAttribute('lang', lang);
document.documentElement.setAttribute('dir', lang === 'ar' ? 'rtl' : 'ltr');

const ports = createFixturePorts({
    targetKcal: screen === 'card-notarget' || screen === 'settings-notarget' ? null : 2000,
    failSearch: params.get('fail') === 'search',
    storageUnavailable: params.get('fail') === 'storage',
    failWrite: params.get('fail') === 'write',
    failWipe: params.get('fail') === 'wipe',
});
if (screen === 'card-empty' || screen === 'log-empty' || params.get('empty') === '1') {
    const date = keyOf(ports.now());
    for (const entry of ports.entriesFor(date)) void ports.log.remove(entry.id);
}
if (params.get('erased') === '1') void ports.backup.wipe();
const todayKey = keyOf(ports.now());

function Frame({ children }: { children: React.ReactNode }) {
    return <div className="ld-app" dir={lang === 'ar' ? 'rtl' : 'ltr'} lang={lang}>
        <header className="ld-mast">
            <div className="ld-mast-id">
                <span className="ld-logo" aria-hidden="true">
                    <svg viewBox="0 0 32 32" width="30" height="30" fill="currentColor">
                        <rect x="2.4" y="11.6" width="3.6" height="8.8" rx="1.5" />
                        <rect x="7.8" y="7.4" width="4.6" height="17.2" rx="1.9" />
                        <rect x="19.6" y="7.4" width="4.6" height="17.2" rx="1.9" />
                        <rect x="26" y="11.6" width="3.6" height="8.8" rx="1.5" />
                        <rect x="14.2" y="14.7" width="3.6" height="2.6" rx="1" />
                    </svg>
                </span>
                <span className="ld-mast-txt">
                    <span className="ld-mark">LOAD</span>
                    <span className="ld-brand-sub">{lang === 'ar' ? 'تدريب مقاومة مبني على الأساس العلمي' : 'Evidence-first strength training'}</span>
                </span>
            </div>
            <span className="ld-store is-ok"><span className="ld-store-dot" aria-hidden="true" /><span className="ld-store-t">{nt(lang, 'saved')}</span></span>
        </header>
        <main className="ld-main">{children}</main>
        <div className="ld-navspace" aria-hidden="true" />
    </div>;
}

/** A stand-in for the workout card the nutrition card sits under. */
function WorkoutCardStub() {
    return <Card className="ld-hero">
        <div className="ld-kicker">{lang === 'ar' ? 'النهارده' : 'Today'}</div>
        <div className="ld-hero-title">{lang === 'ar' ? 'الصدر والباي' : 'Chest and biceps'}</div>
        <div className="ld-hero-meta">{lang === 'ar' ? '6 تمارين · حوالي 55 دقيقة' : '6 exercises · about 55 min'}</div>
        <div className="ld-hero-list">
            {(lang === 'ar' ? ['بنش مستوي', 'بنش عالي', 'كابل كروس', 'باي بار'] : ['Bench press', 'Incline bench', 'Cable fly', 'Barbell curl'])
                .map((n) => <span key={n} className="ld-hero-pill">{n}</span>)}
        </div>
    </Card>;
}

function SheetHost({ name }: { name: string }) {
    const [view, setView] = useState<DayView | null>(null);
    const [saved, setSaved] = useState<SavedMealView[]>([]);
    useEffect(() => {
        void ports.log.day(todayKey).then(setView);
        void ports.saved.list().then(setSaved);
    }, []);
    if (!view) return null;
    const rows = view.meals.flatMap((m) => m.entries);
    const breakfast = view.meals.find((m) => m.meal === 'breakfast');
    const noop = () => { /* the harness keeps the sheet open for the shot */ };
    switch (name) {
        case 'sheet-details':
            return <DetailsSheet open onClose={noop} lang={lang} totals={view.totals} />;
        case 'sheet-saved':
            return <SavedMealSheet open onClose={noop} lang={lang} ports={ports} view={saved[0] ?? null}
                date={todayKey} defaultMeal="lunch" onLogged={noop} />;
        case 'sheet-qty':
            return <QuantitySheet open onClose={noop} lang={lang} ports={ports} row={rows[0] ?? null} onDone={noop} />;
        case 'sheet-move':
            return <MoveSheet open onClose={noop} lang={lang} ports={ports} row={rows[0] ?? null} onDone={noop} />;
        case 'sheet-repeat':
            return <RepeatSheet open onClose={noop} lang={lang} ports={ports} todayKey={todayKey}
                targetDate={todayKey} defaultMeal="lunch" onDone={noop} />;
        case 'sheet-savemeal':
            return <SaveMealSheet open onClose={noop} lang={lang} ports={ports}
                entries={(breakfast?.entries ?? []).map((e) => e.entry)} meal="breakfast" onSaved={noop} />;
        default:
            return null;
    }
}

function App() {
    const isCard = screen.startsWith('card');
    const isSheet = screen.startsWith('sheet-');
    const isSettings = screen.startsWith('settings');

    return <Frame>
        {isCard ? <>
            <WorkoutCardStub />
            <NutritionCard lang={lang} ports={ports} onOpen={() => { /* route in the app */ }} onAdd={() => { /* route in the app */ }} />
        </> : null}
        {isSettings ? <Card>
            <div className="ld-card-h">{lang === 'ar' ? 'التغذية' : 'Nutrition'}</div>
            <NutritionSettingsRow lang={lang} ports={ports as NutritionPorts} />
        </Card> : null}
        {screen === 'log' || screen === 'log-empty' || isSheet || screen === 'add' ? <>
            <NutritionPage lang={lang} ports={ports} openAddOnMount={screen === 'add'}
                initialDate={screen === 'log-empty' ? '2026-11-28' : todayKey} />
            {isSheet ? <SheetHost name={screen} /> : null}
        </> : null}
    </Frame>;
}

createRoot(document.getElementById('root')!).render(<App />);
