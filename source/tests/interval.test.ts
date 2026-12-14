/* The interval session: work, rest, rounds.
 *
 * The rules under test are the ones the approved request named: the phases advance
 * by themselves, every phase's end is a stamp in the state (so a locked phone, a
 * reload and an offline hour all land on the right round), pause and resume keep
 * their place, skip and finish never claim a round that was not run, and a round
 * writes no weight and no reps anywhere.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    INTERVAL_PRESETS, editIntervalPlan, finishInterval, intervalLogOf, intervalView, newIntervalSession,
    intervalTitleName, pauseInterval, planOf, resumeInterval, roundOf, roundsRun, settleInterval, skipInterval,
    stampOf, startInterval,
} from '../src/features/workout/state/interval';
import { emptySnapshot, normalizeSnapshot } from '../src/lib/storage';
import type { Active } from '../src/lib/types';

const T0 = 1_700_000_000_000;
const tabata = () => newIntervalSession({ plan: INTERVAL_PRESETS.tabata, name: 'Tabata', exId: 'cardio-bike', at: T0 });

test('an interval session starts ready, and the first round starts on «ابدأ»', () => {
    const a = tabata();
    assert.equal(a.session.mode, 'interval');
    assert.equal(a.session.rounds?.rounds, 8);
    assert.equal(a.session.entries.length, 1, 'one entry, so the session is never dropped as empty');
    assert.equal(a.session.entries[0].sets.length, 0, 'and it carries no sets: a round is not a set');
    assert.equal(a.phase, 'ready');
    assert.equal(roundOf(a), 1);

    const view = intervalView(a, { now: T0 });
    assert.ok(view);
    assert.equal(view.phase, 'ready');
    assert.equal(view.round, 1);
    assert.equal(view.rounds, 8);
    assert.equal(view.workSeconds, 20);
    assert.equal(view.restSeconds, 10);
    assert.equal(view.paused, false);
    assert.deepEqual(view.progress, { completed: 0, total: 8 });

    const started = startInterval(a, T0 + 1_000);
    assert.equal(started.phase, 'work');
    assert.equal(started.endsAt, T0 + 1_000 + 20_000, 'the round ends on a stamp, not on a counter');
    const work = intervalView(started, { now: T0 + 6_000 });
    assert.ok(work);
    assert.equal(work.phase, 'work');
    assert.equal(work.durationSeconds, 20);
    assert.equal(work.remainingSeconds, 15, 'read from the deadline');
});

test('work rolls into rest, rest into the next round, and the last round into the summary', () => {
    let a = startInterval(tabata(), T0);

    a = settleInterval(a, T0 + 20_000);
    assert.equal(a.phase, 'rest', 'the work round ended and the rest is running');
    assert.equal(a.endsAt, T0 + 30_000);
    assert.equal(intervalLogOf(a).length, 1);
    assert.equal(intervalLogOf(a)[0].startedAt, T0);
    assert.equal(intervalLogOf(a)[0].finishedAt, T0 + 20_000);
    assert.equal(intervalLogOf(a)[0].skipped, undefined);

    a = settleInterval(a, T0 + 30_000);
    assert.equal(a.phase, 'work');
    assert.equal(roundOf(a), 2);
    assert.equal(a.endsAt, T0 + 50_000, 'the second round begins where the rest ended');
    assert.equal(intervalLogOf(a)[0].restMs, 10_000, 'the rest taken is kept with the round it followed');

    /* Settling the same moment twice logs nothing twice. */
    const once = settleInterval(a, T0 + 50_000);
    const twice = settleInterval(once, T0 + 50_000);
    assert.deepEqual(intervalLogOf(twice).map((r) => r.n), intervalLogOf(once).map((r) => r.n));
});

