/* The running session's state machine.
 *
 * These tests pin the rules that decide what the person sees and what reaches the
 * log: a set's duration comes from two stored stamps, rest is a deadline and not
 * a counter, finishing a set is not the same step as recording it, and a retry
 * can never log the same set twice. Every one of them is a place where a timer in
 * a component would have looked right on the screen and been wrong in the log. */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
    confirmSet, currentSet, draftFromLastSession, extendRest, finishSet, isLastSet, logSetFast, positionAfter,
    DUPLICATE_TAP_MS, repsRefusal, restTakenMs, seedDraft, settleExpiredRest, skipRest, startSet, summaryOf, undoLastSet, viewOf,
} from '../src/lib/session-state';
import type { Active, Session, SetLog } from '../src/lib/types';
import { emptySnapshot, normalizeSnapshot } from '../src/lib/storage';
import { lastPerformance } from '../src/lib/plan';

const T0 = 1_000_000;

function setLog(over: Partial<SetLog> = {}): SetLog {
    return { reps: 0, weight: 0, rir: 2, at: 0, done: false, kind: 'work', ...over };
}

/** Two exercises: two work sets of 90 s rest, then one of 60 s. */
function fixture(): Active {
    const session: Session = {
        id: 's-1',
        at: T0,
        name: 'Push',
        entries: [
            { exId: 'bench', sets: [setLog(), setLog()], target: [8, 12], rest: 90, active: 40 },
            { exId: 'fly', sets: [setLog()], target: [10, 15], rest: 60, active: 40 },
        ],
    };
    return {
        session,
        ex: 0,
        set: 0,
        phase: 'ready',
        endsAt: null,
        pausedLeft: null,
        startedAt: T0,
        setStartedAt: null,
        setFinishedAt: null,
        restStartedAt: null,
        restingEx: null,
        restingSet: null,
        draft: null,
    };
}

/* ---------------- the measured path ---------------- */

test('a measured set records the duration between the two stamps, not the time since', () => {
    const started = startSet(fixture(), T0 + 1_000);
    assert.equal(started.phase, 'work');
    assert.equal(started.setStartedAt, T0 + 1_000);

    /* The person leaves the set running for 42 s and presses «خلصت المجموعة». */
    const finished = finishSet(started, T0 + 43_000);
    assert.equal(finished.phase, 'confirm');
    assert.equal(finished.setFinishedAt, T0 + 43_000);
    assert.equal(finished.endsAt, T0 + 43_000 + 90_000, 'the rest starts immediately, for the exercise rest');

    const view = viewOf(finished, T0 + 50_000);
    assert.equal(view.elapsedSetMs, 42_000, 'the set time is fixed when the set finished');
    assert.equal(view.restRemainingMs, 83_000, 'the rest keeps running while the set is confirmed');

    const written = confirmSet(finished, T0 + 52_000, { weight: 60, reps: 8 });
    assert.equal(written.duplicate, false);
    assert.equal(written.set?.startedAt, T0 + 1_000);
    assert.equal(written.set?.finishedAt, T0 + 43_000);
    assert.equal(written.set?.done, true);
    assert.equal(written.set?.weight, 60);
    assert.equal(written.active.phase, 'rest');
    assert.equal(written.active.ex, 0);
    assert.equal(written.active.set, 1, 'the next set is the one the person is on');
});

test('the fast path records a set with no stamps, and it reads as not measured', () => {
    const written = logSetFast(fixture(), T0 + 5_000, { weight: 40, reps: 10 });
    assert.equal(written.set?.done, true);
    assert.equal(written.set?.startedAt, undefined);
    assert.equal(written.set?.finishedAt, undefined);
    assert.equal(written.active.phase, 'rest');
    assert.equal(viewOf(written.active, T0 + 6_000).measured, false);

    const summary = summaryOf({ ...written.active.session, end: T0 + 60_000 }, T0 + 60_000);
    assert.equal(summary.measuredSets, 0);
    assert.equal(summary.unmeasuredSets, 1, 'the summary counts it as unmeasured instead of guessing');
    assert.equal(summary.measuredSetMs, 0);
});

