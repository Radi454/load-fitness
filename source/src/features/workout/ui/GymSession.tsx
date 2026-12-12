/* The in-progress workout screen, gym mode, Glacier Blue.
 *
 * One card answers three questions at a glance: which set am I on, what weight
 * and reps am I about to do, and what is the one thing to press now. The two
 * numbers are dropdown buttons that open the pickers, so a set is two taps and
 * one press. The press lives in a bar fixed at the bottom of the screen, inside
 * thumb reach, and it is the only primary action at any moment.
 *
 * The set's own clock is a count-up drawn from one reading of `now`: the screen
 * never counts and never writes a number. Rest is the same idea with a deadline,
 * drawn as a ring, so a locked tab lands on the same second.
 *
 * The bottom navigation is not drawn on this screen: a session is one job, and
 * the bar has to sit where the thumb is. */
import { useState } from 'react';
import { Sheet } from '../../../ui';
import { fmtClock } from '../../../lib/logic';
import { gt, gtFill } from './i18n';
import { commonReps, commonWeights, setText, trimNum } from './gym';
import { PickSheet } from './PickSheet';
import { SummarySheet } from './SummarySheet';
import { InfoSheet } from './InfoSheet';
import type { Exercise } from '../../../lib/types';
import type { GymActions, GymView } from './types';

/* The ring's geometry: one radius, one circumference, so the arc is a fraction
   of a number and not a set of magic offsets. */
const RING_R = 104;
const RING_C = 2 * Math.PI * RING_R;

/** mm:ss for the big clock, so the number never reflows as it crosses a minute
 *  and reads the way the reference does. */
