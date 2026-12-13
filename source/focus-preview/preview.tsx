import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { EX_BY_ID } from '../src/data/exercises';
import { MUSCLE_LABEL, type Lang } from '../src/lib/types';
import { FocusSession, type FocusCommand, type FocusView, type FocusSet, type FocusSummary, type FocusTarget } from '../src/features/workout/focus';
import { arCount } from '../src/features/workout/focus/copy';
import './preview.css';

const weighted: FocusTarget = { kind: 'weighted', weight: 20, reps: 8 };
const choices = ['bench-press', 'push-up', 'forearm-plank', 'barbell-squat'];
const totalByExercise = [3, 2, 2, 2];
const modeByExercise: FocusTarget[] = [weighted, { kind: 'bodyweight', reps: 12 }, { kind: 'timed', seconds: 30 }, { kind: 'weighted', weight: 40, reps: 8 }];
const readParams = new URLSearchParams(location.search);
const initialIndex = readParams.get('type') === 'bodyweight' ? 1 : readParams.get('type') === 'timed' ? 2 : 0;
const initialPhase = readParams.get('phase');
const staticTime = readParams.has('static');
const label = (lang: Lang, en: string, ar: string) => lang === 'ar' ? ar : en;
const catalog = (ids: string[], index: number) => EX_BY_ID[ids[index]];
const atIndex = (lang: Lang, ids: string[], index: number, setIndex: number, target: FocusTarget): FocusSet => ({
    id: `${index}:${setIndex}`, name: catalog(ids, index).name[lang], index: setIndex - 1, number: setIndex,
    total: totalByExercise[index], warmup: index === 0 && setIndex === 1, target,
});
const planCount = (lang: Lang, n: number) => {
    if (lang === 'en') return `${n} ${n === 1 ? 'set' : 'sets'}`;
    const { numeral, text } = arCount('sets', n);
    return numeral == null ? text : `${numeral} ${text}`;
};
const restSample = 75;