test('editing a set that was already measured keeps its duration', () => {
    const finished = finishSet(startSet(fixture(), T0), T0 + 30_000);
    const first = confirmSet(finished, T0 + 31_000, { weight: 60, reps: 8 });
    const entry = first.active.session.entries[0];
    const recorded = entry.sets[0];

    /* The person goes back and fixes the weight on the set they just recorded. */
    const again = confirmSet({ ...first.active, ex: 0, set: 0 }, T0 + 90_000, { weight: 62.5, reps: 8 });
    assert.equal(again.duplicate, false);
    assert.equal(again.set?.weight, 62.5);
    assert.equal(again.set?.startedAt, recorded.startedAt, 'the measurement it already had is kept');
    assert.equal(again.set?.finishedAt, recorded.finishedAt);
});

/* ---------------- rest ---------------- */

test('rest is a deadline: a rest that passed while the tab was locked is the rest prescribed', () => {
    const written = logSetFast(fixture(), T0, { weight: 40, reps: 10 });
    assert.equal(written.active.endsAt, T0 + 90_000);

    /* The tab is closed for an hour. */
    const settled = settleExpiredRest(written.active, T0 + 3_600_000);
    assert.equal(settled.phase, 'ready');
    assert.equal(settled.session.entries[0].sets[0].restMs, 90_000, 'capped at the deadline, not the hour');
});

test('the rest belongs to the set it followed, across an exercise boundary', () => {
    /* Finish both sets of the first exercise: the rest after the second one
       belongs to exercise 0's second set, even though the person is now on
       exercise 1. */
    const first = logSetFast(fixture(), T0, { weight: 40, reps: 10 });
    const second = logSetFast(first.active, T0 + 100_000, { weight: 40, reps: 10 });
    assert.equal(second.active.ex, 1);
    assert.equal(second.active.restingEx, 0);
    assert.equal(second.active.restingSet, 1);

    const settled = skipRest(second.active, T0 + 100_000 + 20_000);
    assert.equal(settled.session.entries[0].sets[1].restMs, 20_000, 'skipped after 20 s');
    assert.equal(settled.session.entries[0].sets[0].restMs, 90_000, 'the earlier rest was already settled');
    assert.equal(settled.session.entries[1].sets[0].restMs, undefined, 'the next exercise is untouched');
});

test('+30 seconds moves the deadline, and the rest taken grows past the prescribed one', () => {
    const written = logSetFast(fixture(), T0, { weight: 40, reps: 10 });
    const extended = extendRest(written.active, T0 + 89_000);
    assert.equal(extended.endsAt, T0 + 90_000 + 30_000, 'measured from the deadline, not from now');
    assert.equal(restTakenMs(extended.restStartedAt, extended.endsAt, T0 + 120_000), 120_000);
});

test('a zero rest goes straight on to the next set', () => {
    const a = fixture();
    const noRest: Active = { ...a, session: { ...a.session, entries: [{ ...a.session.entries[0], rest: 0 }, a.session.entries[1]] } };
    const written = logSetFast(noRest, T0, { weight: 40, reps: 10 });
    assert.equal(written.active.phase, 'ready');
    assert.equal(written.active.set, 1);
    assert.equal(written.active.endsAt, null, 'nothing to wait for, so no deadline is left behind');
    assert.equal(settleExpiredRest(written.active, T0).phase, 'ready');
});

/* ---------------- one set, once ---------------- */

test('confirming the same set twice records it once', () => {
    const finished = finishSet(startSet(fixture(), T0), T0 + 30_000);
    const first = confirmSet(finished, T0 + 31_000, { weight: 60, reps: 8 });
    assert.equal(first.duplicate, false);

    /* A retry whose answer was lost: the newest state already holds the set, and
       the screen still points at it. Nothing is written a second time. */
    const retry = confirmSet({ ...first.active, ex: 0, set: 0 }, T0 + 40_000, { weight: 60, reps: 8 });
    assert.equal(retry.duplicate, true);
    assert.equal(retry.set?.at, first.set?.at, 'the recorded set is handed back untouched');

    const counted = retry.active.session.entries.flatMap((e) => e.sets).filter((s) => s.done).length;
    assert.equal(counted, 1, 'still one set in the log');
});