test('a phone that slept through the whole Tabata comes back to the summary, one round at a time', () => {
    const a = startInterval(tabata(), T0);
    /* Eight rounds of 20 seconds, with a 10-second rest between them: 230 seconds.
       The session ends on the last round's own deadline, not on a rest nobody does. */
    const settled = settleInterval(a, T0 + 230_000 + 1_000);
    assert.ok(settled.summaryAt, 'the session is over');
    const log = intervalLogOf(settled);
    assert.equal(log.length, 8, 'eight rounds ran while the screen was away');
    assert.deepEqual(log.map((r) => r.n), [1, 2, 3, 4, 5, 6, 7, 8]);
    assert.ok(log.every((r) => !r.skipped));
    assert.ok(log.every((r) => r.finishedAt - r.startedAt === 20_000), 'every round kept its own 20 seconds');
    assert.ok(log.slice(0, -1).every((r) => r.restMs === 10_000), 'a rest between rounds');
    assert.equal(log[log.length - 1].restMs, undefined, 'and none after the last round');

    const view = intervalView(settled, { now: T0 + 231_000 });
    assert.ok(view);
    assert.equal(view.phase, 'summary');
    assert.equal(view.summary.rounds, 8);
    assert.equal(view.summary.workSeconds, 160);
    assert.equal(view.summary.restSeconds, 70);
    assert.equal(view.summary.totalSeconds, 230, 'the session is 3:50: work and rest are parts under it');
    assert.equal(view.summary.skipped, 0);
    assert.deepEqual(view.progress, { completed: 8, total: 8 });
});

test('a pause keeps what is left, and the round does not run while it is paused', () => {
    let a = startInterval(tabata(), T0);
    a = pauseInterval(a, T0 + 5_000);
    assert.equal(a.endsAt, null, 'no deadline is running');
    assert.equal(a.pausedLeft, 15_000);

    const paused = intervalView(a, { now: T0 + 60_000 });
    assert.ok(paused);
    assert.equal(paused.paused, true);
    assert.equal(paused.remainingSeconds, 15, 'the clock is stopped, not restarted');

    /* Time passing while paused settles nothing. */
    assert.equal(intervalLogOf(settleInterval(a, T0 + 90_000)).length, 0);

    a = resumeInterval(a, T0 + 90_000);
    assert.equal(a.endsAt, T0 + 105_000);
    assert.equal(intervalView(a, { now: T0 + 90_000 })?.paused, false);
});

test('«تخطّي» in work logs the round as skipped and keeps the time it ran', () => {
    let a = startInterval(tabata(), T0);
    a = skipInterval(a, T0 + 8_000);
    const log = intervalLogOf(a);
    assert.equal(log.length, 1);
    assert.equal(log[0].skipped, true, 'the summary must not claim a round that was not done');
    assert.equal(log[0].finishedAt - log[0].startedAt, 8_000, 'and must not pretend it never happened');
    assert.equal(a.phase, 'rest', 'the rest follows the round, skipped or not');

    const view = intervalView(a, { now: T0 + 9_000 });
    assert.ok(view);
    assert.equal(view.summary.skipped, 1);
    assert.equal(view.summary.workSeconds, 8);
});

test('«تخطّي» in rest starts the next round now, and the rest taken is what it was', () => {
    let a = startInterval(tabata(), T0);
    a = settleInterval(a, T0 + 20_000);
    a = skipInterval(a, T0 + 24_000);
    assert.equal(a.phase, 'work');
    assert.equal(roundOf(a), 2);
    assert.equal(a.endsAt, T0 + 44_000);
    assert.equal(intervalLogOf(a)[0].restMs, 4_000);
});

test('«إنهاء» mid-round ends the session and marks the round it cut short', () => {
    let a = startInterval(tabata(), T0);
    a = finishInterval(a, T0 + 12_000);
    assert.ok(a.summaryAt);
    const log = intervalLogOf(a);
    assert.equal(log.length, 1);
    assert.equal(log[0].skipped, true);
    assert.equal(log[0].finishedAt - log[0].startedAt, 12_000);
    const view = intervalView(a, { now: T0 + 12_000 });
    assert.ok(view);
    assert.equal(view.phase, 'summary');
    assert.equal(view.summary.rounds, 1);
    assert.equal(view.summary.totalSeconds, 12);
});

test('the plan can be edited only before the first round', () => {
    const a = tabata();
    const edited = editIntervalPlan(a, { workSec: 40, restSec: 20, rounds: 5 });
    assert.equal(planOf(edited)?.workSec, 40);
    assert.equal(planOf(edited)?.restSec, 20);
    assert.equal(planOf(edited)?.rounds, 5);

    const running = startInterval(edited, T0);
    const late = editIntervalPlan(running, { workSec: 10 });
    assert.equal(planOf(late)?.workSec, 40, 'a plan is not rewritten under a round that already started');

    const done = finishInterval(running, T0 + 1_000);
    assert.equal(planOf(editIntervalPlan(done, { rounds: 9 }))?.rounds, 5, 'nor after the session is over');
});

