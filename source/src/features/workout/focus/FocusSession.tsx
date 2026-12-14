import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { Lang, Unit } from '../../../lib/types';
import { arCount, clockText, focusCopy, progressLabel, setLabel, type FocusCopy } from './copy';
import type { FocusCommand, FocusReceipt, FocusSet, FocusSummary, FocusTarget, FocusView } from './types';

type Send = (command: FocusCommand) => void;
type Panel = 'technique' | 'plan' | 'rest' | 'shorten' | 'prefs' | 'swaps' | 'skip' | 'exit';
type IconName = 'back' | 'info' | 'list' | 'play' | 'pause' | 'check' | 'clock' | 'close' | 'sliders' | 'more';
const paths: Record<IconName, ReactNode> = {
    back: <path d="m14 6-6 6 6 6" />,
    info: <><circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-8h.01"/></>,
    list: <path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01" />,
    play: <path d="m9 5 11 7-11 7z" />,
    pause: <path d="M9 5v14m6-14v14" />,
    check: <path d="m5 12 4 4 10-10" />,
    clock: <><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></>,
    close: <path d="m6 6 12 12M18 6 6 18" />,
    sliders: <path d="M4 7h7m4 0h5M4 17h3m4 0h9M11 4v6M7 14v6" />,
    more: <path d="M5 12h.01m7 0h.01m7 0h.01" />,
};
function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
    return <svg className={'lf-icon lf-icon-' + name} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>;
}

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

function Modal({ title, closeLabel, onClose, children }: { title: string; closeLabel: string; onClose: () => void; children: ReactNode }) {
    const id = useId();
    const el = useRef<HTMLDialogElement>(null);
    useLayoutEffect(() => {
        const dialog = el.current;
        if (!dialog) return;
        dialog.showModal();
        return () => { dialog.close(); };
    }, []);
    return <dialog ref={el} className="lf-dialog" aria-labelledby={id} onCancel={e => { e.preventDefault(); onClose(); }}>
        <div className="lf-dialog-head"><h2 id={id}>{title}</h2><button type="button" className="lf-icon-button" aria-label={closeLabel} onClick={onClose} autoFocus><Icon name="close" /></button></div>
        <div className="lf-dialog-body">{children}</div>
    </dialog>;
}

const integerSteps = (count: number, step = 1, start = 1) => Array.from({ length: count }, (_, index) => (start + index) * step);
const WEIGHT_STEPS = { kg: integerSteps(41, 2.5, 0), lb: integerSteps(46, 5, 0) };
const REP_STEPS = integerSteps(30);
const TIME_STEPS = integerSteps(12, 5);
const REST_STEPS = [0, 15, 30, 45, 60, 75, 90, 105, 120, 150, 180, 240, 300];

