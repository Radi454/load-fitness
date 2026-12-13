/* The independent reviewer's acceptance checks for the interval session (PR B).
 *
 * Written against the nine acceptance criteria of the agreed scope, and kept apart
 * from the lane's own tests on purpose: these are the numbers the sign-off is
 * decided on, so they state the expected value themselves instead of borrowing a
 * helper from the code under test.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    INTERVAL_PRESETS, editIntervalPlan, finishInterval, intervalLogOf, intervalView,
    newIntervalSession, pauseInterval, resumeInterval, settleInterval, skipInterval, startInterval,
} from '../src/features/workout/state/interval';

const T0 = 1_700_000_000_000;
const tabata = () => newIntervalSession({ plan: INTERVAL_PRESETS.tabata, name: 'Tabata', exId: 'cardio-bike', at: T0 });

test('B1: Tabata 20/10 x 8 runs to the summary with 8 rounds and honest seconds', () => {
    let a = startInterval(tabata(), T0);
    /* 8 work intervals of 20s and 7 rests of 10s between them: the last round ends
       the session, so the eighth rest is never run. */
    const end = T0 + 8 * 20_000 + 7 * 10_000;
    a = settleInterval(a, end + 5_000);
    const s = intervalView(a, { now: end + 5_000 })!.summary;
    assert.equal(intervalLogOf(a).length, 8, 'eight rounds were run');
    assert.equal(s.rounds, 8);
    assert.equal(s.workSeconds, 160, '8 x 20s of work');
    assert.equal(s.restSeconds, 70, '7 x 10s of rest');
    assert.equal(s.skipped, 0);
    assert.equal(a.summaryAt !== null && a.summaryAt !== undefined, true, 'the session is on its summary');
});

test('B2: a phone that slept three rounds comes back three rounds later, once', () => {
    const a = startInterval(tabata(), T0);
    /* 20 work + 10 rest + 20 work + 10 rest + 20 work + 5s into the fourth round. */
    const now = T0 + 20_000 + 10_000 + 20_000 + 10_000 + 20_000 + 10_000 + 5_000;
    const slept = settleInterval(a, now);
    assert.equal(intervalLogOf(slept).length, 3, 'three rounds finished while nobody looked');
    const view = intervalView(slept, { now })!;
    assert.equal(view.phase, 'work');
    assert.equal(view.round, 4, 'the fourth round is the one running');
    assert.equal(view.remainingSeconds, 15, 'and it has 15 of its 20 seconds left');
    /* The same state settled again at the same moment adds nothing. */
    const again = settleInterval(slept, now);
    assert.equal(intervalLogOf(again).length, 3, 'settling twice is settling once');
});

test('B3: a pause in work and a pause in rest both hold their place', () => {
    let a = startInterval(tabata(), T0);
    a = settleInterval(a, T0 + 6_000);
    a = pauseInterval(a, T0 + 6_000);
    assert.equal(intervalView(a, { now: T0 + 60_000 })!.remainingSeconds, 14, 'the work keeps its 14 seconds');
    assert.equal(settleInterval(a, T0 + 600_000), a, 'nothing advances while it is paused');
    a = resumeInterval(a, T0 + 600_000);
    assert.equal(intervalView(a, { now: T0 + 600_000 })!.remainingSeconds, 14);
    a = settleInterval(a, T0 + 614_000);
    assert.equal(intervalView(a, { now: T0 + 614_000 })!.phase, 'rest', 'the round ended when its 14 seconds ran out');
    a = pauseInterval(a, T0 + 616_000);
    assert.equal(intervalView(a, { now: T0 + 700_000 })!.remainingSeconds, 8, 'the rest keeps its 8 seconds');
    assert.equal(settleInterval(a, T0 + 900_000), a, 'a paused rest does not advance');
});

