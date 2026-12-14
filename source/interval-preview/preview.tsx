import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { Lang } from '../src/lib/types';
import { IntervalSession, type IntervalCommand, type IntervalRound, type IntervalSummary, type IntervalView } from '../src/features/workout/interval';
import './preview.css';

/* A review surface for the interval screen: five states, both directions, and the
   presses the host would receive. It holds no timer and no saved record — the plan
   below is demo data, and the summary is computed from the demo presses alone. */

const readParams = new URLSearchParams(location.search);
const num = (key: string, fallback: number) => Number(readParams.get(key) ?? fallback);
const label = (lang: Lang, en: string, ar: string) => lang === 'ar' ? ar : en;

const initialLang: Lang = readParams.get('lang') === 'ar' ? 'ar' : 'en';
const initialPhase = readParams.get('phase');
const staticTime = readParams.has('static');

function Preview() {
    const [lang, setLang] = useState<Lang>(initialLang);
    const [theme, setTheme] = useState(readParams.get('theme') === 'dark' ? 'dark' : 'light');
    const [phase, setPhase] = useState<IntervalView['phase']>(initialPhase === 'work' || initialPhase === 'rest' || initialPhase === 'summary' ? initialPhase : 'ready');
    const [workSeconds, setWorkSeconds] = useState(num('work', 20));
    const [restSeconds, setRestSeconds] = useState(num('rest', 10));
    const [rounds, setRounds] = useState(num('rounds', 8));
    const [round, setRound] = useState(num('round', 1));
    const [paused, setPaused] = useState(readParams.has('paused'));
    const [left, setLeft] = useState<number | null>(readParams.has('left') ? num('left', 0) : null);
    const seed = (count: number): IntervalRound[] => Array.from({ length: count }, (_, index) => ({ round: index + 1, workSeconds: num('work', 20), restSeconds: num('rest', 10) }));
    const [log, setLog] = useState<IntervalRound[]>(initialPhase === 'summary' ? seed(readParams.has('empty') ? 0 : num('rounds', 8)) : []);

    /* The host owns the clock: this interval only moves the number the host would
       send, so the screen's own re-render is what the check below measures. */
    useEffect(() => {
        if (!readParams.has('tick')) return;
        const id = setInterval(() => setLeft(current => Math.max(0, (current ?? (phase === 'work' ? workSeconds : restSeconds)) - 1)), 1000);
        return () => clearInterval(id);
    }, [phase, workSeconds, restSeconds]);
    const [skipped, setSkipped] = useState(num('skipped', 0));
    const [exits, setExits] = useState(0);

    const reset = () => {
        setPhase('ready'); setRound(1); setPaused(false); setLeft(null); setLog([]); setSkipped(num('skipped', 0));
    };

    /* The host's decisions, imitated: a finished work interval opens the rest that
       follows it, and a finished rest opens the next round or the summary. */
    function send(command: IntervalCommand) {
        switch (command.type) {
            case 'start': setPhase('work'); setRound(1); setPaused(false); setLeft(null); setLog([]); break;
            case 'pause': setPaused(true); break;
            case 'resume': setPaused(false); break;
            case 'skip':
                if (phase === 'work') {
                    setLog(previous => [...previous, { round, workSeconds, restSeconds: 0 }]);
                    setPhase('rest'); setPaused(false); setLeft(null);
                } else if (phase === 'rest') {
                    setLog(previous => previous.map((entry, index) => index === previous.length - 1 ? { ...entry, restSeconds } : entry));
                    if (round >= rounds) { setPhase('summary'); setPaused(false); }
                    else { setRound(round + 1); setPhase('work'); setPaused(false); setLeft(null); }
                }
                break;
            case 'finish': setPhase('summary'); break;
            case 'editPlan':
                setWorkSeconds(command.workSeconds); setRestSeconds(command.restSeconds); setRounds(command.rounds);
                setRound(current => Math.min(current, command.rounds));
                break;
        }
    }

    const summary: IntervalSummary = {
        rounds: log.length,
        totalSeconds: log.reduce((total, entry) => total + entry.workSeconds + entry.restSeconds, 0),
        workSeconds: log.reduce((total, entry) => total + entry.workSeconds, 0),
        restSeconds: log.reduce((total, entry) => total + entry.restSeconds, 0),
        skipped,
        perRound: log.length && readParams.has('rounds-list') ? log : undefined,
    };
    const shared = { lang, title: label(lang, 'Tabata', 'تاباتا'), round, rounds, workSeconds, restSeconds };
    const view: IntervalView = phase === 'ready' ? { ...shared, phase }
        : phase === 'work' ? { ...shared, phase, remainingSeconds: left ?? workSeconds, durationSeconds: workSeconds, paused }
            : phase === 'rest' ? { ...shared, phase, remainingSeconds: left ?? restSeconds, durationSeconds: restSeconds, paused }
                : { ...shared, phase, summary };

    return <>
        {!readParams.has('clean') && <div className="lf-fixture" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
            <aside>{label(lang, 'UI preview · demo data only', 'معاينة الواجهة · بيانات للتجربة فقط')}</aside>
            <nav aria-label={label(lang, 'Preview controls', 'أدوات المعاينة')}>
                <button type="button" onClick={() => setLang(lang === 'ar' ? 'en' : 'ar')}>{lang === 'ar' ? 'English' : 'عربي'}</button>
                <button type="button" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}>{theme === 'dark' ? label(lang, 'Light', 'فاتح') : label(lang, 'Dark', 'غامق')}</button>
                <select aria-label={label(lang, 'Demo state', 'حالة المعاينة')} value={phase} onChange={event => {
                    reset();
                    const next = event.target.value as IntervalView['phase'];
                    if (next === 'summary') setLog(seed(rounds));
                    if (next === 'rest') setRound(Math.min(3, rounds));
                    setPhase(next);
                }}>
                    <option value="ready">{label(lang, 'Ready', 'جاهز')}</option>
                    <option value="work">{label(lang, 'Work', 'شغل')}</option>
                    <option value="rest">{label(lang, 'Rest', 'راحة')}</option>
                    <option value="summary">{label(lang, 'Summary', 'ملخص')}</option>
                </select>
                <button type="button" onClick={() => setPaused(!paused)} aria-pressed={paused}>{label(lang, 'Paused', 'موقوف')}</button>
            </nav>
        </div>}
        <span className="lf-fixture-exits" data-exits={exits} hidden />
        <IntervalSession view={view} send={send} onExit={() => setExits(count => count + 1)} />
    </>;
}

createRoot(document.getElementById('root')!).render(<Preview />);
