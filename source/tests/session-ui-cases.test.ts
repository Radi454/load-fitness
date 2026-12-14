/* The four UI cases Ibrahim named on 14 December 2026, one test each.
 *
 * They are written against the numbers a screen draws and the state it draws them
 * from, because each of them is a rule a screen can get wrong quietly:
 *
 *  1. a hold keeps its time while the clock is paused;
 *  2. closing the partial summary puts the person back on the same set;
 *  3. «تخطّي» and leaving at the end of the counter keep the round that finished;
 *  4. a shortening confirmed after a set was logged is refused.
 *
 * Every expected value is stated here, not borrowed from the code under test.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
    closeSummary, confirmSet, finishSet, logSetFast, openSummary, pauseSetClock, resumeSetClock,
    skipRest, startSet, stageOf, viewOf,
} from '../src/lib/session-state';
import { DEFAULT_SETTINGS } from '../src/lib/types';
import type { Active, Session, SessionEntry, SetLog } from '../src/lib/types';
import { EX_BY_ID } from '../src/data/exercises';
import { buildSessionState } from '../src/features/workout/state/build';
import { buildFocusView, shorteningView } from '../src/features/workout/state/focus';
import type { FocusContext } from '../src/features/workout/state/focus';
import {
    INTERVAL_PRESETS, finishInterval, intervalLogOf, newIntervalSession, roundsRun, settleInterval,
    skipInterval, startInterval,
} from '../src/features/workout/state/interval';
import { applyShorten, proposeShorten, shortenRevision } from '../src/features/workout/state/plan-ops';

const T0 = 1_700_000_000_000;

function setOf(over: Partial<SetLog> = {}): SetLog {
    return { reps: 10, weight: 40, rir: 2, at: 0, done: false, kind: 'work', ...over };
}

function entryOf(exId: string, count: number, over: Partial<SessionEntry> = {}): SessionEntry {
    const ex = EX_BY_ID[exId];
    return {
        exId,
        sets: Array.from({ length: count }, () => setOf({ reps: ex.reps[0] })),
        target: ex.reps,
        rest: 60,
        active: 40,
        ...over,
    };
}

function activeOf(entries: SessionEntry[], over: Partial<Active> = {}): Active {
    const session: Session = { id: 's1', at: T0, name: 'حصة تجريبية', entries };
    return { session, ex: 0, set: 0, phase: 'ready', endsAt: null, pausedLeft: null, startedAt: T0, ...over };
}

const ctx = (over: Partial<FocusContext> = {}): FocusContext => ({
    lang: 'ar',
    unit: 'kg',
    settings: { ...DEFAULT_SETTINGS },
    history: [],
    saving: false,
    error: null,
    shortening: null,
    swaps: null,
    supportsVibration: false,
    supportsKeepAwake: false,
    ...over,
});

/** The focus screen's own view, built the way the screen builds it. */
function focusViewOf(a: Active, now: number) {
    const state = buildSessionState({ active: a, settings: { ...DEFAULT_SETTINGS }, sessions: [], now });
    assert.ok(state, 'the focus screen has a state to draw');
    return buildFocusView(state, ctx());
}

const tabata = () => newIntervalSession({ plan: INTERVAL_PRESETS.tabata, name: 'Tabata', exId: 'cardio-bike', at: T0 });

test('UI-1: a hold keeps its remaining seconds while the clock is paused, and comes back to them', () => {
    /* A timed set - a hold - is the one set that counts down to a deadline. */
    const a = activeOf([entryOf('side-plank', 2)]);
    const running = startSet(a, T0, 30);
    assert.equal(running.setEndsAt, T0 + 30_000, 'the hold has a 30-second deadline');

    const paused = pauseSetClock(running, T0 + 12_000);
    /* The phone sits in a pocket for a minute. */
    const later = viewOf(paused, T0 + 72_000);
    assert.equal(later.elapsedSetMs, 12_000, 'the time it was held is where it stopped');
    assert.equal(later.setRemainingMs, 18_000, 'and the hold keeps the 18 seconds it had left');
    assert.equal(later.setExpired, false, 'a paused hold is not a hold that ran out');
    assert.equal(later.paused, true);

    /* The number on the focus screen is that same frozen number. */
    const screen = focusViewOf(paused, T0 + 72_000);
    assert.equal(screen.phase, 'work');
    assert.equal(screen.elapsedSeconds, 18, 'the screen draws 18 seconds left, not 0');
    assert.equal(screen.paused, true);

    /* «كمّل» gives the 18 seconds back rather than a deadline that already passed. */
    const resumed = resumeSetClock(paused, T0 + 72_000);
    assert.equal(viewOf(resumed, T0 + 72_000).setRemainingMs, 18_000);
    assert.equal(viewOf(resumed, T0 + 80_000).setRemainingMs, 10_000, 'and it counts down from there');
    assert.equal(viewOf(resumed, T0 + 90_000).setExpired, true, 'it ends when its own seconds end');

    /* The logged hold is the work: 12 seconds before the pause and 8 after it. */
    const written = confirmSet(finishSet(resumed, T0 + 80_000), T0 + 80_000, { weightKg: 0, reps: 30, bodyweight: true });
    assert.equal(written.set.finishedAt! - written.set.startedAt!, 20_000, 'the pause is not part of the hold');
});

