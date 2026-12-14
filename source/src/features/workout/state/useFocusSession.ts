/* The focus screen, wired: `{ view, send }`, exactly what `<FocusSession>` takes.
 *
 * Every command is applied to the newest state inside the store, so a tap can
 * never write an older session over a newer one. Nothing here decides a
 * transition of its own: the commands call the session lane's operations, and
 * the view is derived from the stamps they leave behind.
 */
import { useCallback, useMemo, useState } from 'react';
import { useDB } from '../../../lib/store';
import { useSession } from './useSession';
import { buildFocusView, draftOf, rowIndex, rowIdOf, shorteningView, swapChoices } from './focus';
import { proposeShorten, shortenRevision } from './plan-ops';
import type { ShortenProposal } from './plan-ops';
import type { FocusCommand, FocusShortening, FocusView } from './focus-contract';

export type FocusSession = { view: FocusView | null; send: (command: FocusCommand) => void };

function notSaved(lang: 'ar' | 'en'): string {
    return lang === 'ar' ? 'المجموعة لم تُحفظ. جرّب تاني.' : 'The set was not saved. Try again.';
}

export function useFocusSession(): FocusSession {
    const db = useDB();
    const { state, actions } = useSession();
    const [shortening, setShortening] = useState<{ proposal: ShortenProposal; view: FocusShortening; minutes: number } | null>(null);
    const [swapRow, setSwapRow] = useState<number | null>(null);

    const lang = db.settings.lang;
    const unit = db.settings.unit;
    const active = db.active;

    const view = useMemo(() => {
        if (!state || !active) return null;
        const rowEntry = swapRow === null ? null : active.session.entries[swapRow];
        return buildFocusView(state, {
            lang,
            unit,
            settings: db.settings,
            history: db.sessions,
            saving: db.saving,
            error: state.error ? notSaved(lang) : null,
            shortening: shortening ? shortening.view : null,
            swaps: swapRow !== null && rowEntry
                ? { rowId: rowIdOf(swapRow, rowEntry.exId), choices: swapChoices(rowEntry.exId, db.settings, lang) }
                : null,
            supportsVibration: typeof navigator !== 'undefined' && 'vibrate' in navigator,
            supportsKeepAwake: typeof navigator !== 'undefined' && 'wakeLock' in navigator,
        });
    }, [state, active, db.settings, db.sessions, db.saving, shortening, swapRow, lang, unit]);

    const send = useCallback((command: FocusCommand) => {
        const stage = state ? state.stage : null;
        switch (command.type) {
            /* Leaving the screen is the app shell's business, not the session's:
               the hook does nothing with it, so a tap can never drop a session. */
            case 'exit':
                return;
            case 'start':
                void actions.startSet();
                return;
            case 'pause':
                actions.pauseSet();
                return;
            case 'resume':
                actions.resumeSet();
                return;
            case 'log':
                /* One tap on the numbers on screen: the set is written with the
                   duration it was measured for (none, if its clock never ran) and
                   the rest starts with the write. */
                void actions.logSet();
                return;
            case 'extendRest':
                actions.extendRest(30_000);
                return;
            case 'skipRest':
                void actions.skipRest();
                return;
            case 'undo':
                void actions.undo();
                return;
            case 'finish':
                void actions.finishSession();
                return;
            /* The summary is a look at where the session is, not the end of it:
               «ملخص الحصة» opens it over the running session and «رجوع للمجموعة»
               closes it back onto the same set. */
            case 'openSummary':
                actions.openSummary();
                return;
            case 'closeSummary':
                actions.closeSummary();
                return;
            case 'closeSwaps':
                setSwapRow(null);
                return;
            case 'clearShortening':
                setShortening(null);
                return;
            case 'editTarget': {
                if (!state || command.setId !== rowIdOf(state.exIndex, state.exId)) return;
                actions.setDraft(draftOf(command.target, unit));
                return;
            }
            case 'rir':
                actions.setDraft({ rir: command.value ?? 2 });
                return;
            case 'editRest':
                actions.setRest(command.seconds);
                if (command.makeDefault) actions.saveRestDefault(command.seconds);
                return;
            case 'advance':
                actions.moveUp(rowIndex(command.rowId));
                return;
            case 'openSwaps':
                setSwapRow(rowIndex(command.rowId));
                return;
            case 'swap':
                actions.swap(rowIndex(command.rowId), command.exerciseId);
                setSwapRow(null);
                return;
            case 'skipExercise':
                actions.skip(rowIndex(command.rowId));
                return;
            case 'previewShortening': {
                const current = db.active;
                if (!current) return;
                const proposal = proposeShorten(current, Date.now(), command.minutes * 60_000);
                setShortening({ proposal, view: shorteningView(proposal, current.session, lang), minutes: command.minutes });
                return;
            }
            case 'applyShortening': {
                if (!shortening) return;
                const current = db.active;
                /* The press names the proposal on screen. Anything else - a proposal
                   this screen no longer holds, or one drawn from a session that has
                   moved since (a set logged from another tab, an undo, a swap) - is
                   not applied: the screen asks again with the session as it is now,
                   so the person always agrees to numbers that are still true. */
                const stale = !current
                    || command.id !== shortening.view.id
                    || shortening.proposal.revision !== shortenRevision(current);
                if (stale) {
                    if (!current) { setShortening(null); return; }
                    const proposal = proposeShorten(current, Date.now(), shortening.minutes * 60_000);
                    setShortening({ proposal, view: shorteningView(proposal, current.session, lang), minutes: shortening.minutes });
                    return;
                }
                db.applyShortening(shortening.proposal);
                setShortening(null);
                return;
            }
            case 'preference':
                if (command.key === 'sound') db.patchSettings({ sound: command.value });
                else if (command.key === 'vibration') db.patchSettings({ vibrate: command.value });
                else db.patchSettings({ keepAwake: command.value });
                return;
            default:
                /* An unknown command changes nothing: a screen ahead of this build
                   must not be able to make the session do something unintended. */
                return;
        }
        void stage;
    }, [actions, db, lang, shortening, state, unit]);

    return { view, send };
}