test('a fast-path retry does not add a second set', () => {
    const first = logSetFast(fixture(), T0, { weight: 40, reps: 10 });
    const retry = logSetFast({ ...first.active, ex: 0, set: 0 }, T0 + 2_000, { weight: 40, reps: 10 });
    assert.equal(retry.duplicate, true);
    assert.equal(retry.active.session.entries[0].sets.filter((s) => s.done).length, 1);
});

/* ---------------- where the person is ---------------- */

test('the last set of an exercise moves to the next exercise, and the last set of the session finishes it', () => {
    const a = fixture();
    assert.deepEqual(positionAfter({ ...a, ex: 0, set: 0 }), { ex: 0, set: 1, finished: false });
    assert.deepEqual(positionAfter({ ...a, ex: 0, set: 1 }), { ex: 1, set: 0, finished: false });
    assert.deepEqual(positionAfter({ ...a, ex: 1, set: 0 }), { ex: 1, set: 0, finished: true });
    assert.equal(isLastSet({ ...a, ex: 1, set: 0 }), true);
    assert.equal(isLastSet({ ...a, ex: 0, set: 0 }), false);

    const last = logSetFast({ ...a, ex: 1, set: 0 }, T0, { weight: 20, reps: 12 });
    assert.equal(last.active.phase, 'ready', 'no rest after the last set: the screen offers to end the session');
    assert.equal(last.active.endsAt, null);
});

test('a closed screen comes back to the same set, the same draft and the same rest', () => {
    const started = startSet(fixture(), T0);
    const withDraft: Active = { ...started, draft: { weight: 62.5, reps: 6, rir: 1, bodyweight: false, source: 'draft' } };

    /* Ten seconds later the tab is locked; forty more and it is back. */
    const later = viewOf(withDraft, T0 + 50_000);
    assert.equal(later.phase, 'work');
    assert.equal(later.elapsedSetMs, 50_000, 'the set kept counting from its own stamp');
    assert.equal(withDraft.draft?.weight, 62.5, 'the draft is part of the state, so it survived');

    const finished = finishSet(withDraft, T0 + 50_000);
    const resumed = viewOf(finished, T0 + 60_000);
    assert.equal(resumed.restRemainingMs, 80_000, 'the rest is read from the deadline, not restarted');
});

/* ---------------- what the numbers start from ---------------- */

test('the draft wins over the last set in the session, and that wins over the settings', () => {
    const settings = { defaultWeight: 20, defaultReps: 10 };
    const draft = { weight: 62.5, reps: 6, rir: 1, bodyweight: false, source: 'draft' as const };

    assert.deepEqual(
        seedDraft({ draft, kind: 'work', lastSetInSession: { weight: 40, reps: 10 }, settings, target: [8, 12] }),
        draft,
    );
    const fromSession = seedDraft({ kind: 'work', lastSetInSession: { weight: 40, reps: 10, rir: 3 }, settings, target: [8, 12] });
    assert.equal(fromSession.weight, 40);
    assert.equal(fromSession.reps, 10);
    assert.equal(fromSession.source, 'lastSet');

    const fromSettings = seedDraft({ kind: 'work', settings, target: [8, 12] });
    assert.equal(fromSettings.weight, 20);
    assert.equal(fromSettings.reps, 10, 'the setting, not the bottom of the target');
    assert.equal(fromSettings.source, 'settings');

    /* A previous session is offered, never applied on its own. */
    assert.equal(seedDraft({ kind: 'work', settings, target: [8, 12] }).source, 'settings');
    const last = draftFromLastSession({ weight: 60, reps: 8 }, [8, 12]);
    assert.equal(last.weight, 60);
    assert.equal(last.source, 'lastSession');
});

