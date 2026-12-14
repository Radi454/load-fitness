/* The focus session: the four stages, the clocks that survive a reload, the plan
 * that can be changed while the session runs, and the numbers the summary keeps.
 *
 * Every test here is about one rule that a screen could get wrong quietly: a
 * timer that restarts, a rest written onto the wrong exercise's set, a reorder
 * that loses the pointer, a shortened session that deletes a set somebody did.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
    closeSummary, finishSet, logSetFast, openSummary, setRestNow, skipRest, startSet, stageOf, undoLastSet, viewOf,
} from '../src/lib/session-state';
import { DEFAULT_SETTINGS } from '../src/lib/types';
import type { Active, Session, SessionEntry, SetLog, Snapshot } from '../src/lib/types';
import { EX_BY_ID } from '../src/data/exercises';
import { emptySnapshot, normalizeSnapshot } from '../src/lib/storage';
import { applyShorten, moveUp, proposeShorten, shortenRevision, skip, swap } from '../src/features/workout/state/plan-ops';
import { clockOf, fieldsOf, primaryOf, setModeOf } from '../src/features/workout/state/stage';
import { buildSessionState } from '../src/features/workout/state/build';
import { buildFocusView } from '../src/features/workout/state/focus';
import type { FocusContext } from '../src/features/workout/state/focus';
import { lastCompletedSet } from '../src/features/workout/state/last-time';
import { summaryViewOf } from '../src/features/workout/state/summary';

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
        rest: 90,
        active: 40,
        ...over,
    };
}

function activeOf(entries: SessionEntry[], over: Partial<Active> = {}): Active {
    const session: Session = { id: 's1', at: T0, name: 'حصة تجريبية', entries };
    return { session, ex: 0, set: 0, phase: 'ready', endsAt: null, pausedLeft: null, startedAt: T0, ...over };
}

function done(over: Partial<SetLog> = {}): SetLog {
    return setOf({ done: true, at: T0 + 1_000, ...over });
}

test('the four stages: ready, work, rest, summary, and a reload lands back on the summary', () => {
    let a = activeOf([entryOf('bench-press', 3)]);
    assert.equal(stageOf(a), 'ready');

    a = startSet(a, T0 + 1_000);
    assert.equal(stageOf(a), 'work');

    const written = logSetFast(a, T0 + 5_000, { weightKg: 40, reps: 10 });
    assert.equal(stageOf(written.active), 'rest');

    const summary = openSummary(written.active, T0 + 6_000);
    assert.equal(stageOf(summary), 'summary');
    assert.equal(summary.summaryAt, T0 + 6_000, 'the summary is a fact in the state, so a reload lands on it');
    assert.equal(stageOf(closeSummary(summary)), 'ready', 'and closing it goes back to the set');
});

test('a summary never abandons a set that is still waiting for its numbers', () => {
    const started = startSet(activeOf([entryOf('bench-press', 3)]), T0);
    const confirming = finishSet(started, T0 + 1_000);
    assert.equal(confirming.phase, 'confirm');
    const attempted = openSummary(confirming, T0 + 2_000);
    assert.equal(attempted, confirming, 'nothing changes while the set is being confirmed');
});

test('a timed set counts down to its own deadline and logs the time it actually took', () => {
    const started = startSet(activeOf([entryOf('side-plank', 3)]), T0, 45);
    assert.equal(started.setEndsAt, T0 + 45_000);

    const mid = viewOf(started, T0 + 10_000);
    assert.equal(mid.setRemainingMs, 35_000, 'the deadline is the only thing the countdown reads');
    const clock = clockOf(started, mid);
    assert.ok(clock);
    assert.equal(clock.mode, 'down');
    assert.equal(clock.seconds, 35);
    assert.equal(clock.expired, false);

    const over = viewOf(started, T0 + 50_000);
    assert.equal(over.setExpired, true, 'a hold that ran long is over, not still counting');

    const written = logSetFast(started, T0 + 50_000, { reps: 50 });
    assert.equal(written.set?.startedAt, T0);
    assert.equal(written.set?.finishedAt, T0 + 50_000, 'the log keeps the time the person held, not the target');
});

test('one tap on a running set writes the duration on screen, and a second tap writes nothing', () => {
    const started = startSet(activeOf([entryOf('bench-press', 3)]), T0);
    const written = logSetFast(started, T0 + 42_000, { weightKg: 60, reps: 8 });
    assert.equal(written.set?.startedAt, T0);
    assert.equal(written.set?.finishedAt, T0 + 42_000);
    assert.equal(written.active.phase, 'rest');

    const again = logSetFast(written.active, T0 + 42_300, { weightKg: 60, reps: 8 });
    assert.equal(again.duplicate, true, 'the same numbers a moment later are the same set');
    const total = again.active.session.entries.reduce((n, e) => n + e.sets.filter((s) => s.done).length, 0);
    assert.equal(total, 1, 'exactly one record');
});

test('a moved exercise takes its logged sets with it, and the pointer and the rest follow', () => {
    const a = activeOf([entryOf('bench-press', 2), entryOf('push-up', 2), entryOf('side-plank', 2)], { ex: 2, set: 0 });
    a.session.entries[0].sets[0] = done({ weight: 60, reps: 8 });

    const resting: Active = { ...a, phase: 'rest', restingEx: 2, restingSet: 0, restStartedAt: T0, endsAt: T0 + 60_000, restTotalMs: 60_000 };
    const moved = moveUp(resting, 2);
    assert.equal(moved.changed, true);
    assert.equal(moved.active.session.entries[1].exId, 'side-plank', 'the exercise moved one place earlier');
    assert.equal(moved.active.ex, 1, 'the person is still on that exercise');
    assert.equal(moved.active.restingEx, 1, 'and the rest still belongs to its set');
    assert.equal(moved.active.session.entries[0].exId, 'bench-press');
    assert.equal(moved.active.session.entries[0].sets[0].done, true, 'the logged set stayed on its exercise');
});

test('a swap keeps what was already logged and adds the new movement after it', () => {
    const a = activeOf([entryOf('bench-press', 3)], { ex: 0, set: 1 });
    a.session.entries[0].sets[0] = done({ weight: 60, reps: 8 });

    const swapped = swap(a, 0, 'incline-barbell-press');
    assert.equal(swapped.changed, true);
    assert.equal(swapped.active.session.entries.length, 2);
    assert.equal(swapped.active.session.entries[0].exId, 'bench-press');
    assert.equal(swapped.active.session.entries[0].sets.length, 1, 'only the set that was done stays there');
    assert.equal(swapped.active.session.entries[1].exId, 'incline-barbell-press');
    assert.equal(swapped.active.session.entries[1].sets.length, 2, 'the sets that were left move to the new movement');
    assert.equal(swapped.active.session.entries[1].swappedFrom, 'bench-press');
    assert.equal(swapped.active.ex, 1, 'the person is on the movement that replaced it');
});

test('skipping the last exercise opens the summary, and the skip is counted in it', () => {
    const a = activeOf([entryOf('bench-press', 2)]);
    const skipped = skip(a, 0, T0 + 1_000);
    assert.equal(skipped.changed, true);
    assert.equal(skipped.active.summaryAt, T0 + 1_000);
    const summary = summaryViewOf(skipped.active.session, T0 + 2_000, { active: skipped.active });
    assert.equal(summary.exercisesSkipped, 1);
    assert.equal(summary.setsDone, 0);
});

test('shortening takes only sets nobody started, never changes the plan on its own, and keeps what was logged', () => {
    const a = activeOf([entryOf('bench-press', 4), entryOf('push-up', 4)], { ex: 0, set: 1 });
    a.session.entries[0].sets[0] = done({ weight: 60, reps: 8 });
    const frozen = JSON.stringify(a);

    const proposal = proposeShorten(a, T0 + 2_000, 3 * 60_000);
    assert.equal(JSON.stringify(a), frozen, 'a proposal changes nothing');
    assert.ok(proposal.sets + proposal.entries > 0, 'three minutes cannot fit eight sets');

    const applied = applyShorten(a, proposal);
    assert.equal(applied.session.entries[0].sets[0].done, true, 'the logged set is still there');
    assert.ok(applied.session.entries[0].sets.length >= 2, 'the set in front of the person stays');
    /* The exercise nobody started leaves the session instead of staying as an
       entry with no sets, and the pointer stays on the exercise it was on. */
    assert.equal(applied.session.entries.length, 1, 'the exercise nobody started is taken out');
    assert.equal(applied.session.entries[0].exId, 'bench-press');
    assert.ok(applied.shortened && applied.shortened.sets + applied.shortened.entries > 0, 'and the session says so');
    assert.equal(applied.ex, 0);
    assert.equal(applied.restingEx ?? null, null, 'no rest points at an entry that is gone');
});