test('a round writes no weight, no reps and no RIR anywhere', () => {
    let a = startInterval(tabata(), T0);
    a = settleInterval(a, T0 + 230_000);
    assert.equal(a.session.entries[0].sets.length, 0, 'the resistance log stays empty');
    const allowed = ['finishedAt', 'n', 'restMs', 'skipped', 'startedAt'];
    for (const round of intervalLogOf(a)) {
        assert.deepEqual(Object.keys(round).filter((k) => !allowed.includes(k)), [], `round ${round.n} carries only its own stamps`);
        assert.equal((round as unknown as Record<string, unknown>).weight, undefined);
        assert.equal((round as unknown as Record<string, unknown>).reps, undefined);
    }
    const view = intervalView(a, { now: T0 + 230_000 });
    assert.ok(view);
    const summary = view.summary as unknown as Record<string, unknown>;
    assert.equal(summary.weight, undefined);
    assert.equal(summary.reps, undefined);
    assert.equal(summary.volume, undefined);
});

test('a reload in the middle of a round comes back to the same round with the time left', () => {
    const a = settleInterval(startInterval(tabata(), T0), T0 + 20_000 + 3_000);
    const snapshot = { ...emptySnapshot(), active: a };
    const loaded = normalizeSnapshot(snapshot as never);
    assert.ok(loaded.active, 'the session survives a reload');
    assert.equal(loaded.active?.session.mode, 'interval');
    assert.equal(loaded.active?.session.rounds?.rounds, 8);
    assert.equal(roundOf(loaded.active as Active), 1);
    assert.equal(loaded.active?.phase, 'rest');
    assert.equal(intervalLogOf(loaded.active as Active).length, 1);
    const view = intervalView(loaded.active as Active, { now: T0 + 24_000 });
    assert.ok(view);
    assert.equal(view.phase, 'rest');
    assert.equal(view.remainingSeconds, 6);
});

test('a closed interval session with rounds is a session that happened', () => {
    let a = startInterval(tabata(), T0);
    a = settleInterval(a, T0 + 60_000);
    const closed = { ...a.session, end: T0 + 60_000 };
    const snapshot = { ...emptySnapshot(), active: null, sessions: [closed] };
    const loaded = normalizeSnapshot(snapshot as never);
    assert.equal(loaded.sessions.length, 1);
    assert.equal(loaded.sessions[0].intervalLog?.length, 2, 'two rounds are in the history');
    assert.equal(loaded.sessions[0].entries[0].sets.length, 0);
});

test('a plan with no rest between rounds: the next round starts the moment the last one ends', () => {
    const a = startInterval(editIntervalPlan(tabata(), { workSec: 20, restSec: 0, rounds: 3 }), T0);
    const afterOne = settleInterval(a, T0 + 20_000);
    assert.equal(afterOne.phase, 'work', 'no rest stage exists when the plan has none');
    assert.equal(roundOf(afterOne), 2);
    assert.equal(afterOne.endsAt, T0 + 40_000, 'the next round begins exactly where the last one ended');
    assert.equal(intervalLogOf(afterOne)[0].restMs, 0, 'and the rest is recorded as the zero it was');

    const view = intervalView(afterOne, { now: T0 + 21_000 });
    assert.ok(view);
    assert.equal(view.restSeconds, 0);
    assert.equal(view.remainingSeconds, 19);
});

test('the plan is capped at 1..99 rounds in the rule, not in a screen', () => {
    assert.equal(planOf(editIntervalPlan(tabata(), { rounds: 0 }))?.rounds, 1);
    assert.equal(planOf(editIntervalPlan(tabata(), { rounds: 400 }))?.rounds, 99);
    assert.equal(planOf(editIntervalPlan(tabata(), { rounds: 12 }))?.rounds, 12);
    const built = newIntervalSession({ plan: { workSec: 30, restSec: 15, rounds: 500 }, name: 'x', exId: 'cardio-bike', at: T0 });
    assert.equal(planOf(built)?.rounds, 99);
});