test('UI-2: closing the partial summary puts the person back on the same set, clock where it stopped', () => {
    const a = activeOf([entryOf('bench-press', 3)], { ex: 0, set: 1 });
    const draft = { weight: 62.5, reps: 8, rir: 2, bodyweight: false, source: 'draft' as const };
    const running: Active = { ...startSet(a, T0), draft };

    const opened = openSummary(running, T0 + 30_000);
    assert.equal(stageOf(opened), 'summary', 'the summary is the fourth stage');
    assert.equal(focusViewOf(opened, T0 + 30_000).phase, 'summary');

    const closed = closeSummary(opened);
    assert.equal(stageOf(closed), 'work', 'the summary was opened over a running set, so that set is what comes back');
    assert.equal(closed.ex, running.ex, 'the same exercise');
    assert.equal(closed.set, running.set, 'and the same set number');
    assert.deepEqual(closed.draft, draft, 'with the numbers the person typed');

    const back = viewOf(closed, T0 + 90_000);
    assert.equal(back.paused, true, 'the clock is stopped, not running');
    assert.equal(back.elapsedSetMs, 30_000, 'and it is where it stopped: not zero, not a minute later');
    const screen = focusViewOf(closed, T0 + 90_000);
    assert.equal(screen.phase, 'work');
    assert.equal(screen.elapsedSeconds, 30);
    assert.equal(screen.paused, true);

    /* «كمّل» carries the same set on from the second it stopped at. */
    const resumed = resumeSetClock(closed, T0 + 90_000);
    assert.equal(viewOf(resumed, T0 + 90_000).elapsedSetMs, 30_000);
    const written = confirmSet(finishSet(resumed, T0 + 95_000), T0 + 95_000, { weightKg: 62.5, reps: 8 });
    assert.equal(written.set.finishedAt! - written.set.startedAt!, 35_000, 'five more seconds of work, and no minute of summary in it');
    assert.equal(written.set.weight, 62.5);
    assert.equal(written.set.reps, 8);
});

test('UI-3a: a «تخطّي» drawn before the counter ran out is refused, and the rest keeps its seconds', () => {
    /* The screen drew the work round: round 1, ending at T0 + 20 s. The finger lands
       as that counter runs out, before the tick has redrawn. The rule of the batch of
       14 December: a press drawn against a phase that has ended is refused, not
       applied to the phase that followed it. */
    const running = startInterval(tabata(), T0);
    const drawn = { phase: 'work' as const, round: 1, endsAt: T0 + 20_000 };
    const after = skipInterval(running, T0 + 20_000, drawn);
    const log = intervalLogOf(after);
    assert.equal(log.length, 1);
    assert.equal(log[0].skipped, undefined, 'the round that ran its 20 seconds is a round that was done');
    assert.equal(log[0].finishedAt - log[0].startedAt, 20_000, 'and it keeps exactly its 20 seconds');
    assert.equal(after.phase, 'rest', 'the press changed nothing: the rest is still the phase in front');
    assert.equal(after.round, 1, 'and the second round has not begun');
    assert.equal(after.endsAt, T0 + 30_000, 'the rest keeps the thirty-second mark it was always going to');
    assert.equal(log[0].restMs, undefined, 'it was not cut to a millisecond');

    /* Five seconds late is the same rule. */
    const late = skipInterval(running, T0 + 25_000, drawn);
    assert.equal(late.phase, 'rest');
    assert.equal(late.round, 1);
    assert.equal(intervalLogOf(late)[0].restMs, undefined, 'the rest still has its whole thirty seconds to run');

    /* A press drawn from the rest itself is the press the person meant, and it ends it. */
    const resting = settleInterval(running, T0 + 20_000);
    const fromRest = skipInterval(resting, T0 + 24_000, { phase: 'rest', round: 1, endsAt: T0 + 30_000 });
    assert.equal(fromRest.phase, 'work');
    assert.equal(fromRest.round, 2, 'the next round starts');
    assert.equal(fromRest.endsAt, T0 + 44_000);
    assert.equal(intervalLogOf(fromRest)[0].restMs, 4_000, 'with the four seconds of rest it took');
});

