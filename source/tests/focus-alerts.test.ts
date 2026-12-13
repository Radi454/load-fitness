/* The rest-ended alert and the exercise a shortened session took out.
 *
 * Both are rules that only show up when the app runs: a sound that fires with the
 * switch off, or a dropped exercise still counted in the summary. They are pinned
 * here as rules, not as pixels.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { DEFAULT_SETTINGS } from '../src/lib/types';
import type { Active, Session, SessionEntry, SetLog } from '../src/lib/types';
import { EX_BY_ID } from '../src/data/exercises';
import { applyShorten, proposeShorten } from '../src/features/workout/state/plan-ops';
import { buildSessionState } from '../src/features/workout/state/build';
import { buildFocusView } from '../src/features/workout/state/focus';
import { restEnded } from '../src/features/workout/state/alerts';
import { summaryViewOf } from '../src/features/workout/state/summary';
import { openSummary } from '../src/lib/session-state';

const T0 = 1_700_000_000_000;

function setOf(over: Partial<SetLog> = {}): SetLog {
    return { reps: 10, weight: 40, rir: 2, at: 0, done: false, kind: 'work', ...over };
}

function entryOf(exId: string, count: number): SessionEntry {
    const ex = EX_BY_ID[exId];
    return { exId, sets: Array.from({ length: count }, () => setOf({ reps: ex.reps[0] })), target: ex.reps, rest: 90, active: 40 };
}

function activeOf(entries: SessionEntry[], over: Partial<Active> = {}): Active {
    const session: Session = { id: 's1', at: T0, name: 'session', entries };
    return { session, ex: 0, set: 0, phase: 'ready', endsAt: null, pausedLeft: null, startedAt: T0, ...over };
}

test('the rest-ended alert follows the person own switches', () => {
    const calls: string[] = [];
    const sink = { beep: () => calls.push('beep'), buzz: () => calls.push('buzz'), notify: () => calls.push('notify') };

    restEnded({ sound: true, vibrate: true, restAlert: false }, sink);
    assert.deepEqual(calls, ['beep', 'buzz'], 'the two switches that are on, and nothing else');

    calls.length = 0;
    restEnded({ sound: false, vibrate: false, restAlert: false }, sink);
    assert.deepEqual(calls, [], 'every switch off means silence, not a default');

    calls.length = 0;
    restEnded({ sound: false, vibrate: false, restAlert: true }, sink);
    assert.deepEqual(calls, ['notify']);
});

test('an exercise a shortened session took out is not counted as an exercise of the workout', () => {
    const a = activeOf([entryOf('bench-press', 3), entryOf('push-up', 3)]);
    const proposal = proposeShorten(a, T0 + 1_000, 2 * 60_000);
    assert.ok(proposal.entries > 0, 'two minutes cannot fit both exercises');

    const applied = openSummary(applyShorten(a, proposal), T0 + 2_000);
    const state = buildSessionState({ active: applied, settings: DEFAULT_SETTINGS, sessions: [], now: T0 + 3_000 });
    assert.ok(state);
    const view = buildFocusView(state, {
        lang: 'en', unit: 'kg', settings: DEFAULT_SETTINGS, history: [],
        saving: false, error: null, shortening: null, swaps: null,
        supportsVibration: true, supportsKeepAwake: true,
    });
    assert.equal(view.phase, 'summary');
    if (view.phase !== 'summary') throw new Error('phase');
    assert.equal(view.summary.exercises, 1, 'only the exercise that is still in the workout');
    assert.ok(view.summary.sets.every((s) => s.exercise !== EX_BY_ID['push-up'].name.en), 'and its sets are gone with it');
});

test('the summary total is the session length, and the work line only exists when work was measured', () => {
    const session: Session = {
        id: 's', at: T0, end: T0 + 1_698_000, name: 'x',
        entries: [{
            ...entryOf('bench-press', 3),
            sets: [
                setOf({ done: true, weight: 60, reps: 8, startedAt: T0 + 1_200_000, finishedAt: T0 + 1_250_000, restMs: 90_000 }),
                setOf({ done: true, weight: 60, reps: 8, startedAt: T0 + 1_400_000, finishedAt: T0 + 1_430_000, restMs: 120_000 }),
                setOf({ done: true, weight: 60, reps: 8 }),
            ],
        }],
    };
    const summary = summaryViewOf(session, T0 + 1_800_000);
    assert.equal(summary.totalMs, 1_698_000, 'the total is the session length, not a sum of parts');
    assert.equal(summary.workMs, 80_000);
    assert.equal(summary.restMs, 210_000);
    assert.ok(summary.totalMs > summary.workMs + summary.restMs, 'the parts do not have to add up to the total');
    assert.equal(summary.unmeasuredSets, 1, 'the set nobody measured contributes no time at all');
});

test('with the set timer off, the summary carries no work line at all', () => {
    const session: Session = { id: 's', at: T0, end: T0 + 600_000, name: 'x', entries: [entryOf('bench-press', 2)] };
    const active = openSummary({ session, ex: 0, set: 0, phase: 'ready', endsAt: null, pausedLeft: null, startedAt: T0 }, T0 + 600_000);
    const off = buildSessionState({ active, settings: { ...DEFAULT_SETTINGS, measureSetTime: false }, sessions: [], now: T0 + 601_000 });
    assert.ok(off);
    const offView = buildFocusView(off, {
        lang: 'en', unit: 'kg', settings: { ...DEFAULT_SETTINGS, measureSetTime: false }, history: [],
        saving: false, error: null, shortening: null, swaps: null, supportsVibration: true, supportsKeepAwake: true,
    });
    if (offView.phase !== 'summary') throw new Error('phase');
    assert.equal(offView.summary.workSeconds, undefined, 'no work line when nothing is measured');
    assert.equal(offView.summary.totalSeconds, 600);

    const on = buildSessionState({ active, settings: { ...DEFAULT_SETTINGS, measureSetTime: true }, sessions: [], now: T0 + 601_000 });
    assert.ok(on);
    const onView = buildFocusView(on, {
        lang: 'en', unit: 'kg', settings: { ...DEFAULT_SETTINGS, measureSetTime: true }, history: [],
        saving: false, error: null, shortening: null, swaps: null, supportsVibration: true, supportsKeepAwake: true,
    });
    if (onView.phase !== 'summary') throw new Error('phase');
    assert.equal(onView.summary.workSeconds, undefined, 'measurement on but nothing measured yet: still no line');
});