function Preview() {
    const [lang, setLang] = useState<Lang>(readParams.get('lang') === 'ar' ? 'ar' : 'en');
    const [theme, setTheme] = useState(readParams.get('theme') === 'dark' ? 'dark' : 'light');
    const [phase, setPhase] = useState<FocusView['phase']>(initialPhase === 'work' || initialPhase === 'rest' || initialPhase === 'summary' ? initialPhase : 'ready');
    const [ids, setIds] = useState(choices);
    const [exercise, setExercise] = useState(initialIndex);
    const [index, setIndex] = useState(initialPhase === 'work' || initialPhase === 'rest' ? 2 : 1);
    const [target, setTarget] = useState(modeByExercise[initialIndex]);
    const [nextTarget, setNextTarget] = useState<FocusTarget | null>(null);
    const [paused, setPaused] = useState(false);
    const [elapsed, setElapsed] = useState(initialPhase === 'work' ? 34 : 0);
    const [remaining, setRemaining] = useState(initialPhase === 'rest' ? 56 : restSample);
    const [duration, setDuration] = useState(restSample);
    const [defaultRest, setDefaultRest] = useState(restSample);
    const [exits, setExits] = useState(0);
    const [skips, setSkips] = useState<number[]>(initialPhase === 'summary' ? [3] : []);
    const [abridged, setAbridged] = useState<number[]>([]);
    const [rir, setRir] = useState<number | null>(null);
    const [receipt, setReceipt] = useState<FocusTarget | undefined>(initialPhase === 'rest' ? weighted : undefined);
    const [swapIndex, setSwapIndex] = useState<number | null>(null);
    const [budget, setBudget] = useState<number | null>(null);
    const [book, setBook] = useState<(FocusSummary['sets'][number] & { seconds: number })[]>([]);
    const totalFor = (e: number) => abridged.includes(e) ? 1 : totalByExercise[e];
    const nextExercise = index < totalFor(exercise) ? exercise : [exercise + 1, exercise + 2, exercise + 3].find(i => i < choices.length && !skips.includes(i));
    const nextIndex = nextExercise === exercise ? index + 1 : 1;
    const makeSet = (e: number, i: number, value: FocusTarget) => ({ ...atIndex(lang, ids, e, i, value), total: totalFor(e) });
    const source = phase === 'rest' ? (nextExercise == null ? undefined : catalog(ids, nextExercise)) : catalog(ids, exercise);
    const completedExamples = initialPhase === 'rest' ? 2 : initialPhase === 'work' ? 1 : 0;

    useEffect(() => {
        if (staticTime || (phase !== 'work' && phase !== 'rest') || (phase === 'work' && paused)) return;
        const timer = setInterval(() => phase === 'work' ? setElapsed(value => value + 1) : setRemaining(value => Math.max(0, value - 1)), 1000);
        return () => clearInterval(timer);
    }, [phase, paused]);
    useEffect(() => { document.documentElement.lang = lang; document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr'; document.documentElement.dataset.ldTheme = theme; }, [lang, theme]);

    const safeNext = nextExercise == null ? undefined : makeSet(nextExercise, nextIndex, nextTarget ?? (nextExercise === exercise ? target : modeByExercise[nextExercise]));
    const plan = ids.map((id, e) => ({ id: String(e), name: EX_BY_ID[id].name[lang], total: totalFor(e),
        completed: skips.includes(e) ? 0 : e < exercise ? totalFor(e) : e === exercise ? Math.max(0, index - (phase === 'rest' ? 0 : 1)) : 0,
        status: skips.includes(e) ? 'skipped' as const : e < exercise ? 'done' as const : e === exercise ? 'current' as const : 'next' as const,
        canAdvance: e > exercise && !skips.includes(e) && phase === 'ready',
        canSkip: e > exercise && !skips.includes(e), canSwap: e > exercise && !skips.includes(e),
    }));
    const shortCandidates = budget === null || budget > 25 ? [] : plan.filter(row => row.status === 'next' && row.total > 1);
    const shortId = budget == null ? '' : `preview-${budget}-${shortCandidates.map(row => row.id).join('.')}`;
    const sets = book.length ? book : initialPhase === 'summary' ? [{ id: 'sample-set-1', exercise: catalog(ids, 0).name[lang], target: weighted, warmup: false, seconds: 34 }] : [];
    const sampleSummary = initialPhase === 'summary' && book.length === 0;
    const summary: FocusSummary = {
        exercises: sampleSummary ? 3 : new Set(sets.map(row => row.exercise)).size,
        workSets: sampleSummary ? 6 : sets.filter(row => !row.warmup).length,
        warmupSets: sampleSummary ? 1 : sets.filter(row => row.warmup).length,
        skipped: skips.length, totalSeconds: sampleSummary ? 1698 : sets.reduce((sum, row) => sum + row.seconds, 0),
        workSeconds: readParams.has('fast') ? undefined : sampleSummary ? 548 : sets.reduce((sum, row) => sum + row.seconds, 0), restSeconds: sampleSummary ? 774 : 0, sets,
        records: sampleSummary ? [{ id: 'sample-pr', exercise: sets[0].exercise, detail: label(lang, 'Best set · 20 kg × 8', 'أفضل مجموعة · 20 كجم × 8') }] : [],
    };
    const shared = {
        lang, unit: 'kg' as const, title: label(lang, 'Full body A', 'جسم كامل A'), plan, prefs: undefined, restDefaultEditable: true,
        progress: { completed: phase === 'summary' && sampleSummary ? 7 : book.length + completedExamples, total: plan.reduce((sum, row) => sum + row.total, 0) },
        technique: source && { steps: source.steps[lang], mistakes: source.mistakes[lang], muscles: source.primary.map(m => MUSCLE_LABEL[m]?.[lang] || m).join(lang === 'ar' ? '، ' : ', ') },
        shortening: budget == null ? undefined : { id: shortId, estimatedMinutes: shortCandidates.length ? budget : 26, changes: shortCandidates.map(row => ({ id: row.id, name: row.name, before: planCount(lang, row.total), after: label(lang, '1 set', 'مجموعة واحدة') })) },
        swaps: swapIndex == null ? undefined : { rowId: String(swapIndex), choices: [{ id: 'incline-push-up', name: EX_BY_ID['incline-push-up'].name[lang], equipment: label(lang, 'Bodyweight', 'وزن الجسم') }] },
    };
    const set = makeSet(exercise, index, target);
    const view: FocusView = phase === 'ready' ? { ...shared, phase, set, primary: readParams.has('fast') ? 'log' : 'start', previous: exercise === 0 ? { kind: 'weighted', weight: 17.5, reps: 10 } : undefined, usingDefaults: exercise !== 0, receipt: readParams.has('zeroRest') ? { target: weighted, canUndo: true } : undefined }
        : phase === 'work' ? { ...shared, phase, set, elapsedSeconds: elapsed, paused, rir }
            : phase === 'rest' ? { ...shared, phase, next: safeNext, remainingSeconds: remaining, durationSeconds: duration, receipt: receipt ? { target: receipt, canUndo: true } : undefined }
                : { ...shared, phase, summary };
    const reset = (newExercise = initialIndex) => {
        setPhase('ready'); setExercise(newExercise); setIndex(1); setTarget(modeByExercise[newExercise]); setIds(choices);
        setSkips([]); setAbridged([]); setBudget(null); setNextTarget(null); setPaused(false); setBook([]); setRir(null);
    };
    function send(action: FocusCommand) {
        switch (action.type) {
            case 'exit': case 'finish': reset(); break;
            case 'start': setElapsed(0); setPaused(false); setRir(null); setPhase('work'); break;
            case 'pause': setPaused(true); break;
            case 'resume': setPaused(false); break;
            case 'rir': setRir(action.value); break;
            case 'editTarget': if (phase === 'rest' && safeNext?.id === action.setId) setNextTarget(action.target); else if ((phase === 'ready' || phase === 'work') && set.id === action.setId) setTarget(action.target); break;
            case 'log': setBook(prev => [...prev, { id: set.id, exercise: set.name, target, warmup: set.warmup, seconds: phase === 'work' ? elapsed : 0 }]); setReceipt(target); setDuration(defaultRest); setRemaining(defaultRest); setPhase('rest'); break;
            case 'undo': setBook(prev => prev.slice(0, -1)); setReceipt(undefined); setPhase('work'); setPaused(true); break;
            case 'extendRest': setRemaining(value => value + 30); setDuration(value => value + 30); break;
            case 'editRest': setRemaining(action.seconds); setDuration(action.seconds); if (action.makeDefault) setDefaultRest(action.seconds); break;
            case 'skipRest': if (safeNext && nextExercise != null) { setTarget(safeNext.target); setExercise(nextExercise); setIndex(nextIndex); setNextTarget(null); setPhase('ready'); } else setPhase('summary'); break;
            case 'openSwaps': setSwapIndex(Number(action.rowId)); break;
            case 'closeSwaps': setSwapIndex(null); break;
            case 'swap': setIds(prev => prev.map((id, i) => i === Number(action.rowId) ? action.exerciseId : id)); setSwapIndex(null); break;
            case 'skipExercise': setSkips(prev => [...prev, Number(action.rowId)]); break;
            case 'advance': setExercise(Number(action.rowId)); setIndex(1); setTarget(modeByExercise[Number(action.rowId)]); break;
            case 'previewShortening': setBudget(action.minutes); break;
            case 'clearShortening': setBudget(null); break;
            case 'applyShortening': if (shortId === action.id) setAbridged(prev => [...prev, ...shortCandidates.map(row => Number(row.id))]); setBudget(null); break;
            case 'preference': break; // Device effects belong to the integrated app.
        }
    }
    return <>
        {!readParams.has('clean') && <div className="lf-fixture" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
            <aside>{label(lang, 'UI preview · demo data only', 'معاينة الواجهة · بيانات للتجربة فقط')}</aside>
            <nav aria-label={label(lang, 'Preview controls', 'أدوات المعاينة')}>
                <button type="button" onClick={() => setLang(lang === 'ar' ? 'en' : 'ar')}>{lang === 'ar' ? 'English' : 'عربي'}</button>
                <button type="button" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}>{theme === 'dark' ? label(lang, 'Light', 'فاتح') : label(lang, 'Dark', 'غامق')}</button>
                <select aria-label={label(lang, 'Demo screen', 'شاشة المعاينة')} value={phase} onChange={e => {
                    const next = e.target.value as FocusView['phase']; reset(); setIndex(next === 'work' || next === 'rest' ? 2 : 1); setPhase(next); setElapsed(34); setRemaining(56); setDuration(restSample); setReceipt(weighted);
                }}><option value="ready">{label(lang, 'Ready', 'جاهز')}</option><option value="work">{label(lang, 'Work', 'شغل')}</option><option value="rest">{label(lang, 'Rest', 'راحة')}</option><option value="summary">{label(lang, 'Summary', 'ملخص')}</option></select>
                <select aria-label={label(lang, 'Demo exercise', 'تمرين المعاينة')} value={exercise} onChange={e => reset(Number(e.target.value))}>
                    {ids.map((id, i) => <option value={i} key={`${i}-${id}`}>{EX_BY_ID[id].name[lang]}</option>)}
                </select>
            </nav>
        </div>}
        <span className="lf-fixture-exits" data-exits={exits} hidden />
        <FocusSession view={view} send={send} onExit={() => { setExits(n => n + 1); reset(); }} />
    </>;
}

const root = document.querySelector('#root');
if (root) createRoot(root).render(<Preview />);