test('taking an exercise out of the plan remaps the pointer and the rest with it', () => {
    /* The middle exercise goes; the person is on the last one and resting between
       its sets. Both positions are numbers, so both move down by one. */
    const a = activeOf([entryOf('bench-press', 2), entryOf('push-up', 2), entryOf('side-plank', 2)], { ex: 2, set: 0 });
    const resting: Active = { ...a, phase: 'rest', restingEx: 2, restingSet: 0, restStartedAt: T0, endsAt: T0 + 60_000, restTotalMs: 60_000 };

    const applied = applyShorten(resting, {
        budgetMs: 60_000, beforeMs: 0, afterMs: 0,
        drop: [], dropEntries: [1], sets: 0, entries: 1,
        /* A proposal is bound to the session it was drawn from, hand-built or not. */
        revision: shortenRevision(resting),
    });

    assert.equal(applied.session.entries.length, 2, 'the exercise is out of the session, not left as an empty entry');
    assert.deepEqual(applied.session.entries.map((e) => e.exId), ['bench-press', 'side-plank']);
    assert.equal(applied.ex, 1, 'the person is still on the exercise they were on');
    assert.equal(applied.restingEx, 1, 'and the rest still belongs to its set');
    assert.equal(applied.session.entries[1].sets.length, 2, 'the sets of the kept exercises are untouched');
    assert.equal(applied.shortened?.entries, 1);
});