test('a warmup seeds from warmup values, and never from a work set it could write back into', () => {
    const warm = seedDraft({
        kind: 'warmup',
        lastSetInSession: { weight: 60, reps: 8 },
        settings: { defaultWeight: 20, defaultReps: 10 },
        target: [8, 12],
    });
    assert.equal(warm.weight, 30, 'half of the work weight, rounded to the plate step');
    assert.equal(warm.reps, 8, 'the bottom of the rep target');
    assert.equal(warm.source, 'lastSet');
});

/* ---------------- the summary ---------------- */

test('the summary adds measured set time and the rest actually taken, and counts what was not measured', () => {
    const measured = confirmSet(finishSet(startSet(fixture(), T0), T0 + 40_000), T0 + 41_000, { weight: 60, reps: 8 });
    const fast = logSetFast(measured.active, T0 + 200_000, { weight: 40, reps: 10 });
    const closed: Session = { ...fast.active.session, end: T0 + 300_000 };
    const summary = summaryOf(closed, T0 + 300_000);

    assert.equal(summary.totalMs, 300_000);
    assert.equal(summary.measuredSetMs, 40_000);
    assert.equal(summary.measuredSets, 1);
    assert.equal(summary.unmeasuredSets, 1);
    assert.equal(summary.restMs, 90_000, 'the first rest ran to its deadline before the next set started');
});

test('the current set is the one the state points at, and it is never invented', () => {
    const a = fixture();
    assert.equal(currentSet(a)?.entry.exId, 'bench');
    assert.equal(currentSet({ ...a, ex: 9 })?.set, undefined);
});

/* ---------------- undo ---------------- */

test('undo takes the last recorded set back out, with the time it was measured for', () => {
    const measured = confirmSet(finishSet(startSet(fixture(), T0), T0 + 40_000), T0 + 41_000, { weight: 60, reps: 8 });
    const second = logSetFast(measured.active, T0 + 200_000, { weight: 62.5, reps: 6 });
    assert.equal(second.active.session.entries[0].sets.filter((s) => s.done).length, 2);

    const undone = undoLastSet(second.active);
    const sets = undone.session.entries[0].sets;
    assert.equal(sets[1].done, false, 'the last set is back to not recorded');
    assert.equal(sets[1].reps, 6, 'the numbers it was logged with stay on the row');
    assert.equal(sets[1].weight, 62.5);
    assert.equal(sets[1].startedAt, undefined);
    assert.equal(sets[1].finishedAt, undefined);
    assert.equal(sets[1].restMs, undefined, 'the rest it started went with it');
    assert.equal(sets[0].done, true, 'the set before it is untouched');
    assert.equal(sets[0].startedAt, T0, 'and keeps its measurement');
    assert.equal(undone.ex, 0);
    assert.equal(undone.set, 1, 'the person is on the set they took back');
    assert.equal(undone.phase, 'ready');
    assert.equal(undone.endsAt, null, 'no rest is left running for a set that is not recorded');
    assert.equal(undone.draft, null, 'the inputs seed again from the newest numbers');

    /* Undo again takes the one before it. */
    const again = undoLastSet(undone);
    assert.equal(again.session.entries[0].sets.filter((s) => s.done).length, 0);
    assert.equal(again.set, 0);
});

test('undo with nothing recorded changes nothing, so no write is made', () => {
    const a = fixture();
    assert.equal(undoLastSet(a), a, 'the same state comes back, which is how the store knows not to write');
});

/* ---------------- the old log ---------------- */

test('a session from the old log has no timings, and the summary says so instead of zero', () => {
    /* Every set recorded before gym mode: reps, weight, rir, at, done, kind. */
    const legacy = fixture();
    const old: Session = {
        ...legacy.session,
        end: T0 + 600_000,
        entries: legacy.session.entries.map((e) => ({
            ...e,
            sets: e.sets.map((s) => ({ ...s, done: true, at: T0 + 1_000 })),
        })),
    };
    const summary = summaryOf(old, T0 + 600_000);
    assert.equal(summary.measuredSets, 0);
    assert.equal(summary.unmeasuredSets, 3);
    assert.equal(summary.measuredSetMs, 0, 'no duration is invented for a set that was never measured');
    assert.equal(summary.restMs, 0);
    assert.equal(summary.totalMs, 600_000);

    /* A session that mixes the two counts each side for what it is. */
    const mixed = confirmSet(finishSet(startSet(fixture(), T0), T0 + 30_000), T0 + 31_000, { weight: 60, reps: 8 });
    const both = summaryOf({ ...mixed.active.session, end: T0 + 100_000 }, T0 + 100_000);
    assert.equal(both.measuredSets, 1);
    assert.equal(both.unmeasuredSets, 0);
    assert.equal(both.measuredSetMs, 30_000);
});