function ValueField({ label, value, unit, choices, min, max, decimal, disabled, t, onChange }: {
    label: string; value: number; unit?: string; choices: readonly number[]; min: number; max: number;
    decimal?: boolean; disabled?: boolean; t: FocusCopy; onChange: (value: number) => void;
}) {
    const id = useId();
    const [raw, setRaw] = useState<string | null>(null);
    const options = Array.from(new Set([value, ...choices])).sort((a, b) => a - b);
    const normalized = raw?.replace(/[٠-٩۰-۹]/g, digit => String(digit.charCodeAt(0) & 15)).replace(/[٫,]/g, '.').trim() ?? '';
    const n = Number(normalized);
    const valid = /^\d+(?:\.\d{1,3})?$/.test(normalized) && n >= min && n <= max && (decimal || Number.isInteger(n));
    function apply() { if (valid && !disabled) { onChange(n); setRaw(null); } }
    return <div className="lf-field">
        <label htmlFor={id}>{label}</label>
        {raw === null ? <div className="lf-select-wrap">
            <select id={id} dir="ltr" value={value} disabled={disabled} onChange={e => {
                if (e.target.value === 'custom') setRaw(String(value));
                else onChange(Number(e.target.value));
            }}>
                {options.map(option => <option key={option} value={option}>{option}{unit ? ` ${unit}` : ''}</option>)}
                <option value="custom">{t.custom}</option>
            </select><span aria-hidden="true">⌄</span>
        </div> : <div className="lf-custom">
            <input type="text" id={id} dir="ltr" inputMode={decimal ? 'decimal' : 'numeric'} value={raw} aria-invalid={!valid} autoFocus disabled={disabled} onChange={e => setRaw(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') apply(); }} />
            <div className="lf-actions"><button type="button" disabled={disabled || !valid} onClick={apply}>{t.apply}</button><button type="button" onClick={() => setRaw(null)}>{t.cancel}</button></div>
        </div>}
    </div>;
}

function TargetEditor({ set, unit, t, disabled, onChange }: { set: FocusSet; unit: Unit; t: FocusCopy; disabled?: boolean; onChange: (target: FocusTarget) => void }) {
    const target = set.target;
    return <div className="lf-fields" data-kind={target.kind}>
        {target.kind === 'weighted' && <ValueField label={t.weight} unit={t[unit]} value={target.weight} choices={WEIGHT_STEPS[unit]} min={0} max={2000} decimal disabled={disabled} t={t} onChange={weight => onChange({ ...target, weight })} />}
        {target.kind === 'timed' ? <ValueField label={t.duration} unit={t.sec} value={target.seconds} choices={TIME_STEPS} min={1} max={3600} disabled={disabled} t={t} onChange={seconds => onChange({ ...target, seconds })} />
            : <ValueField label={t.reps} value={target.reps} choices={REP_STEPS} min={1} max={1000} disabled={disabled} t={t} onChange={reps => onChange({ ...target, reps })} />}
    </div>;
}

function SetMeta({ set, lang, t }: { set: FocusSet; lang: Lang; t: FocusCopy }) {
    return <div className="lf-set-meta"><span className="lf-set-tag" data-warmup={set.warmup || undefined}>{set.warmup ? t.warmup : t.workSet}</span><span>{setLabel(lang, set.number, set.total)}</span></div>;
}

function TargetText({ target, unit, t }: { target: FocusTarget; unit: Unit; t: FocusCopy }) {
    if (target.kind === 'weighted') return <span className="lf-target-text" dir="ltr"><bdi dir="ltr">{target.weight} <bdi>{t[unit]}</bdi></bdi><span>×</span><bdi>{target.reps}</bdi></span>;
    if (target.kind === 'timed') return <span className="lf-target-text" dir="ltr"><bdi>{target.seconds}</bdi><bdi>{t.sec}</bdi></span>;
    return <span className="lf-target-text"><span>{t.body}</span><span>·</span><bdi>{target.reps}</bdi></span>;
}

function Receipt({ data, unit, t, busy, undo }: { data?: FocusReceipt | null; unit: Unit; t: FocusCopy; busy?: boolean; undo: () => void }) {
    if (!data) return null;
    return <div className="lf-receipt"><span role="status"><Icon name="check" size={16}/>{t.setSaved} <TargetText target={data.target} unit={unit} t={t} /></span>
        {data.canUndo && <button type="button" className="lf-link" disabled={busy} onClick={undo}>{t.undo}</button>}</div>;
}

function Technique({ data, t }: { data: FocusView['technique']; t: FocusCopy }) {
    if (!data) return null;
    return <>
        {data.stills?.length ? <div className="lf-stills">{data.stills.map((still, index) => <figure key={`${index}-${still.src}`}><img src={still.src} alt={still.alt} />{still.caption && <figcaption>{still.caption}</figcaption>}</figure>)}</div> : <p className="lf-note">{t.noStills}</p>}
        <h3>{t.technique}</h3><ol className="lf-technique-list">{data.steps.map((step, index) => <li key={index}>{step}</li>)}</ol>
        {(data.muscles || data.mistakes.length > 0) && <details className="lf-disclosure"><summary>{t.details}</summary><div>
            {data.muscles && <p><strong>{t.muscles}:</strong> {data.muscles}</p>}
            {data.mistakes.length > 0 && <><h3>{t.mistakes}</h3><ul className="lf-technique-list">{data.mistakes.map((step, index) => <li key={index}>{step}</li>)}</ul></>}
        </div></details>}
    </>;
}

function Summary({ data, lang, unit, t }: { data: FocusSummary; lang: Lang; unit: Unit; t: FocusCopy }) {
    const metrics = [['exercises', t.exercises, data.exercises], ['workSets', t.workSets, data.workSets], ['warmupSets', t.warmups, data.warmupSets], ['skipped', t.skipped, data.skipped]] as const;
    const splits = [[t.workTime, data.workSeconds], [t.restTime, data.restSeconds]] as const;
    return <>
        <ul className="lf-metrics">{metrics.map(([kind, label, value]) => {
            const { numeral, text } = lang === 'ar' ? arCount(kind, value) : { numeral: value, text: label };
            return <li key={kind}>
                {numeral == null ? <strong>{text}</strong> : <><bdi>{numeral}</bdi><span>{text}</span></>}
            </li>;
        })}</ul>
        <section className="lf-card lf-breakdown" aria-label={t.timeSplit}>{splits.map(([label, value]) => value !== undefined && <div key={label}><span>{label}</span><b dir="ltr">{clockText(value)}</b></div>)}</section>
        <details className="lf-disclosure"><summary>{t.logged}</summary><div>{data.sets.length === 0 ? <p>{t.noSets}</p> : <ul className="lf-plain-list">
            {data.sets.map(set => <li key={set.id}><span>{set.exercise}<small>{set.warmup ? t.warmup : t.workSet}</small></span><TargetText target={set.target} unit={unit} t={t} /></li>)}
        </ul>}</div></details>
        <details className="lf-disclosure"><summary>{t.records}</summary><div>{data.records.length === 0 ? <p>{t.noRecords}</p> : <ul className="lf-plain-list">
            {data.records.map(record => <li key={record.id}><span>{record.exercise}</span><bdi>{record.detail}</bdi></li>)}
        </ul>}</div></details>
    </>;
}

/** Controlled by the host. A render never creates a timer, writes a set or selects the next phase.
 *  Leaving is the host's own callback, not a command: `onExit` runs straight from the press, so the
 *  exit never depends on a command reaching the host through a dialog. */
export function FocusSession({ view, send, onExit }: { view: FocusView; send: Send; onExit: () => void }) {
    const { lang, unit, phase, busy, progress } = view;
    const t = focusCopy(lang);
    const [panel, setPanel] = useState<Panel | null>(null);
    const [rowId, setRowId] = useState<string | null>(null);
    const [editNext, setEditNext] = useState(false);
    const [editWork, setEditWork] = useState(false);
    const [restSec, setRestSec] = useState(60);
    const [makeDefault, setMakeDefault] = useState(false);
    const [minutes, setMinutes] = useState(15);
    const [requestedPreview, setRequestedPreview] = useState(false);
    const set = phase === 'ready' || phase === 'work' ? view.set : phase === 'rest' ? view.next : undefined;
    /* «الحصة خلصت» is a claim, and a summary opened in the middle of a session cannot
       make it: with sets still to do the summary is what it is, a look at the session. */
    const allLogged = progress.total > 0 && progress.completed >= progress.total;
    const title = phase === 'summary' ? (allLogged ? t.complete : t.summaryNow) : phase === 'rest' ? t.rest : view.set.name;
    const edit = (target: FocusTarget) => { if (set) send({ type: 'editTarget', setId: set.id, target }); };
    const openPlan = () => { setRowId(null); setPanel('plan'); };
    const close = () => {
        if (panel === 'swaps') send({ type: 'closeSwaps' });
        if (panel === 'shorten') send({ type: 'clearShortening' });
        setPanel(null);
    };
    const openShortening = () => { send({ type: 'clearShortening' }); setRequestedPreview(false); setPanel('shorten'); };
    const isLog = phase === 'work' || (phase === 'ready' && view.primary === 'log');
    const restDone = phase === 'rest' && view.remainingSeconds <= 0;
    const activeRow = view.plan.find(row => row.id === rowId);
    const planStatus = { current: t.planCurrent, next: t.planNext, done: t.planDone, skipped: t.planSkipped };
    const modalTitle = panel === 'exit' ? t.exitQuestion : panel === 'technique' ? t.info : panel === 'prefs' ? t.moreOptions : panel === 'rest' ? t.restEdit : panel === 'shorten' ? t.shorten : panel === 'skip' ? t.skipQuestion : panel === 'swaps' ? t.chooseSwap : t.plan;
    const preview = requestedPreview ? view.shortening : undefined;
    return <section className="lf-screen" lang={lang} dir={lang === 'ar' ? 'rtl' : 'ltr'} data-phase={phase}>
        <header className="lf-top">
            <button className="lf-icon-button" type="button" aria-label={t.back} disabled={busy} onClick={() => progress.completed > 0 ? setPanel('exit') : onExit()}><Icon name="back" /></button>
            <div><span className="lf-context">{t.focus}</span><span className="lf-session-title">{view.title}</span></div>
            {phase === 'summary' ? <span /> : <button className="lf-icon-button" type="button" aria-label={t.plan} onClick={openPlan}><Icon name="list" /></button>}
        </header>
        <div className="lf-progress" aria-label={progressLabel(lang, progress.completed, progress.total)}>
            <span>{progressLabel(lang, progress.completed, progress.total)}</span>
            <progress value={progress.completed} max={Math.max(1, progress.total)} aria-label={progressLabel(lang, progress.completed, progress.total)} />
        </div>
        <div className="lf-main">
            <div className="lf-phase-head">
                <div className="lf-phase" role="status"><span />{phase === 'rest' ? (restDone ? t.restOver : t.rest) : t[phase]}</div>
                <div className="lf-title-line"><h1>{title}</h1>{view.technique && set && phase !== 'rest' && <button type="button" className="lf-icon-button" onClick={() => setPanel('technique')} aria-label={t.info}><Icon name="info" /></button>}</div>
                {(phase === 'ready' || phase === 'work') && <SetMeta set={view.set} lang={lang} t={t} />}
            </div>

            {phase === 'ready' && <>
                {view.set.target.kind === 'timed' && <Clock seconds={view.set.target.seconds} caption={t.readyClock} />}
                <div className="lf-card lf-input-card">
                    <TargetEditor key={view.set.id} set={view.set} unit={unit} t={t} disabled={busy} onChange={edit} />
                    {view.previous?.kind === view.set.target.kind ? <button className="lf-last" type="button" disabled={busy} onClick={() => { if (view.previous) edit(view.previous); }}>
                        <span>{t.last}<TargetText target={view.previous} unit={unit} t={t} /></span><b>{t.useLast}</b>
                    </button> : view.usingDefaults ? <p className="lf-note">{t.defaults}</p> : null}
                </div>
                <Receipt data={view.receipt} unit={unit} t={t} busy={busy} undo={() => send({ type: 'undo' })}/>
            </>}
            {phase === 'work' && <>
                <Clock seconds={view.elapsedSeconds} caption={view.paused ? t.paused : t.workClock} progress={view.set.target.kind === 'timed' ? view.elapsedSeconds / view.set.target.seconds : 1} />
                <button type="button" className="lf-pause" disabled={busy} onClick={() => send({ type: view.paused ? 'resume' : 'pause' })}><Icon name={view.paused ? 'play' : 'pause'} size={18}/>{view.paused ? t.resume : t.pause}</button>
                <div className="lf-card lf-work-target"><span>{view.set.target.kind === 'timed' ? t.duration : view.set.target.kind === 'bodyweight' ? t.reps : `${t.weight} / ${t.reps}`}</span><TargetText target={view.set.target} unit={unit} t={t}/><button type="button" className="lf-link" disabled={busy} aria-expanded={editWork} onClick={() => setEditWork(value => !value)}>{editWork ? t.close : t.edit}</button></div>
                {editWork && <div className="lf-card"><TargetEditor key={view.set.id} set={view.set} unit={unit} t={t} disabled={busy} onChange={edit} /></div>}
                {view.set.target.kind !== 'timed' && <details className="lf-disclosure lf-effort"><summary>{t.effort}{view.rir != null && <bdi>RIR {view.rir}</bdi>}</summary><div>
                    <p>{t.rirHelp}</p><div className="lf-rir" aria-label={t.rir}>{[0, 1, 2, 3, 4, 5].map(value => <button key={value} type="button" disabled={busy} aria-pressed={view.rir === value} onClick={() => send({ type: 'rir', value })}>{value}</button>)}
                        <button type="button" disabled={busy || view.rir == null} onClick={() => send({ type: 'rir', value: null })}>{t.clear}</button>
                    </div>
                </div></details>}
            </>}
            {phase === 'rest' && <>
                <Clock seconds={view.remainingSeconds} caption={t.restClock} progress={view.durationSeconds > 0 ? view.remainingSeconds / view.durationSeconds : 0} complete={restDone} />
                <div className="lf-actions lf-rest-actions">
                    <button type="button" disabled={busy} onClick={() => send({ type: 'extendRest' })}><span className="lf-target-text" dir="ltr"><bdi dir="ltr">+30</bdi><bdi>{t.sec}</bdi></span></button>
                    <button type="button" disabled={busy} onClick={() => { setRestSec(view.remainingSeconds); setMakeDefault(false); setPanel('rest'); }}><Icon name="sliders" size={17}/>{t.restEdit}</button>
                </div>
                {view.next ? <section className="lf-card lf-next">
                    <div className="lf-card-heading"><span>{t.next}</span><button type="button" className="lf-link" disabled={busy} aria-expanded={editNext} onClick={() => setEditNext(value => !value)}>{editNext ? t.close : t.edit}</button></div>
                    <div className="lf-next-line"><div className="lf-next-exercise"><h2>{view.next.name}</h2>{view.technique && <button type="button" className="lf-icon-button" onClick={() => setPanel('technique')} aria-label={t.info}><Icon name="info" /></button>}</div><TargetText target={view.next.target} unit={unit} t={t} /></div>
                    <SetMeta set={view.next} lang={lang} t={t} />
                    {editNext && <TargetEditor key={view.next.id} set={view.next} unit={unit} t={t} disabled={busy} onChange={edit}/>}</section>
                    : <p className="lf-note lf-final-note">{t.finalRest}</p>}
                <Receipt data={view.receipt} unit={unit} t={t} busy={busy} undo={() => send({ type: 'undo' })}/>
            </>}
            {phase === 'summary' && <>
                <Clock seconds={view.summary.totalSeconds} caption={t.doneClock} progress={1} complete />
                <Summary data={view.summary} lang={lang} unit={unit} t={t} />
            </>}
        </div>
        <footer className="lf-footer">
            {view.error && <p className="lf-error" role="alert">{view.error}</p>}
            <div className="lf-footer-row">{phase === 'summary' && <button type="button" className="lf-secondary" onClick={() => send({ type: 'closeSummary' })}>{t.backToSet}</button>}<button type="button" className="lf-primary" disabled={busy} onClick={() => {
                if (isLog) { setEditWork(false); send({ type: 'log' }); }
                else if (phase === 'ready') send({ type: 'start' });
                else if (phase === 'rest') { setEditNext(false); send({ type: 'skipRest' }); }
                else send({ type: 'finish' });
            }}>
                <Icon name={(!isLog && phase === 'ready') || phase === 'rest' ? 'play' : 'check'}/>
                {isLog ? (busy ? t.saving : t.log) : phase === 'ready' ? t.start : phase === 'rest' ? (restDone ? view.next ? t.nextSet : t.seeSummary : t.skipRest) : t.finish}
            </button>{view.prefs && phase !== 'summary' && <button type="button" className="lf-icon-button lf-more" onClick={() => setPanel('prefs')} aria-label={t.moreOptions}><Icon name="more"/></button>}</div>
        </footer>

        {panel && <Modal title={modalTitle} closeLabel={t.close} onClose={close}>
            {panel === 'technique' && <Technique data={view.technique} t={t} />}
            {panel === 'exit' && <>
                <p>{t.exitNote}</p>
                <div className="lf-actions"><button type="button" onClick={close}>{t.stay}</button><button type="button" onClick={() => { setPanel(null); onExit(); }}>{t.back}</button></div>
            </>}
            {panel === 'plan' && <>
                <ul className="lf-plan">{view.plan.map((row, index) => <li key={row.id} className="lf-card" data-status={row.status}>
                    <div className="lf-plan-head"><span className="lf-plan-number">{index + 1}</span><div><strong>{row.name}</strong><small>{planStatus[row.status]} · {progressLabel(lang, row.completed, row.total)}</small></div></div>
                    {(row.canAdvance || row.canSwap || row.canSkip) && <div className="lf-actions">
                        {row.canAdvance && <button type="button" disabled={busy} onClick={() => send({ type: 'advance', rowId: row.id })}>{t.advance}</button>}
                        {row.canSwap && <button type="button" disabled={busy} onClick={() => { setRowId(row.id); send({ type: 'openSwaps', rowId: row.id }); setPanel('swaps'); }}>{t.swap}</button>}
                        {row.canSkip && <button type="button" disabled={busy} onClick={() => { setRowId(row.id); setPanel('skip'); }}>{t.skip}</button>}
                    </div>}
                </li>)}</ul>
                <button type="button" className="lf-secondary" disabled={busy} onClick={openShortening}>{t.shorten}</button>
                {/* The summary over a session that is still running: a look at where
                    the person is, closed by «رجوع للمجموعة» onto the same set. */}
                <button type="button" className="lf-secondary" disabled={busy} onClick={() => { setPanel(null); send({ type: 'openSummary' }); }}>{t.summaryNow}</button>
            </>}
            {panel === 'swaps' && activeRow && <>
                <p className="lf-note">{activeRow.name}</p>
                {view.swaps?.rowId === activeRow.id && (view.swaps.choices.length ? <ul className="lf-swap-list">{view.swaps.choices.map(choice => <li key={choice.id}><button type="button" disabled={busy || !activeRow.canSwap} onClick={() => send({ type: 'swap', rowId: activeRow.id, exerciseId: choice.id })}><strong>{choice.name}</strong><small>{choice.equipment}</small></button></li>)}</ul> : <p>{t.noSwaps}</p>)}
                <button type="button" className="lf-secondary" onClick={() => { send({ type: 'closeSwaps' }); openPlan(); }}>{t.plan}</button>
            </>}
            {panel === 'skip' && activeRow && <>
                <h3>{activeRow.name}</h3><p>{t.skipNote}</p>
                <div className="lf-actions"><button type="button" className="lf-secondary" onClick={openPlan}>{t.cancel}</button><button type="button" className="lf-secondary" disabled={busy || !activeRow.canSkip} onClick={() => { send({ type: 'skipExercise', rowId: activeRow.id }); openPlan(); }}>{t.skip}</button></div>
            </>}
            {panel === 'shorten' && <>
                <p>{t.shortenNote}</p>
                {!preview ? <><ValueField label={t.minutesLeft} value={minutes} unit={t.min} choices={[5, 10, 15, 20, 25, 30, 45, 60]} min={1} max={240} t={t} onChange={value => { setMinutes(value); setRequestedPreview(false); }} />
                    <button type="button" className="lf-secondary" disabled={busy} onClick={() => { setRequestedPreview(true); send({ type: 'previewShortening', minutes }); }}>{t.review}</button></>
                    : <><p><strong>{t.estimate}:</strong> <bdi>{preview.estimatedMinutes} {t.min}</bdi></p>
                        {preview.changes.length ? <ul className="lf-changes">{preview.changes.map(change => <li key={change.id} className="lf-card"><strong>{change.name}</strong><div><del>{change.before}</del><span aria-hidden="true">→</span><b>{change.after}</b></div></li>)}</ul> : <p>{t.noChanges}</p>}
                        <div className="lf-actions"><button type="button" onClick={() => { send({ type: 'clearShortening' }); setRequestedPreview(false); }}>{t.changeTime}</button><button type="button" disabled={busy || !preview.changes.length} onClick={() => { send({ type: 'applyShortening', id: preview.id }); setPanel(null); }}>{t.applyChanges}</button></div></>}
            </>}
            {panel === 'rest' && phase === 'rest' && <>
                <ValueField label={t.duration} unit={t.sec} value={restSec} choices={REST_STEPS} min={0} max={3600} t={t} onChange={setRestSec} />
                <p>{t.currentRestOnly}</p>
                {view.restDefaultEditable && <label className="lf-toggle"><span>{t.makeDefault}</span><input type="checkbox" checked={makeDefault} onChange={e => setMakeDefault(e.target.checked)} /></label>}
                <button type="button" className="lf-secondary" disabled={busy} onClick={() => { send({ type: 'editRest', seconds: restSec, makeDefault }); setPanel(null); }}>{t.apply}</button>
            </>}
            {panel === 'prefs' && view.prefs && <div className="lf-prefs">
                {(['sound', 'vibration', 'keepAwake'] as const).map((key, index) => {
                    const enabled = key === 'sound' || (key === 'vibration' ? view.prefs?.supportsVibration : view.prefs?.supportsKeepAwake);
                    return enabled && <label className="lf-toggle" key={key}><span>{[t.audio, t.vibrate, t.awake][index]}</span><input type="checkbox" checked={view.prefs?.[key]} disabled={busy} onChange={e => send({ type: 'preference', key, value: e.target.checked })}/></label>;
                })}
            </div>}
            {view.error && <p className="lf-error" role="alert">{view.error}</p>}
        </Modal>}
    </section>;
}