test('B4: skipping a work round keeps the time it ran and marks it skipped', () => {
    let a = startInterval(tabata(), T0);
    a = settleInterval(a, T0 + 12_000);
    a = skipInterval(a, T0 + 12_000);
    const [round] = intervalLogOf(a);
    assert.equal(round.skipped, true);
    assert.equal(round.finishedAt - round.startedAt, 12_000, 'twelve seconds of work, not twenty');
    assert.equal(intervalView(a, { now: T0 + 12_000 })!.phase, 'rest');
});

test('B5: skipping a rest starts the next round now, with the rest it actually took', () => {
    let a = startInterval(tabata(), T0);
    a = settleInterval(a, T0 + 20_000);
    a = settleInterval(a, T0 + 24_000);
    assert.equal(intervalView(a, { now: T0 + 24_000 })!.phase, 'rest');
    a = skipInterval(a, T0 + 24_000);
    const log = intervalLogOf(a);
    assert.equal(log.length, 1);
    assert.equal(log[0].restMs, 4_000, 'four seconds of rest, not ten');
    assert.equal(intervalView(a, { now: T0 + 24_000 })!.phase, 'work');
    assert.equal(intervalView(a, { now: T0 + 24_000 })!.round, 2);
    assert.equal(intervalView(a, { now: T0 + 24_000 })!.remainingSeconds, 20);
});

test('B6: finishing mid-round keeps the work that was done and claims nothing more', () => {
    let a = startInterval(tabata(), T0);
    a = settleInterval(a, T0 + 7_000);
    a = finishInterval(a, T0 + 7_000);
    const s = intervalView(a, { now: T0 + 7_000 })!.summary;
    assert.equal(s.rounds, 1, 'the round that was cut short is in the log');
    assert.equal(s.workSeconds, 7, 'seven seconds of work, which is what happened');
    assert.equal(s.skipped, 1, 'and it says the round was not finished');
});

test('B7: a round carries no weight, no reps and no RIR anywhere', () => {
    let a = startInterval(tabata(), T0);
    a = settleInterval(a, T0 + 400_000);
    for (const round of intervalLogOf(a)) {
        const keys = Object.keys(round).sort();
        assert.deepEqual(keys, ['finishedAt', 'n', 'restMs', 'startedAt'].filter((k) => keys.includes(k)).sort());
        assert.equal('weight' in round, false);
        assert.equal('reps' in round, false);
        assert.equal('rir' in round, false);
    }
    for (const entry of a.session.entries) {
        assert.equal(entry.sets.length, 0, 'no SetLog is written by an interval session');
    }
});

test('B8: the plan is editable before the first round only, and clamped to a real plan', () => {
    let a = tabata();
    a = editIntervalPlan(a, { workSec: 45, restSec: 15, rounds: 6 });
    assert.deepEqual(
        { work: a.session.rounds?.workSec, rest: a.session.rounds?.restSec, rounds: a.session.rounds?.rounds },
        { work: 45, rest: 15, rounds: 6 },
    );
    const zero = editIntervalPlan(tabata(), { workSec: 0, restSec: -5, rounds: 0 });
    assert.equal(zero.session.rounds?.workSec, 1, 'a work interval is at least a second');
    assert.equal(zero.session.rounds?.restSec, 0, 'a rest can be zero');
    assert.equal(zero.session.rounds?.rounds, 1, 'a plan has at least one round');
    let started = startInterval(a, T0);
    started = settleInterval(started, T0 + 50_000);
    assert.equal(editIntervalPlan(started, { rounds: 2 }), started, 'a running plan is not rewritten under the rounds that ran');
});

test('B9: zero rounds is not a session, and one round is', () => {
    const empty = finishInterval(tabata(), T0);
    assert.equal(intervalLogOf(empty).length, 0);
    assert.equal(intervalView(empty, { now: T0 })!.summary.rounds, 0);
    let one = startInterval(tabata(), T0);
    one = settleInterval(one, T0 + 20_000);
    assert.equal(intervalLogOf(one).length, 1, 'a round that ran is a round in the log');
});