/* ---------------- one tap, one set ---------------- */

test('a double tap records one set, and a deliberate second set is still recorded', () => {
    const first = logSetFast(fixture(), T0, { weightKg: 40, reps: 10 });
    assert.equal(first.duplicate, false);

    /* The second press of a double tap, 150 ms later, on the next index with the
       same numbers: same intent, nothing written, and the rest keeps running. */
    const tap = logSetFast(first.active, T0 + 150, { weightKg: 40, reps: 10 });
    assert.equal(tap.duplicate, true);
    assert.equal(tap.active, first.active, 'the state does not move, so nothing is written again');
    assert.equal(tap.active.session.entries[0].sets.filter((s) => s.done).length, 1);

    /* Two deliberate identical sets, a real interval apart: both are recorded. */
    const later = logSetFast(first.active, T0 + 40_000, { weightKg: 40, reps: 10 });
    assert.equal(later.duplicate, false);
    assert.equal(later.active.session.entries[0].sets.filter((s) => s.done).length, 2);
});

test('the window is DUPLICATE_TAP_MS: inside it the tap is swallowed, at and past it the set is recorded', () => {
    const first = logSetFast(fixture(), T0, { weightKg: 40, reps: 10 });

    const inside = logSetFast(first.active, T0 + DUPLICATE_TAP_MS - 1, { weightKg: 40, reps: 10 });
    assert.equal(inside.duplicate, true, 'one millisecond inside the window');

    const edge = logSetFast(first.active, T0 + DUPLICATE_TAP_MS, { weightKg: 40, reps: 10 });
    assert.equal(edge.duplicate, false, 'the window is half-open: at its edge the set is real');
    assert.equal(edge.active.session.entries[0].sets.filter((s) => s.done).length, 2);
});

test('a double tap with different numbers is a real second set', () => {
    const first = logSetFast(fixture(), T0, { weightKg: 40, reps: 10 });
    const changed = logSetFast(first.active, T0 + 150, { weightKg: 42.5, reps: 10 });
    assert.equal(changed.duplicate, false, 'the person changed something, so it is not the same intent');
    assert.equal(changed.active.session.entries[0].sets.filter((s) => s.done).length, 2);
});

test('a double tap on the confirm button records one set, measured once', () => {
    const finished = finishSet(startSet(fixture(), T0), T0 + 30_000);
    const first = confirmSet(finished, T0 + 31_000, { weightKg: 60, reps: 8 });
    assert.equal(first.duplicate, false);

    const again = confirmSet(first.active, T0 + 31_150, { weightKg: 60, reps: 8 });
    assert.equal(again.duplicate, true);
    assert.equal(again.active.session.entries[0].sets.filter((s) => s.done).length, 1);
    assert.equal(summaryOf({ ...again.active.session, end: T0 + 60_000 }, T0 + 60_000).measuredSets, 1);
});

test('a patch may name the unit: weightKg wins over a bare weight', () => {
    const written = logSetFast(fixture(), T0, { weight: 45, weightKg: 20.4, reps: 8 });
    assert.equal(written.set?.weight, 20.4, 'the kilograms the log keeps, not the pounds on the screen');
});

/* ---------------- the state survives a reload ---------------- */

