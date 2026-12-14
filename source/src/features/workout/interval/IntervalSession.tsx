import { useId, type ReactNode } from 'react';
import { clockText } from '../focus/copy';
import { intervalCopy, roundLabel, roundOption, roundsProgressLabel } from './copy';
import type { IntervalCommand, IntervalView } from './types';

type IconName = 'back' | 'play' | 'pause' | 'check' | 'clock';
const paths: Record<IconName, ReactNode> = {
    back: <path d="m14 6-6 6 6 6" />,
    play: <path d="m9 5 11 7-11 7z" />,
    pause: <path d="M9 5v14m6-14v14" />,
    check: <path d="m5 12 4 4 10-10" />,
    clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
};
function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
    return <svg className={'lf-icon lf-icon-' + name} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>;
}

/** The same ring the focus screen draws, from the same classes: the interval screen is
 *  the same phone surface with a countdown, so it must not grow a second look. */
function Clock({ seconds, caption, progress, complete }: { seconds: number; caption: string; progress?: number; complete?: boolean }) {
    const portion = progress == null || !Number.isFinite(progress) ? undefined : Math.max(0, Math.min(1, progress));
    return <div className="lf-clock" data-complete={complete || undefined}>
        <svg className="lf-clock-face" viewBox="0 0 220 220" aria-hidden="true">
            <circle className="lf-clock-ticks" cx="110" cy="110" r="105" pathLength="100" />
            <circle className="lf-clock-track" cx="110" cy="110" r="91" />
            {portion != null && portion > 0 && <circle className="lf-clock-fill" cx="110" cy="110" r="91" pathLength="100" strokeDasharray={`${portion * 100} 100`} transform="rotate(-90 110 110)" />}
        </svg>
        <div className="lf-clock-content">
            <span className="lf-clock-glyph"><Icon name={complete ? 'check' : 'clock'} size={17} /></span>
            <span className="lf-clock-number" data-long={seconds >= 3600 || undefined} dir="ltr" role="timer" aria-live="off" aria-label={caption}>{clockText(seconds)}</span>
            <span className="lf-clock-label">{caption}</span>
        </div>
    </div>;
}

const WORK_STEPS = [10, 15, 20, 30, 40, 45, 60, 90, 120];
const REST_STEPS = [0, 5, 10, 15, 20, 30, 45, 60, 90];
const ROUND_STEPS = Array.from({ length: 20 }, (_, index) => index + 1);
const TABATA = { workSeconds: 20, restSeconds: 10, rounds: 8 };
/* A host value outside the offered steps is still shown, so the screen never claims a
   plan the person cannot see. */
const withValue = (steps: number[], value: number) => Array.from(new Set([...steps, value])).sort((a, b) => a - b);

/** Controlled by the host, like the focus screen: no timer, no writes, one bottom action.
 *  Leaving is the host's callback; nothing about it travels as a command. */