test('a rest that belonged to an exercise taken out of the plan ends with it', () => {
    const a = activeOf([entryOf('bench-press', 2), entryOf('push-up', 2)], { ex: 0, set: 0 });
    const resting: Active = { ...a, phase: 'rest', restingEx: 1, restingSet: 0, restStartedAt: T0, endsAt: T0 + 60_000, restTotalMs: 60_000 };

    const applied = applyShorten(resting, {
        budgetMs: 60_000, beforeMs: 0, afterMs: 0,
        drop: [], dropEntries: [1], sets: 0, entries: 1,
        /* A proposal is bound to the session it was drawn from, hand-built or not. */
        revision: shortenRevision(resting),
    });

    assert.equal(applied.session.entries.length, 1);
    assert.equal(applied.restingEx, null, 'no rest points at an exercise that is gone');
    assert.equal(applied.endsAt, null, 'and nothing is counting down');
    assert.equal(applied.phase, 'work');
});

test('an open focus screen is part of the session, so a reload comes back to it', () => {
    const a = activeOf([entryOf('bench-press', 2)]);
    const snapshot = {
        ...emptySnapshot(),
        active: { ...a, focusAt: T0 + 5_000 },
    };
    const loaded = normalizeSnapshot(snapshot as never);
    assert.ok(loaded.active, 'the session survives');
    assert.equal(loaded.active?.focusAt, T0 + 5_000, 'the focus screen is still the screen it was on');
});

test('«آخر مرة» is the last completed set of the same exercise and the same kind', () => {
    const history: Session[] = [
        {
            id: 'new', at: T0 - 50_000, name: 'new',
            entries: [{ ...entryOf('bench-press', 3), sets: [done({ weight: 62.5, reps: 6, at: T0 - 60_000 }), done({ weight: 65, reps: 5, at: T0 - 55_000 })] }],
        },
        {
            id: 'old', at: T0 - 500_000, name: 'old',
            entries: [{ ...entryOf('bench-press', 3), sets: [done({ weight: 50, reps: 10 }), setOf({ kind: 'warmup', weight: 20, reps: 12, done: true })] }],
        },
    ];
    const work = lastCompletedSet(history, 'bench-press', 'work');
    assert.equal(work?.weightKg, 65, 'the last completed work set of the newest session that trained it');
    assert.equal(work?.reps, 5);
    const warm = lastCompletedSet(history, 'bench-press', 'warmup');
    assert.equal(warm?.weightKg, 20, 'a warmup is compared with warmups only');
    assert.equal(lastCompletedSet(history, 'push-up', 'work'), null);
});