test('a running measured set survives a save and a load with its clock intact', () => {
    const started = startSet(fixture(), T0);
    const snapshot = { ...emptySnapshot(), active: started };
    /* What the device does: JSON into IndexedDB, out again, through the loader. */
    const reloaded = normalizeSnapshot(JSON.parse(JSON.stringify(snapshot)));
    assert.ok(reloaded.active, 'the open session is still open');
    assert.equal(reloaded.active?.setStartedAt, T0, 'the set kept the stamp it started at');
    assert.equal(reloaded.active?.phase, 'work');

    const view = viewOf(reloaded.active!, T0 + 45_000);
    assert.equal(view.elapsedSetMs, 45_000, 'the clock reads the elapsed time, not zero');
});

test('a running rest survives a save and a load with its deadline intact', () => {
    const logged = logSetFast(fixture(), T0, { weightKg: 40, reps: 10 });
    const reloaded = normalizeSnapshot(JSON.parse(JSON.stringify({ ...emptySnapshot(), active: logged.active })));
    const view = viewOf(reloaded.active!, T0 + 10_000);
    assert.equal(view.phase, 'rest');
    assert.equal(view.restRemainingMs, 80_000, 'ten seconds of the ninety second rest are gone, not all of it');
    assert.equal(reloaded.active?.restingEx, 0);
    assert.equal(reloaded.active?.restingSet, 0);
});

test('a draft chosen before a reload is the draft the screen comes back to', () => {
    const started = startSet(fixture(), T0);
    const withDraft = { ...started, draft: { weight: 20.4, reps: 8, rir: 2, bodyweight: false, source: 'draft' as const } };
    const reloaded = normalizeSnapshot(JSON.parse(JSON.stringify({ ...emptySnapshot(), active: withDraft })));
    assert.deepEqual(reloaded.active?.draft, withDraft.draft);
});

/* ---------------- the unit the numbers are in ---------------- */

test('the draft and the settings are kilograms, and the log keeps what the draft says', () => {
    /* 45 lb is 20.4 kg. The settings, the draft and SetLog.weight are all kg; the
       conversion happens at the edge, where the display number is read. */
    const draft = seedDraft({ kind: 'work', settings: { defaultWeight: 20.4, defaultReps: 10 }, target: [8, 12] });
    assert.equal(draft.weight, 20.4, 'the default weight is already kilograms');

    const written = logSetFast(fixture(), T0, { weightKg: draft.weight, reps: draft.reps });
    assert.equal(written.set?.weight, 20.4, '45 lb is logged as 20.4 kg, and reads back as 45 lb');
});

/* ---------------- reps are whole ---------------- */

test('a fractional rep count is refused, not rounded, and nothing is written', () => {
    const before = fixture();
    const refused = logSetFast(before, T0, { weightKg: 40, reps: 13.5 });
    assert.equal(refused.refused, 'fractional_reps');
    assert.equal(refused.set, null);
    assert.equal(refused.duplicate, false);
    assert.equal(refused.active, before, 'the state does not move');
    assert.equal(refused.active.session.entries[0].sets.filter((s) => s.done).length, 0, 'and no set is recorded');

    /* The same on the measured path, where the confirmation is the write. */
    const finished = finishSet(startSet(fixture(), T0), T0 + 30_000);
    const measured = confirmSet(finished, T0 + 31_000, { weightKg: 60, reps: 13.5 });
    assert.equal(measured.refused, 'fractional_reps');
    assert.equal(measured.active.session.entries[0].sets.filter((s) => s.done).length, 0);
});

test('whole reps are written, and what the refusal lets through is a number the person typed', () => {
    assert.equal(repsRefusal(13.5), 'fractional_reps');
    assert.equal(repsRefusal(13), null);
    assert.equal(repsRefusal(0), null, 'a set of zero reps is a number a person can mean');
    assert.equal(repsRefusal(-1), 'invalid_reps');
    assert.equal(repsRefusal(Number.NaN), 'invalid_reps');
    assert.equal(repsRefusal(undefined), null, 'no rep count in the patch leaves the draft its own count');

    const written = logSetFast(fixture(), T0, { weightKg: 40, reps: 13 });
    assert.equal(written.refused, null);
    assert.equal(written.set?.reps, 13, 'the number that was typed, not a rounded one');
});