function bigClock(sec: number): string {
    const s = Math.max(0, Math.floor(sec));
    const m = Math.floor(s / 60);
    return `${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

export function GymSession({ view: v, actions: a, figure, exercise, saved, error, summaryOpen }: {
    view: GymView;
    actions: GymActions;
    /** The exercise drawing, when the app has one for this movement. */
    figure?: React.ReactNode;
    /** The exercise itself, for the ⓘ sheet. */
    exercise?: Exercise | null;
    /** «تم حفظ المجموعة · تراجع», shown only after the write landed. */
    saved?: { text: string; undo: string } | null;
    /** «لم يتم الحفظ» when the store refused the set. */
    error?: string;
    summaryOpen: boolean;
}) {
    const lang = v.lang;
    const t = (k: string) => gt(lang, k);
    const [weightOpen, setWeightOpen] = useState(false);
    const [repsOpen, setRepsOpen] = useState(false);
    const [menuOpen, setMenuOpen] = useState(false);
    const [infoOpen, setInfoOpen] = useState(false);

    const words = { bw: t('bodyweight'), sec: t('secWord') };
    const seconds = v.exUnit === 'sec';
    const restLeft = v.clock && v.clock.mode === 'down' ? v.clock.value : 0;
    /* A rest is shown whenever its deadline is live, not only when the phase says
       so: if the two ever disagree, hiding the countdown would hide a rest that is
       actually running. */
    const resting = v.phase === 'rest' || v.phase === 'confirm' || (!!v.clock && v.clock.mode === 'down');
    const confirming = v.phase === 'confirm';
    const allDone = v.progress.total > 0 && v.progress.done >= v.progress.total;

    const elapsed = v.setClock.seconds;
    const clockOn = v.setClock.running;

    const weightText = v.draft.bodyweight ? t('bodyweight') : v.draft.weight === null ? '—' : trimNum(v.draft.weight);
    const weightUnit = v.draft.bodyweight || v.draft.weight === null ? '' : v.unit === 'kg' ? t('weightUnit') : 'lb';
    const repsText = v.draft.reps === null ? '—' : String(v.draft.reps);
    const lastText = v.last ? setText(v.last, v.unit, seconds, lang, words) : null;

    /* The set the rest is leading to. After a write the state has already moved on
       to it; while the numbers are still being confirmed it is this same set. */
    const currentRow = v.rows.find((r) => r.current) ?? null;
    const nextLine = currentRow
        ? `${currentRow.name} · ${gtFill(lang, 'setOf', { i: v.set.index, n: v.set.count })}`
        : null;

    const restTotal = Math.max(1, v.restSec);
    const restDone = Math.min(1, Math.max(0, 1 - restLeft / restTotal));

    /* Exactly one primary action, and it is the next step of the set. */
    const primary = ((): { label: string; onClick: () => void; disabled?: boolean; hook: string } | null => {
        if (confirming) {
            return { label: v.saving ? t('saving') : t('confirmSet'), onClick: a.onConfirmSet, disabled: v.saving, hook: 'confirm' };
        }
        if (resting) {
            /* Leaving the rest early is the same press in both modes: measured, it
               starts the next set's clock; fast, it puts the next set in front of
               the person ready to record. */
            return { label: t('startSet'), onClick: v.measured ? a.onStartSet : a.onSkipRest, hook: 'rest' };
        }
        if (allDone) return { label: t('finishSession'), onClick: a.onFinishSession, hook: 'finish' };
        if (v.phase === 'ready') {
            if (v.measured) {
                return { label: v.progress.done > 0 ? t('startNext') : t('startSet'), onClick: a.onStartSet, disabled: v.saving, hook: 'ready' };
            }
            return { label: v.saving ? t('saving') : t('logSet'), onClick: a.onLogSet, disabled: v.saving, hook: 'ready' };
        }
        if (v.measured) return { label: t('finishSet'), onClick: a.onFinishSet, disabled: v.saving, hook: 'work' };
        return { label: v.saving ? t('saving') : t('logSet'), onClick: a.onLogSet, disabled: v.saving, hook: 'work' };
    })();

    /* The two numbers, wherever the person is: on the set and on the rest that
       leads to the next one. Changing the weight during a rest is part of what a
       rest is for, so the row is not taken away with the clock. */
    const inputs = () => <div className="gb-gym-inputs">
        <button type="button" className="gb-gym-dd" onClick={() => setWeightOpen(true)}
            aria-label={`${t('weight')}: ${weightText}`}>
            <span className="gb-gym-dd-v" dir="ltr"><span data-gym="weight">{weightText}</span>
                {weightUnit ? <span className="gb-gym-dd-u">{weightUnit}</span> : null}</span>
            <span className="gb-chev" aria-hidden="true">⌄</span>
        </button>
        <button type="button" className="gb-gym-dd" onClick={() => setRepsOpen(true)}
            aria-label={`${seconds ? t('seconds') : t('reps')}: ${repsText}`}>
            <span className="gb-gym-dd-v" dir="ltr"><span data-gym="reps">{repsText}</span>
                <span className="gb-gym-dd-u">{seconds ? t('secWord') : t('repsUnit')}</span></span>
            <span className="gb-chev" aria-hidden="true">⌄</span>
        </button>
    </div>;

    return <>
        {/* The confirmation sits above the card. It used to float above the bar,
            where on the rest screen it landed on the weight and reps tiles: a
            message about the set must never cover the next set's controls. */}
        {saved ? <div className="gb-gym-toast" role="status">
            <p>{saved.text}</p>
            <span className="gb-gym-sep" aria-hidden="true">·</span>
            <button type="button" className="gb-gym-undo" onClick={a.onUndo}>{saved.undo}</button>
        </div> : null}

        <div className={`ld-card ld-session-main gb-gym${resting ? ' is-rest' : ''}${saved ? ' has-toast' : ''}`}>
            <div className="gb-gym-head">
                <button type="button" className="gb-gym-icon" onClick={() => setInfoOpen(true)} aria-label={t('howTo')}>
                    <span aria-hidden="true">ⓘ</span>
                </button>
                <div className="gb-gym-titles">
                    <h2 className={`gb-gym-name${resting ? '' : ' ld-session-exname'}`}>{resting ? t('restTitle') : v.exerciseName}</h2>
                    {resting
                        /* Which exercise the rest belongs to, in the same slot the set
                           screen names it: a rest with no name on it is a timer with
                           no context. */
                        ? <>
                            <div className="gb-gym-set ld-session-exname">{v.exerciseName}</div>
                            <div className="gb-gym-set ld-session-meta">
                                <span data-gym="set">{gtFill(lang, 'setOf', { i: v.set.index, n: v.set.count })}</span>
                                {' · '}
                                {t(v.set.kind === 'warmup' ? 'warmupSet' : 'workingSet')}
                            </div>
                        </>
                        : <div className="gb-gym-set ld-session-meta">
                            <span data-gym="set">{gtFill(lang, 'setOf', { i: v.set.index, n: v.set.count })}</span>
                            {' · '}
                            {t(v.set.kind === 'warmup' ? 'warmupSet' : 'workingSet')}
                        </div>}
                </div>
                <button type="button" className="gb-gym-icon" onClick={() => setMenuOpen(true)} aria-label={t('more')}>
                    <span aria-hidden="true">⋯</span>
                </button>
            </div>

            {error ? <p className="ld-gm-error" role="alert">{error}</p> : null}

            {resting ? <>
                <div className="gb-ring">
                    <svg viewBox="0 0 240 240" aria-hidden="true">
                        <circle className="gb-ring-track" cx="120" cy="120" r={RING_R} />
                        <circle className="gb-ring-fill" cx="120" cy="120" r={RING_R}
                            strokeDasharray={RING_C} strokeDashoffset={RING_C * (1 - restDone)} />
                    </svg>
                    <div className="gb-ring-v" dir="ltr" data-gym="rest-timer">{bigClock(restLeft)}</div>
                </div>

                <div className="gb-next">
                    <div className="gb-next-k">{t('next')}</div>
                    <div className="gb-next-v">{nextLine}</div>
                </div>

                {/* The way out of the rest sits with the rest, above the numbers:
                    nothing on this card may end up under the fixed bar. */}
                <button type="button" className="gb-rest-more" onClick={a.onSkipRest}>{t('skipRest')}</button>

                {confirming ? <p className="gb-gym-note">{t('confirmHint')}</p> : null}

                {/* The set that is coming up, with the numbers it will start
                    from: during a rest the person is looking at exactly this. */}
                {/* While the confirmation is up it takes the last-time line's room:
                    the numbers that are about to be used outrank the ones from
                    last week, and nothing may end up under the bar. */}
                {lastText && !saved
                    ? <button type="button" className="gb-gym-last" onClick={a.onPickLast} data-gym="last-time">
                        {t('lastTime')} <b>{lastText}</b>
                    </button>
                    : null}

                {inputs()}
            </> : <>
                {figure ? <div className="gb-gym-art">{figure}</div> : null}

                {/* The set timer is a setting, and it is off by default: with it
                    off the screen shows no clock and no pause at all, because a
                    control that does nothing is worse than no control. */}
                {v.measured ? <div className="gb-gym-clock">
                    <div className="gb-gym-time" dir="ltr" data-gym="timer">{bigClock(elapsed)}</div>
                    <div className="gb-gym-caption">{t('setTimer')}</div>
                    {clockOn ? <button type="button" className="gb-gym-pause"
                        onClick={v.setClock.paused ? a.onResume : a.onPause}>
                        {v.setClock.paused ? t('resume') : t('pause')}
                    </button> : null}
                </div> : null}

                {inputs()}

                {lastText
                    ? <button type="button" className="gb-gym-last" onClick={a.onPickLast} data-gym="last-time">
                        {t('lastTime')} <b>{lastText}</b>
                    </button>
                    : <div className="gb-gym-last is-empty">{t('firstTime')}</div>}
            </>}
        </div>

        <div className="gb-gym-space" aria-hidden="true" />

        {/* The bar steps out of the DOM while the summary is open, so the screen
            never holds two controls with the same name. */}
        {primary && !summaryOpen ? <div className="gb-gym-bar">
            <button type="button" className="gb-gym-primary ld-gm-primary" onClick={primary.onClick}
                disabled={primary.disabled} data-gym={allDone ? 'finish' : primary.hook}>
                {primary.label}
            </button>
            {resting && !confirming
                ? <button type="button" className="gb-gym-ghost" onClick={a.onExtendRest}>{t('add30')}</button>
                : null}
        </div> : null}

        <Sheet open={menuOpen} onClose={() => setMenuOpen(false)} title={t('setOptions')}>
            <button type="button" className="gb-menu-row" onClick={() => { setMenuOpen(false); a.onSwap(); }}>
                {t('swap')}
            </button>
            <button type="button" className="gb-menu-row" onClick={() => { setMenuOpen(false); a.onSkipExercise(); }}>
                {t('skipExercise')}
            </button>
            <button type="button" className="gb-menu-row is-strong" onClick={() => { setMenuOpen(false); a.onFinishSession(); }}>
                {t('finishSession')}
            </button>
        </Sheet>

        <InfoSheet open={infoOpen} ex={exercise ?? null} lang={lang} onClose={() => setInfoOpen(false)} />

        <PickSheet open={weightOpen} lang={lang} title={t('pickWeight')} values={commonWeights(v.unit)}
            value={v.draft.weight} unitLabel={v.unit === 'kg' ? t('weightUnit') : 'lb'}
            allowBodyweight={v.allowBodyweight} bodyweight={v.draft.bodyweight}
            onPick={(n) => a.onDraft({ weight: n, bodyweight: false })} onBodyweight={() => a.onDraft({ bodyweight: true })} onClose={() => setWeightOpen(false)} />
        <PickSheet open={repsOpen} lang={lang} title={t('pickReps')} values={commonReps(v.target)}
            value={v.draft.reps} integer
            onPick={(n) => a.onDraft({ reps: n })} onClose={() => setRepsOpen(false)} />

        <SummarySheet open={summaryOpen} view={v} onClose={a.onCloseSummary} onFinish={a.onConfirmFinish}
            onDiscard={a.onDiscard} onHistory={a.onHistory} />
    </>;
}
