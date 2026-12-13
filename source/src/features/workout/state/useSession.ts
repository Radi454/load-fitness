/* The running session, as a hook: the state the screen draws and the taps it
 * offers.
 *
 * The hook owns no numbers. It reads `now` from a timer that only runs while
 * there is something to count (a set or a rest), and every number on screen is
 * derived from a stamp in the stored session, so a locked screen, a reload or a
 * return from the background lands on the same second.
 *
 * It also does the two things that have to happen without a tap: it seeds the
 * draft for the set in front of the person (once per set, through the store, so
 * the numbers survive a reload), and it settles a rest whose deadline passed
 * while the tab was away, so the rest time stops at the deadline instead of
 * growing.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useDB } from '../../../lib/store';
import { EX_BY_ID } from '../../../data/exercises';
import { closeSummary as closeSummaryState, openSummary as openSummaryState, stageOf } from '../../../lib/session-state';
import type { SetPatch } from '../../../lib/session-state';
import { buildSessionState, lastWorkSetInSession } from './build';
import { draftFromLast } from './last-time';
import { applyShorten, moveUp as moveUpOp, proposeShorten, skip as skipOp, swap as swapOp } from './plan-ops';
import { seedFor, setModeOf } from './stage';
import type { DraftPatch, SessionActions, SessionState } from './types';

export type UseSessionOptions = {
    /** How often a running clock re-reads the wall clock. 250 ms is under a
     *  second of visible drift on a stopwatch and cheap enough for a phone. */
    tickMs?: number;
};