export function IntervalSession({ view, send, onExit }: { view: IntervalView; send: (command: IntervalCommand) => void; onExit: () => void }) {
    const { lang, phase, title, round, rounds, workSeconds, restSeconds, busy } = view;
    const t = intervalCopy(lang);
    const id = useId();
    const paused = phase === 'work' || phase === 'rest' ? view.paused : false;
    const completed = phase === 'work' ? Math.max(0, round - 1) : phase === 'rest' ? round : phase === 'summary' ? view.summary.rounds : 0;
    const isTabata = workSeconds === TABATA.workSeconds && restSeconds === TABATA.restSeconds && rounds === TABATA.rounds;
    const plan = (patch: Partial<typeof TABATA>) => send({ type: 'editPlan', workSeconds, restSeconds, rounds, ...patch });
    const planTotal = clockText(rounds * (workSeconds + restSeconds));
    const phaseLabel = phase === 'work' ? t.work : phase === 'rest' ? t.rest : phase === 'ready' ? t.ready : t.summary;

    const field = (key: 'work' | 'rest' | 'rounds', label: string, value: number, steps: number[], format: (step: number) => string, apply: (next: number) => void) => <>
        <div className="lf-field">
            <label htmlFor={`${id}-${key}`}>{label}</label>
            <div className="lf-select-wrap">
                <select id={`${id}-${key}`} value={value} disabled={busy} onChange={event => apply(Number(event.target.value))}>
                    {withValue(steps, value).map(step => <option key={step} value={step}>{format(step)}</option>)}
                </select>
                <span aria-hidden="true">▾</span>
            </div>
        </div>
    </>;

    const footer = phase === 'ready' ? <button type="button" className="lf-primary" disabled={busy} onClick={() => send({ type: 'start' })}>
        <Icon name="play" />{t.start}
    </button> : phase === 'summary' ? <button type="button" className="lf-primary" disabled={busy} onClick={() => send({ type: 'finish' })}>
        <Icon name="check" />{t.finish}
    </button> : phase === 'work' ? <>
        <button type="button" className="lf-primary" disabled={busy} onClick={() => send({ type: paused ? 'resume' : 'pause' })}>
            <Icon name={paused ? 'play' : 'pause'} />{paused ? t.resume : t.pause}
        </button>
        <button type="button" className="lf-secondary" disabled={busy} onClick={() => send({ type: 'skip' })}>{t.skipRound}</button>
    </> : <>
        <button type="button" className="lf-primary" disabled={busy} onClick={() => send({ type: 'skip' })}>
            <Icon name="play" />{t.skipRest}
        </button>
        <button type="button" className="lf-secondary" disabled={busy} onClick={() => send({ type: paused ? 'resume' : 'pause' })}>{paused ? t.resume : t.pause}</button>
    </>;

    return <section className="lf-screen" lang={lang} dir={lang === 'ar' ? 'rtl' : 'ltr'} data-phase={phase} data-mode="interval">
        <header className="lf-top">
            <button className="lf-icon-button" type="button" aria-label={t.back} onClick={onExit}><Icon name="back" /></button>
            <div><span className="lf-context">{t.mode}</span></div>
            <span />
        </header>
        <div className="lf-progress" aria-label={roundsProgressLabel(lang, completed, rounds)}>
            <span>{roundsProgressLabel(lang, completed, rounds)}</span>
            <progress value={completed} max={Math.max(1, rounds)} aria-label={roundsProgressLabel(lang, completed, rounds)} />
        </div>
        <div className="lf-main">
            <div className="lf-phase-head">
                <div className="lf-phase" role="status"><span />{phaseLabel}</div>
                <div className="lf-title-line"><h1>{title}</h1></div>
                {phase !== 'summary' && <div className="lf-set-meta"><span>{roundLabel(lang, round, rounds)}</span></div>}
            </div>
            {view.error && <p className="lf-error" role="alert">{view.error}</p>}

            {phase === 'ready' && <>
                <div className="lf-card">
                    <div className="lf-card-heading"><span>{t.plan}</span><span>{t.totalTime} <bdi dir="ltr">{planTotal}</bdi></span></div>
                    <div className="lf-fields" data-kind="weighted">
                        {field('work', t.workField, workSeconds, WORK_STEPS, step => `${step} ${t.sec}`, next => plan({ workSeconds: next }))}
                        {field('rest', t.restField, restSeconds, REST_STEPS, step => `${step} ${t.sec}`, next => plan({ restSeconds: next }))}
                    </div>
                    {field('rounds', t.roundsField, rounds, ROUND_STEPS, step => roundOption(lang, step), next => plan({ rounds: next }))}
                    <div className="lf-actions">
                        <button type="button" className="lf-secondary" disabled={busy} aria-pressed={isTabata} onClick={() => plan(TABATA)}>{isTabata && <Icon name="check" size={16} />}{t.tabata} · <bdi dir="ltr">{t.tabataPlan}</bdi></button>
                    </div>
                </div>
            </>}

            {(phase === 'work' || phase === 'rest') && <>
                <Clock seconds={view.remainingSeconds} caption={phase === 'work' ? t.workClock : t.restClock} progress={view.remainingSeconds / Math.max(1, view.durationSeconds)} complete={view.remainingSeconds <= 0} />
                {paused && <p className="lf-note" role="status">{t.paused}</p>}
                {phase === 'rest' && <div className="lf-card lf-next">
                    <div className="lf-card-heading"><span>{t.next}</span></div>
                    <div className="lf-next-line"><strong>{round < rounds ? roundLabel(lang, round + 1, rounds) : t.lastRound}</strong></div>
                </div>}
            </>}

            {phase === 'summary' && view.summary.rounds === 0 && <p className="lf-note lf-final-note">{t.nothingRecorded}</p>}
            {phase === 'summary' && view.summary.rounds > 0 && <>
                <ul className="lf-metrics">
                    <li><span>{t.roundsDone}</span><bdi>{view.summary.rounds}</bdi></li>
                    <li><span>{t.total}</span><bdi dir="ltr">{clockText(view.summary.totalSeconds)}</bdi></li>
                    <li><span>{t.workTime}</span><bdi dir="ltr">{clockText(view.summary.workSeconds)}</bdi></li>
                    <li><span>{t.restTime}</span><bdi dir="ltr">{clockText(view.summary.restSeconds)}</bdi></li>
                </ul>
                {view.summary.skipped > 0 && <p className="lf-note">{t.skipped} · <bdi>{view.summary.skipped}</bdi></p>}
                {view.summary.perRound?.length ? <details className="lf-disclosure"><summary>{t.perRound}</summary><div>
                    <ul className="lf-plain-list">{view.summary.perRound.map(entry => <li key={entry.round}>
                        <span>{roundLabel(lang, entry.round, view.summary.rounds)}</span>
                        <bdi dir="ltr">{clockText(entry.workSeconds)} · {clockText(entry.restSeconds)}</bdi>
                    </li>)}</ul>
                </div></details> : null}
            </>}
        </div>
        <footer className="lf-footer"><div className="lf-footer-row">{footer}</div></footer>
    </section>;
}