test('the set mode and its fields come from the movement', () => {
    const bench = buildSessionState({ active: activeOf([entryOf('bench-press', 2)]), settings: DEFAULT_SETTINGS, sessions: [], now: T0 + 1_000 });
    assert.ok(bench);
    assert.equal(bench.setMode, 'weight');
    assert.deepEqual(bench.fields, ['weight', 'reps']);

    const push = buildSessionState({ active: activeOf([entryOf('push-up', 2)]), settings: DEFAULT_SETTINGS, sessions: [], now: T0 + 1_000 });
    assert.ok(push);
    assert.equal(push.setMode, 'bodyweight');
    assert.deepEqual(push.fields, ['reps']);

    const plank = buildSessionState({ active: activeOf([entryOf('side-plank', 2)]), settings: DEFAULT_SETTINGS, sessions: [], now: T0 + 1_000 });
    assert.ok(plank);
    assert.equal(plank.setMode, 'time');
    assert.deepEqual(plank.fields, ['duration']);
    assert.equal(plank.draft.reps, EX_BY_ID['side-plank'].reps[0], 'a hold starts from its own target, in seconds');
    assert.equal(setModeOf(EX_BY_ID['side-plank'], false), 'time');
    assert.deepEqual(fieldsOf('weight'), ['weight', 'reps']);
});

test('the one primary action follows the set timer setting', () => {
    const fast = buildSessionState({ active: activeOf([entryOf('bench-press', 2)]), settings: { ...DEFAULT_SETTINGS, measureSetTime: false }, sessions: [], now: T0 + 1_000 });
    assert.equal(fast?.primary, 'log', 'the fast path records from ready');

    const measured = buildSessionState({ active: activeOf([entryOf('bench-press', 2)]), settings: { ...DEFAULT_SETTINGS, measureSetTime: true }, sessions: [], now: T0 + 1_000 });
    assert.equal(measured?.primary, 'start', 'the measured path starts the clock first');

    const running = startSet(activeOf([entryOf('bench-press', 2)]), T0);
    const work = buildSessionState({ active: running, settings: { ...DEFAULT_SETTINGS, measureSetTime: true }, sessions: [], now: T0 + 5_000 });
    assert.equal(work?.primary, 'finishSet', 'while the set runs, the action is to finish it');

    const resting = logSetFast(running, T0 + 5_000, { weightKg: 40, reps: 10 }).active;
    const rest = buildSessionState({ active: resting, settings: { ...DEFAULT_SETTINGS, measureSetTime: true }, sessions: [], now: T0 + 6_000 });
    assert.equal(rest?.primary, 'skipRest');
});

test('the rest can be re-timed from now, and «+30» grows the ring', () => {
    const started = startSet(activeOf([entryOf('bench-press', 2)]), T0);
    const written = logSetFast(started, T0 + 5_000, { weightKg: 40, reps: 10 });
    assert.equal(written.active.restStartedAt, T0 + 5_000);
    assert.equal(written.active.restTotalMs, 90_000);

    const shorter = setRestNow(written.active, T0 + 20_000, 60);
    assert.equal(shorter.endsAt, T0 + 20_000 + 60_000, 'the number is what is left, counted from now');
    assert.equal(viewOf(shorter, T0 + 20_000).restRemainingMs, 60_000);
    assert.equal(shorter.restTotalMs, 75_000, 'the ring is the time taken plus what is left');

    const zero = setRestNow(written.active, T0 + 200_000, 0);
    assert.equal(zero.endsAt, T0 + 200_000, 'a rest set to zero ends now, not in the past');

    const skipped = skipRest(written.active, T0 + 15_000);
    assert.equal(skipped.session.entries[0].sets[0].restMs, 10_000, 'the rest taken is written onto its set');
});

test('undo takes back the set written last, wherever the exercise moved to', () => {
    const a = activeOf([entryOf('bench-press', 2), entryOf('push-up', 2)], { ex: 0, set: 1 });
    a.session.entries[0].sets[0] = done({ at: T0 + 1_000 });
    a.session.entries[1].sets[0] = done({ at: T0 + 2_000 });

    const moved = moveUp(a, 1).active;
    assert.equal(moved.session.entries[0].exId, 'push-up');
    const undone = undoLastSet(moved);
    assert.equal(undone.ex, 0, 'the push-up entry, whose set was written last');
    assert.equal(undone.session.entries[0].sets[0].done, false);
    assert.equal(undone.session.entries[1].sets[0].done, true, 'the other exercise keeps its set');
});