test('a set the person started and finished keeps its duration when the write is the one-tap one', () => {
    /* The screen picks the write path, and the summary must not be able to tell:
       a set that was started and finished was measured, whether the numbers came
       through the confirm or through the one-tap log. */
    const started = startSet(fixture(), T0);
    const finished = finishSet(started, T0 + 1_500);
    const written = logSetFast(finished, T0 + 1_600, { weightKg: 20, reps: 10 });

    const closed: Session = { ...written.active.session, end: T0 + 5_000 };
    const summary = summaryOf(closed, T0 + 5_000);
    assert.equal(summary.measuredSets, 1, 'the set was measured');
    assert.equal(summary.unmeasuredSets, 0);
    assert.equal(summary.measuredSetMs, 1_500, 'the duration the two stamps carry');
    assert.equal(summary.restMs, 100, 'the rest began at the finish and was settled by the log');
    assert.equal(summary.totalMs, 5_000, 'from the session stamp to the end');

    /* And a set nobody started still carries no duration at all. */
    const untouched = logSetFast(fixture(), T0, { weight: 40, reps: 10 });
    const plain = summaryOf({ ...untouched.active.session, end: T0 + 5_000 }, T0 + 5_000);
    assert.equal(plain.measuredSets, 0);
    assert.equal(plain.unmeasuredSets, 1);
    assert.equal(plain.measuredSetMs, 0);
});

/* ---------------- the old log feeds last time ---------------- */

test('a session logged before gym mode still answers «آخر مرة» for its exercise', () => {
    /* What the screen reads: lastPerformance over the stored sessions, matched by
       the exercise on the set the person is on. A pre-gym session carries no
       timing, and that has nothing to do with whether it answers. */
    const old: Session = {
        id: 'old-log',
        at: T0 - 86_400_000,
        end: T0 - 86_400_000 + 2_700_000,
        name: 'Old session',
        entries: [
            { exId: 'bench-press', target: [8, 10], rest: 120, active: 40, sets: [{ reps: 8, weight: 60, rir: 2, at: T0 - 86_000_000, done: true, kind: 'work' }] },
        ],
    };
    const last = lastPerformance([old], 'bench-press', 'work', 0);
    assert.equal(last?.weight, 60);
    assert.equal(last?.reps, 8);
    assert.equal(lastPerformance([old], 'barbell-row', 'work', 0), null, 'an exercise the old log never trained has no last time');
});

/* ---------------- the three numbers on the summary ---------------- */

test('two measured sets add up, and the session and rest numbers agree with them', () => {
    /* The measured flow, twice: start, finish a second and a half later, confirm,
       skip the rest, and the same again. The summary is built from the closed
       session, so this is exactly what it has to read. */
    const first = confirmSet(finishSet(startSet(fixture(), T0), T0 + 1_500), T0 + 1_600, { weightKg: 20, reps: 10 });
    const rested = skipRest(first.active, T0 + 2_000);
    const second = confirmSet(finishSet(startSet(rested, T0 + 3_000), T0 + 4_500), T0 + 4_600, { weightKg: 20, reps: 10 });

    const closed: Session = { ...second.active.session, end: T0 + 5_000 };
    const summary = summaryOf(closed, T0 + 5_000);
    assert.equal(summary.measuredSets, 2, 'both sets were measured');
    assert.equal(summary.unmeasuredSets, 0);
    assert.equal(summary.measuredSetMs, 3_000, 'a second and a half twice');
    assert.equal(summary.restMs, 500, 'the rest began when the set finished, and was skipped half a second later');
    assert.equal(summary.totalMs, 5_000, 'from the session stamp to the end');

    /* And the stored sets carry the stamps the summary adds up, so nothing is
       being recovered from a counter that only lives on screen. */
    const stored = closed.entries.flatMap((e) => e.sets).filter((s) => s.done);
    assert.equal(stored.length, 2);
    for (const set of stored) {
        assert.equal(typeof set.startedAt, 'number');
        assert.equal(typeof set.finishedAt, 'number');
        assert.ok((set.finishedAt as number) > (set.startedAt as number));
    }
});