test('an interval session is named after a cardio or timed movement, or after itself', () => {
    const lookup = (id: string) => ({
        'cardio-bike': { name: { en: 'Stationary bike', ar: 'دراجة ثابتة' }, group: 'cardio', unit: 'reps' },
        'side-plank': { name: { en: 'Side plank', ar: 'بلانك جانبي' }, group: 'core', unit: 'sec' },
        'bench-press': { name: { en: 'Barbell bench press', ar: 'بنش برس بالبار' }, group: 'chest', unit: 'reps' },
    } as Record<string, { name: { en: string; ar: string }; group: string; unit: string }>)[id];

    assert.equal(intervalTitleName([{ exId: 'cardio-bike' }], 'ar', 'فترات', lookup), 'دراجة ثابتة', 'cardio names the session');
    assert.equal(intervalTitleName([{ exId: 'bench-press' }, { exId: 'side-plank' }], 'en', 'Intervals', lookup), 'Side plank', 'a hold names it too, even behind a press');
    assert.equal(intervalTitleName([{ exId: 'bench-press' }], 'ar', 'فترات', lookup), 'فترات', 'weights never name an interval session');
    assert.equal(intervalTitleName([], 'en', 'Intervals', lookup), 'Intervals', 'and neither does an empty suggestion');
});

test('the preset name goes with the preset numbers', () => {
    const a = tabata();
    assert.equal(planOf(a)?.template, 'tabata', 'the door opens on Tabata');
    const changed = editIntervalPlan(a, { workSec: 10, restSec: 0, rounds: 2 });
    assert.equal(planOf(changed)?.template, undefined, 'a 10/0 x 2 plan is not Tabata');
    const back = editIntervalPlan(changed, { workSec: 20, restSec: 10, rounds: 8 });
    assert.equal(planOf(back)?.template, 'tabata', 'and it is Tabata again when the numbers are');
});

/* ---- the two presses at the end of a counter (the review batch of 14 Dec) ----
 *
 * The tick repaints every half second. A counter that runs out inside that window
 * has already moved the session on, while the button in front of the person still
 * belongs to the phase before it. Both presses are read against the state at the
 * press, and a press drawn against a phase that has ended changes nothing.
 */

test('a «تخطّي» drawn before the counter ran out is refused, and the rest keeps its seconds', () => {
    const running = startInterval(tabata(), T0);
    /* The screen drew this phase: work, round 1, ending at T0 + 20 s. */
    const drawn = stampOf(running);
    assert.deepEqual(drawn, { phase: 'work', round: 1, endsAt: T0 + 20_000 });

    /* The finger lands 1 ms after that deadline, before the tick has redrawn. */
    const after = skipInterval(running, T0 + 20_001, drawn);
    assert.equal(after.phase, 'rest', 'the round that ran its twenty seconds is followed by its rest');
    assert.equal(roundOf(after), 1, 'and the round in play is the one that just finished');
    assert.equal(after.endsAt, T0 + 30_000, 'the rest keeps the thirty-second mark it was always going to');
    const log = intervalLogOf(after);
    assert.equal(log.length, 1);
    assert.equal(log[0].skipped, undefined, 'the round that ran is not a skipped round');
    assert.equal(log[0].finishedAt - log[0].startedAt, 20_000);
    assert.equal(log[0].restMs, undefined, 'and the rest it began has not been cut to a millisecond');
    assert.equal(intervalView(after, { now: T0 + 20_001 })?.remainingSeconds, 10, 'ten seconds of rest are left');
});

test('a «تخطّي» drawn against the phase in front of the person still ends it', () => {
    /* The same command, drawn from the rest it is actually about. */
    const resting = settleInterval(startInterval(tabata(), T0), T0 + 20_000);
    const drawn = stampOf(resting);
    assert.deepEqual(drawn, { phase: 'rest', round: 1, endsAt: T0 + 30_000 });
    const after = skipInterval(resting, T0 + 24_000, drawn);
    assert.equal(after.phase, 'work');
    assert.equal(roundOf(after), 2, 'the next round starts');
    assert.equal(after.endsAt, T0 + 44_000);
    assert.equal(intervalLogOf(after)[0].restMs, 4_000, 'with the four seconds of rest it took');
});

test('a «إنهاء» drawn before the counter ran out leaves the session to its own end', () => {
    const running = startInterval(tabata(), T0);
    const drawn = stampOf(running);
    const after = finishInterval(running, T0 + 20_001, drawn);
    assert.equal(after.summaryAt, null, 'the session is not ended by a press meant for a phase that ended');
    assert.equal(after.phase, 'rest');
    assert.equal(intervalLogOf(after).length, 1);
    assert.equal(intervalLogOf(after)[0].skipped, undefined, 'and the round that finished is not marked skipped');
    assert.equal(roundsRun(running, T0 + 20_001), 1, 'the rounds a screen counts at that moment include it');
    assert.equal(roundsRun(running, T0 + 19_999), 0, 'and none before its deadline');
});