export function useSession(options: UseSessionOptions = {}): { state: SessionState | null; actions: SessionActions } {
    const db = useDB();
    const tickMs = options.tickMs ?? 250;
    const active = db.active;
    const [now, setNow] = useState(() => Date.now());

    const stage = active ? stageOf(active) : null;
    const ticking = !!active && (stage === 'work' || stage === 'rest');

    /* One reading of the clock per render, refreshed whenever the state moves on
       (a set saved, a rest started) so a screen never draws a stale second. */
    useEffect(() => {
        setNow(Date.now());
    }, [active?.session.id, active?.ex, active?.set, active?.phase, active?.endsAt, active?.setEndsAt, active?.summaryAt]);

    useEffect(() => {
        if (!ticking) return;
        const id = window.setInterval(() => setNow(Date.now()), tickMs);
        const onVisible = () => setNow(Date.now());
        document.addEventListener('visibilitychange', onVisible);
        window.addEventListener('focus', onVisible);
        return () => {
            window.clearInterval(id);
            document.removeEventListener('visibilitychange', onVisible);
            window.removeEventListener('focus', onVisible);
        };
    }, [ticking, tickMs]);

    /* The draft for the set in front of the person, written once per set. A
       stored draft always wins, so a reload lands on the same numbers. */
    const seedKey = active ? `${active.session.id}:${active.ex}:${active.set}` : '';
    const seeded = useRef('');
    useEffect(() => {
        if (!active || !seedKey) return;
        if (seeded.current === seedKey) return;
        if (active.draft) { seeded.current = seedKey; return; }
        const entry = active.session.entries[active.ex];
        const set = entry && entry.sets[active.set];
        if (!entry || !set) return;
        seeded.current = seedKey;
        const mode = setModeOf(EX_BY_ID[entry.exId], false);
        db.setDraft(seedFor({
            draft: null,
            kind: set.kind === 'warmup' ? 'warmup' : 'work',
            mode,
            lastSetInSession: lastWorkSetInSession(entry, active.set),
            settings: { defaultWeight: db.settings.defaultWeight, defaultReps: db.settings.defaultReps },
            target: entry.target,
        }));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [seedKey]);

    /* A rest whose deadline passed while the tab was away is settled once, so the
       rest taken is written at the deadline rather than at the reopen. */
    const settled = useRef('');
    const endsAt = active?.endsAt ?? null;
    useEffect(() => {
        if (!active || endsAt === null || endsAt === undefined) return;
        if (Date.now() < endsAt) return;
        const key = `${active.session.id}:${endsAt}`;
        if (settled.current === key) return;
        settled.current = key;
        db.settleRest();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [endsAt, now]);

    const state = useMemo(
        () => (active ? buildSessionState({
            active,
            settings: db.settings,
            sessions: db.sessions,
            now,
            saving: db.saving,
            error: db.writeError,
        }) : null),
        [active, db.settings, db.sessions, db.saving, db.writeError, now],
    );

    /* The actions read the newest state through a ref, so a tap always acts on
       what is on screen and never on a copy from an older render. */
    const stateRef = useRef<SessionState | null>(state);
    stateRef.current = state;

    const numbersNow = useCallback((): SetPatch => {
        const st = stateRef.current;
        if (!st) return {};
        return { weightKg: st.draft.weightKg, reps: st.draft.reps, rir: st.draft.rir, bodyweight: st.draft.bodyweight };
    }, []);

    const startSet = useCallback(async () => {
        const st = stateRef.current;
        await db.startSet(st && st.setMode === 'time' ? st.draft.reps : undefined);
    }, [db]);

    const finishSet = useCallback(async () => { await db.finishSet(); }, [db]);

    const confirmSet = useCallback(async (patch?: SetPatch) => {
        const result = await db.confirmSet(patch ?? numbersNow());
        return { ok: result.ok, duplicate: result.duplicate, refused: result.refused };
    }, [db, numbersNow]);

    const logSet = useCallback(async (patch?: SetPatch) => {
        const result = await db.saveSetFast(patch ?? numbersNow());
        return { ok: result.ok, duplicate: result.duplicate, refused: result.refused };
    }, [db, numbersNow]);

    const pauseSet = useCallback(() => { db.pauseSetClock(); }, [db]);
    const resumeSet = useCallback(() => { db.resumeSetClock(); }, [db]);
    const extendRest = useCallback((ms = 30_000) => { db.extendRest(ms); }, [db]);
    const skipRest = useCallback(async () => { await db.skipRest(); }, [db]);
    const setRest = useCallback((seconds: number) => { db.setRest(seconds); }, [db]);
    const saveRestDefault = useCallback((seconds: number) => { db.patchSettings({ defaultRest: Math.max(0, Math.round(seconds)) }); }, [db]);

    const setDraft = useCallback((patch: DraftPatch) => {
        const st = stateRef.current;
        if (!st) return;
        const bodyweight = patch.bodyweight ?? (patch.weightKg !== undefined ? false : st.draft.bodyweight);
        db.setDraft({
            weight: bodyweight ? 0 : patch.weightKg ?? st.draft.weightKg,
            reps: patch.reps ?? st.draft.reps,
            rir: patch.rir ?? st.draft.rir,
            bodyweight,
            source: 'draft',
        });
    }, [db]);

    const pickLast = useCallback(() => {
        const st = stateRef.current;
        if (!st || !st.last) return;
        db.setDraft(draftFromLast(st.last, st.target));
    }, [db]);

    const undo = useCallback(async () => { await db.undoLastSet(); }, [db]);

    const moveUp = useCallback((index: number) => {
        db.updateActive((cur) => moveUpOp(cur, index).active);
    }, [db]);

    const swap = useCallback((index: number, exId: string) => {
        db.updateActive((cur) => swapOp(cur, index, exId).active);
    }, [db]);

    const skip = useCallback((index: number) => {
        db.updateActive((cur) => skipOp(cur, index, Date.now()).active);
    }, [db]);

    const propose = useCallback((budgetMs: number) => {
        const a = db.active;
        return a ? proposeShorten(a, Date.now(), budgetMs) : null;
    }, [db]);

    const shorten = useCallback((budgetMs: number) => {
        db.updateActive((cur) => applyShorten(cur, proposeShorten(cur, Date.now(), budgetMs)));
    }, [db]);

    const openSummary = useCallback(() => {
        db.updateActive((cur) => openSummaryState(cur, Date.now()));
    }, [db]);

    const closeSummary = useCallback(() => {
        db.updateActive((cur) => closeSummaryState(cur));
    }, [db]);

    const finishSession = useCallback(async () => db.endActive(Date.now()), [db]);
    const discard = useCallback(() => { void db.setActive(null); }, [db]);

    const actions: SessionActions = useMemo(() => ({
        startSet,
        finishSet,
        confirmSet,
        logSet,
        pauseSet,
        resumeSet,
        extendRest,
        skipRest,
        setRest,
        saveRestDefault,
        setDraft,
        pickLast,
        undo,
        moveUp,
        swap,
        skip,
        shorten,
        proposeShorten: propose,
        openSummary,
        closeSummary,
        finishSession,
        discard,
    }), [
        startSet, finishSet, confirmSet, logSet, pauseSet, resumeSet, extendRest, skipRest, setRest,
        saveRestDefault, setDraft, pickLast, undo, moveUp, swap, skip, shorten, propose,
        openSummary, closeSummary, finishSession, discard,
    ]);

    return { state, actions };
}