test('the summary counts warmups apart and never totals a set nobody measured', () => {
    const session: Session = {
        id: 's', at: T0, end: T0 + 600_000, name: 'x',
        entries: [{
            ...entryOf('bench-press', 3),
            sets: [
                setOf({ kind: 'warmup', done: true, weight: 20, reps: 12 }),
                setOf({ done: true, weight: 60, reps: 8, startedAt: T0 + 10_000, finishedAt: T0 + 50_000, restMs: 90_000 }),
                setOf({ done: true, weight: 60, reps: 8 }),
            ],
        }],
    };
    const summary = summaryViewOf(session, T0 + 600_000);
    assert.equal(summary.workSets, 2, 'the warmup is not a work set');
    assert.equal(summary.warmupSets, 1);
    assert.equal(summary.measuredSets, 1);
    assert.equal(summary.unmeasuredSets, 2, 'a set nobody started is not 0:00, it is unmeasured');
    assert.equal(summary.workMs, 40_000);
    assert.equal(summary.restMs, 90_000);
    assert.equal(summary.totalMs, 600_000, 'the total is the session length, from its first stamp to its end');
    assert.equal(summary.volume, 20 * 12 + 60 * 8 + 60 * 8);
});

test('the focus view carries the four phases, the unit on screen and the row ids commands use', () => {
    const settings = { ...DEFAULT_SETTINGS, lang: 'ar' as const, unit: 'lb' as const, measureSetTime: true };
    const active = activeOf([entryOf('bench-press', 3), entryOf('push-up', 3)]);
    const ctx: FocusContext = {
        lang: 'ar', unit: 'lb', settings, history: [],
        saving: false, error: null, shortening: null, swaps: null,
        supportsVibration: true, supportsKeepAwake: true,
    };

    const ready = buildSessionState({ active, settings, sessions: [], now: T0 + 1_000 });
    assert.ok(ready);
    const readyView = buildFocusView(ready, ctx);
    assert.equal(readyView.phase, 'ready');
    if (readyView.phase !== 'ready') throw new Error('phase');
    assert.equal(readyView.primary, 'start');
    assert.equal(readyView.set.target.kind, 'weighted');
    assert.equal(readyView.plan.length, 2);
    assert.equal(readyView.plan[0].status, 'current');
    assert.equal(readyView.plan[1].status, 'next');
    assert.ok(readyView.plan[0].id.includes(':'));

    const running = startSet(active, T0);
    const workState = buildSessionState({ active: running, settings, sessions: [], now: T0 + 30_000 });
    assert.ok(workState);
    const workView = buildFocusView(workState, ctx);
    assert.equal(workView.phase, 'work');
    if (workView.phase !== 'work') throw new Error('phase');
    assert.equal(workView.elapsedSeconds, 30);
    assert.equal(workView.paused, false);

    const written = logSetFast(running, T0 + 42_000, { weightKg: 60, reps: 8 });
    const restState = buildSessionState({ active: written.active, settings, sessions: [], now: T0 + 45_000 });
    assert.ok(restState);
    const restView = buildFocusView(restState, ctx);
    assert.equal(restView.phase, 'rest');
    if (restView.phase !== 'rest') throw new Error('phase');
    assert.equal(restView.remainingSeconds, 87);
    assert.equal(restView.durationSeconds, 90);
    assert.equal(restView.receipt?.target.kind, 'weighted');
    if (restView.receipt && restView.receipt.target.kind === 'weighted') {
        assert.equal(restView.receipt.target.weight, 132.3, 'the receipt is in pounds, like the screen');
    }

    const summaryActive = openSummary(written.active, T0 + 50_000);
    const summaryState = buildSessionState({ active: summaryActive, settings, sessions: [], now: T0 + 51_000 });
    assert.ok(summaryState);
    const summaryView = buildFocusView(summaryState, ctx);
    assert.equal(summaryView.phase, 'summary');
    if (summaryView.phase !== 'summary') throw new Error('phase');
    assert.equal(summaryView.summary.workSets, 1);
    assert.equal(summaryView.summary.sets.length, 6);
});

test('an interval session keeps one entry with no sets, so it survives a save and a load', () => {
    const snapshot: Snapshot = {
        ...emptySnapshot(),
        active: {
            session: {
                id: 'interval-1', at: T0, name: 'فترات',
                mode: 'interval',
                rounds: { workSec: 20, restSec: 10, rounds: 8, template: 'tabata' },
                entries: [{ exId: 'cardio-bike', sets: [], target: [20, 20], rest: 10, active: 20 }],
            },
            ex: 0, set: 0, phase: 'ready', endsAt: null, pausedLeft: null, startedAt: T0,
        },
    };
    const loaded = normalizeSnapshot(snapshot);
    assert.ok(loaded.active, 'the session is not dropped: it has an entry');
    assert.equal(loaded.active?.session.mode, 'interval');
    assert.equal(loaded.active?.session.rounds?.rounds, 8);
    assert.equal(loaded.active?.session.entries[0].sets.length, 0, 'no set is invented for a round');
});
