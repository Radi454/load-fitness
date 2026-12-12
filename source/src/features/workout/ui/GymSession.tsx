/* The in-progress workout screen, gym mode.
 *
 * One card answers three questions at a glance: which set am I on, what weight
 * and reps am I about to do, and what is the one thing to press now. The two
 * numbers are pickers with the common values plus a custom entry, so a set is
 * two taps and one press. The press lives in a bar at the bottom of the screen,
 * inside thumb reach, and it is the only primary action on the screen at any
 * moment: start, finish, confirm, or start the next set once the rest is over.
 *
 * Every time on this screen is derived from a stamp the state lane keeps. The
 * component ticks its own render; it never counts and never writes. */
import { useState } from 'react';
import { Btn, Card } from '../../../ui';
import { fmtClock, fmtDuration } from '../../../lib/logic';
import { gt, gtFill } from './i18n';
import { commonReps, commonWeights, setText, trimNum } from './gym';
import { PickSheet } from './PickSheet';
import { SummarySheet } from './SummarySheet';
import type { GymActions, GymView } from './types';

export function GymSession({ view: v, actions: a, figure, flash, error, summaryOpen }: {
    view: GymView;
    actions: GymActions;
    /** The exercise drawing, when the app has one for this movement. */
    figure?: React.ReactNode;
    /** «تم حفظ المجموعة.» shown only after the write landed. */
    flash?: string;
    /** «لم يتم الحفظ» when the store refused the set. */
    error?: string;
    summaryOpen: boolean;
}) {
    const lang = v.lang;
    const t = (k: string) => gt(lang, k);
    const [weightOpen, setWeightOpen] = useState(false);
    const [repsOpen, setRepsOpen] = useState(false);

    const words = { bw: t('bodyweight'), sec: t('secWord') };
    const seconds = v.exUnit === 'sec';
    const restLeft = v.clock && v.clock.mode === 'down' ? v.clock.value : 0;
    /* A rest is shown whenever its deadline is live, not only when the phase says
       'rest': if the two ever disagree, hiding the countdown would hide a rest
       that is actually running. */
    const resting = v.phase === 'rest' || (!!v.clock && v.clock.mode === 'down');
    const restOver = v.phase === 'rest' && !!v.clock && v.clock.expired;
    /* Fast path, rest over, session not finished. There is no set to start here:
       the next action is the set itself, so the person belongs back in ready, with
       the values they are about to record already on screen and one press left.
       Measured mode is untouched: there the rest ending does start the next set. */
    const fastRestDone = !v.measured && restOver && !v.isLastSet;
    const editing = v.phase === 'ready' || v.phase === 'work' || v.phase === 'confirm' || fastRestDone;

    const sourceLabel = v.draft.source === 'draft' ? 'fromDraft'
        : v.draft.source === 'lastSet' ? 'fromSession'
        : v.draft.source === 'lastSession' ? 'fromLast'
        : 'fromSettings';

    /* Exactly one primary action, and it is the next step of the set. */
    const allDone = v.progress.total > 0 && v.progress.done >= v.progress.total;
    const primary = ((): { label: string; onClick: () => void; disabled?: boolean } | null => {
        /* Every set recorded: what is left is finishing the session. */
        if (allDone) return { label: t('finishSession'), onClick: a.onFinishSession, disabled: v.saving };
        if (v.phase === 'ready') {
            /* Measured: after the first set the press starts the next one, which is
               what the person is told. Fast: the press records the set, so it keeps
               saying so. */
            if (v.measured) {
                return { label: v.progress.done > 0 ? t('startNext') : t('startSet'), onClick: a.onStartSet, disabled: v.saving };
            }
            return { label: v.saving ? t('saving') : t('logSet'), onClick: a.onLogSet, disabled: v.saving };
        }
        if (v.phase === 'work') {
            return v.measured
                ? { label: t('finishSet'), onClick: a.onFinishSet, disabled: v.saving }
                : { label: v.saving ? t('saving') : t('logSet'), onClick: a.onLogSet, disabled: v.saving };
        }
        if (v.phase === 'confirm') {
            return { label: v.saving ? t('saving') : t('confirmSet'), onClick: a.onConfirmSet, disabled: v.saving };
        }
        if (!restOver) return null;
        /* Fast: the rest is over and the session is not finished, so the next
           action is the set, not a way out of the rest. */
        if (fastRestDone) return { label: v.saving ? t('saving') : t('logSet'), onClick: a.onLogSet, disabled: v.saving };
        return v.isLastSet
            ? { label: t('finishSession'), onClick: a.onFinishSession }
            : { label: t('startNext'), onClick: v.measured ? a.onStartSet : a.onSkipRest };
    })();

    return <>
        <Card className="ld-session-top">
            <div className="ld-session-bar">
                <div>
                    <div className="ld-kicker">{t('sessionTime')}</div>
                    <div className="ld-timer-sm" dir="ltr">{fmtDuration(v.sessionMs)}</div>
                </div>
                <div className="ld-session-right">
                    <div className="ld-kicker"><span dir="ltr">{v.progress.workDone}/{v.progress.workTotal}</span> {t('setsDone')}{v.progress.warmDone ? ` · ${v.progress.warmDone} ${t('warmupSet')}` : ''}</div>
                    <div className="ld-progress"><div className="ld-progress-fill" style={{ width: `${v.progress.total ? (v.progress.done / v.progress.total) * 100 : 0}%` }} /></div>
                </div>
            </div>
        </Card>

        {flash ? <p className="ld-msg" role="status">{flash}</p> : null}
        {error ? <p className="ld-gm-error" role="alert">{error}</p> : null}

        <Card className="ld-session-main">
            <div className="ld-session-exname">{v.exerciseName}</div>
            <div className="ld-session-meta">
                {v.groupLabel} · <span data-gym="set">{gtFill(lang, 'setOf', { i: v.set.index, n: v.set.count })}</span> · {t(v.set.kind === 'warmup' ? 'warmupSet' : 'workingSet')}
            </div>

            {figure ? <div className="ld-fig-hero">{figure}</div> : null}

            <div className="ld-gm-last">
                {v.last ? <>
                    <span className="ld-gm-last-t">{t('lastTime')}: <b>{setText(v.last, v.unit, seconds, lang, words)}</b></span>
                    <Btn size="sm" onClick={a.onPickLast} ariaLabel={t('useLast')}><span data-gym="last-time">{setText(v.last, v.unit, seconds, lang, words)}</span></Btn>
                </> : <span className="ld-gm-last-t">{t('firstTime')}</span>}
            </div>

            <div className="ld-gm-picks">
                <button type="button" className={`ld-gm-pick${v.draft.bodyweight ? ' is-bw' : ''}`}
                    onClick={() => setWeightOpen(true)} disabled={!editing}
                    aria-label={`${t('weight')}: ${v.draft.bodyweight ? t('bodyweight') : v.draft.weight === null ? '—' : trimNum(v.draft.weight)}`}>
                    <span className="ld-gm-pick-k">{t('weight')}</span>
                    <span className="ld-gm-pick-v" dir="ltr"><span data-gym="weight">
                        {v.draft.bodyweight ? t('bodyweight') : v.draft.weight === null ? '—' : trimNum(v.draft.weight)}
                        {!v.draft.bodyweight && v.draft.weight !== null ? <span className="ld-gm-pick-u">{v.unit === 'kg' ? t('weightUnit') : 'lb'}</span> : null}
                    </span></span>
                </button>
                <button type="button" className="ld-gm-pick"
                    onClick={() => setRepsOpen(true)} disabled={!editing}
                    aria-label={`${seconds ? t('seconds') : t('reps')}: ${v.draft.reps === null ? '—' : v.draft.reps}`}>
                    <span className="ld-gm-pick-k">{seconds ? t('seconds') : t('reps')}</span>
                    <span className="ld-gm-pick-v" dir="ltr"><span data-gym="reps">
                        {v.draft.reps === null ? '—' : v.draft.reps}
                        {seconds ? <span className="ld-gm-pick-u">{t('secWord')}</span> : null}
                    </span></span>
                </button>
            </div>
            <div className="ld-gm-src">{t(sourceLabel)}</div>

            {v.phase === 'work' && v.clock ? <div className="ld-gm-clock">
                <div className="ld-kicker">{t('setTimer')}</div>
                <div className="ld-timer" dir="ltr" data-gym="timer">{fmtClock(v.clock.value)}</div>
                <div className="ld-phase-actions">
                    {v.paused
                        ? <Btn size="lg" onClick={a.onResume}>{t('resume')}</Btn>
                        : <Btn size="lg" onClick={a.onPause}>{t('pause')}</Btn>}
                </div>
            </div> : null}

            {v.phase === 'confirm' ? <div className="ld-gm-clock">
                <div className="ld-kicker">{t('resting')}</div>
                {/* rest-timer, not rest: the bar's button carries the phase value
                    data-gym="rest" when a rest is running, and two elements with
                    one value is a locator that resolves to two. The countdown is
                    the thing a test reads by time, so it gets its own name. */}
                <div className="ld-timer" dir="ltr" data-gym="rest-timer">{fmtClock(restLeft)}</div>
                <p className="ld-note-fine">{t('confirmHint')}</p>
                <div className="ld-phase-actions">
                    <Btn size="lg" onClick={a.onExtendRest}>{t('add30')}</Btn>
                    <Btn size="lg" variant="ghost" onClick={a.onSkipRest}>{t('skipRest')}</Btn>
                </div>
            </div> : null}

            {v.phase === 'rest' || (resting && v.phase !== 'confirm') ? <div className="ld-gm-clock">
                <div className="ld-kicker">{restOver ? t('restOver') : t('resting')}</div>
                <div className={`ld-timer${restOver ? ' is-done' : ''}`} dir="ltr" data-gym="rest-timer">{fmtClock(restLeft)}</div>
                <div className="ld-phase-actions">
                    <Btn size="lg" onClick={a.onExtendRest}>{t('add30')}</Btn>
                    <Btn size="lg" variant="ghost" onClick={a.onSkipRest}>{t('skipRest')}</Btn>
                </div>
            </div> : null}

            {v.phase === 'ready' && v.nextName ? <div className="ld-gm-next">{gtFill(lang, 'nextUp', { name: v.nextName })}</div> : null}

            <div className="ld-gm-secondary">
                <Btn size="sm" variant="ghost" onClick={a.onUndo} disabled={!v.canUndo || v.saving}>{t('undoLast')}</Btn>
                <Btn size="sm" variant="ghost" onClick={a.onSwap}>{t('swap')}</Btn>
                <Btn size="sm" variant="ghost" onClick={a.onInfo}>{t('howTo')}</Btn>
            </div>

            {/* The summary sheet carries its own Finish session; while it is open the
                bar steps out of the DOM so the screen never holds two controls with
                that name. */}
            {primary && !summaryOpen ? <div className="ld-gm-bar">
                <button type="button" className="ld-gm-primary" onClick={primary.onClick} disabled={primary.disabled}
                    data-gym={allDone ? 'finish' : fastRestDone ? 'ready' : v.phase}>
                    {primary.label}
                </button>
            </div> : null}
        </Card>

        <Card>
            <div className="ld-card-h">{t('sessionPlan')} · <span dir="ltr">{v.progress.done}/{v.progress.total}</span></div>
            <div className="ld-session-list">
                {v.rows.map((row) => <button key={row.entryIndex} type="button" onClick={() => a.onOpenSet(row.entryIndex)}
                    className={`ld-srow${row.current ? ' is-current' : ''}`}>
                    <div className="ld-srow-name">{row.name}</div>
                    <div className="ld-srow-sets" dir="ltr">{row.sets.map((s, k) => <span key={k} className={`ld-sdot${s.done ? ' is-done' : ''}${s.warmup ? ' is-warm' : ''}`}>{s.done ? s.reps : ''}</span>)}</div>
                </button>)}
            </div>
            <div className="ld-row2">
                <Btn onClick={a.onSkipExercise}>{t('skipExercise')}</Btn>
                <Btn onClick={a.onFinishSession}>{t('summaryShort')}</Btn>
            </div>
        </Card>

        <PickSheet open={weightOpen} lang={lang} title={t('pickWeight')} values={commonWeights(v.unit)}
            value={v.draft.weight} unitLabel={v.unit === 'kg' ? t('weightUnit') : 'lb'}
            allowBodyweight={v.allowBodyweight} bodyweight={v.draft.bodyweight}
            onPick={(n) => a.onDraft({ weight: n, bodyweight: false })} onBodyweight={() => a.onDraft({ bodyweight: true })} onClose={() => setWeightOpen(false)} />
        <PickSheet open={repsOpen} lang={lang} title={t('pickReps')} values={commonReps(v.target)}
            value={v.draft.reps} integer
            onPick={(n) => a.onDraft({ reps: n })} onClose={() => setRepsOpen(false)} />

        <SummarySheet open={summaryOpen} view={v} onClose={a.onCloseSummary} onFinish={a.onConfirmFinish} onDiscard={a.onDiscard} />
    </>;
}