test('UI-3b: leaving at the end of the counter keeps the round that finished', () => {
    const a = startInterval(tabata(), T0);
    /* «رجوع» right as the first round ends: the session closes on a round that ran. */
    assert.equal(roundsRun(a, T0 + 19_000), 0, 'nothing has run yet, so leaving now keeps nothing');
    assert.equal(roundsRun(a, T0 + 20_000), 1, 'and at the deadline the round is one that ran');

    const closed = finishInterval(a, T0 + 20_000);
    assert.ok(closed.summaryAt, 'the session ends on its summary');
    const log = intervalLogOf(closed);
    assert.equal(log.length, 1);
    assert.equal(log[0].skipped, undefined, 'the last round is not marked skipped');
    assert.equal(log[0].finishedAt - log[0].startedAt, 20_000);
});

test('UI-3c: at the end of a rest, skipping it writes the rest that was prescribed', () => {
    let a = activeOf([entryOf('bench-press', 2, { rest: 60 })]);
    a = logSetFast(a, T0 + 5_000, { weightKg: 40, reps: 10 }).active;
    assert.equal(a.phase, 'rest');
    assert.equal(a.endsAt, T0 + 65_000);

    /* The phone is picked up five minutes after the rest ended. */
    const expired = viewOf(a, T0 + 365_000);
    assert.equal(expired.restRemainingMs, 0);
    assert.equal(expired.restExpired, true);

    const after = skipRest(a, T0 + 365_000);
    const written = after.session.entries[0].sets[0];
    assert.equal(written.restMs, 60_000, 'the minute of rest that was prescribed, not the five minutes since');
    assert.equal(after.phase, 'ready', 'and the next set is ready');
});

test('UI-4: a shortening confirmed after a set was logged is refused', () => {
    const a = activeOf([entryOf('bench-press', 4), entryOf('push-up', 4)], { ex: 0, set: 0 });
    const proposal = proposeShorten(a, T0, 3 * 60_000);
    assert.ok(proposal.sets + proposal.entries > 0, 'three minutes cannot fit eight sets');
    assert.equal(proposal.revision, shortenRevision(a), 'the proposal names the session it was drawn from');

    /* While the preview is on screen, a set is logged. */
    const logged = logSetFast(a, T0 + 2_000, { weightKg: 60, reps: 8 }).active;
    assert.equal(logged.session.entries[0].sets[0].done, true);

    const applied = applyShorten(logged, proposal);
    assert.equal(applied, logged, 'the old proposal changes nothing at all');
    assert.equal(applied.session.entries[0].sets.length, 4, 'no set is taken off the plan');
    assert.equal(applied.session.entries[0].sets[0].done, true, 'and the set that was just logged is still there');
    assert.equal(applied.shortened ?? null, null, 'the session is not marked as shortened');

    /* The screen names the proposal it drew, so a stale one cannot be pressed. */
    const staleView = shorteningView(proposal, a.session, 'ar');
    const fresh = proposeShorten(logged, T0 + 2_000, 3 * 60_000);
    const freshView = shorteningView(fresh, logged.session, 'ar');
    assert.notEqual(staleView.id, freshView.id, 'the id is the proposal, down to the session it came from');

    /* A proposal drawn from the session as it is now still applies, and keeps the set. */
    const updated = applyShorten(logged, fresh);
    assert.notEqual(updated, logged, 'the fresh proposal is applied');
    assert.equal(updated.session.entries[0].sets[0].done, true, 'the logged set survives the shortening');
    assert.ok(updated.shortened && updated.shortened.sets + updated.shortened.entries > 0);
});
