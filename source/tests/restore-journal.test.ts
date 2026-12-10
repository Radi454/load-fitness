/* The two-database restore, tested for interruption rather than for the happy
 * path. The workout half lives in load-db and the nutrition half in
 * load-nutrition, so a restore is a journaled write: the end state is named in
 * the journal before either half is touched, and the next open finishes it.
 *
 * The property under test: kill the page at any step, reopen, and the device
 * ends on the complete old state or the complete new state, never a mix, and
 * running it twice does not double anything. */
import test from 'node:test';
import assert from 'node:assert/strict';

import { commitRestore, finishRestore, emptySnapshot } from '../src/lib/storage';
import type { RestoreIo, RestoreJournal } from '../src/lib/storage';
import { isFreshDevice } from '../src/features/nutrition/contracts/backup';
import type { Snapshot } from '../src/lib/types';

/* A device as two databases plus the journal, in memory. */
type World = {
    workout: Snapshot;
    nutrition: string[];
    journal: RestoreJournal | null;
    /* Which step to throw at, to stand in for the page dying there. */
    dieAt?: 'journal' | 'nutrition' | 'workout' | 'clear';
};

function world(): World {
    return { workout: emptySnapshot(), nutrition: [], journal: null };
}

function io(w: World, mode: 'restore' | 'merge' = 'restore'): RestoreIo {
    return {
        async writeJournal(journal) {
            if (w.dieAt === 'journal') throw new Error('killed before the journal landed');
            w.journal = journal;
        },
        async clearJournal() {
            if (w.dieAt === 'clear') throw new Error('killed before the journal cleared');
            w.journal = null;
        },
        async writeNutrition(text, m) {
            if (w.dieAt === 'nutrition') throw new Error('killed in the nutrition half');
            /* A restore replaces; a merge adds what is not there, by stable id. */
            if (m === 'restore') w.nutrition = [text];
            else if (!w.nutrition.includes(text)) w.nutrition.push(text);
        },
        async writeWorkout(snapshot) {
            if (w.dieAt === 'workout') throw new Error('killed in the workout half');
            w.workout = snapshot;
        },
    };
}

function targetSnapshot(updatedAt: number): Snapshot {
    return { ...emptySnapshot(), sessions: [], updatedAt, settings: { ...emptySnapshot().settings, onboarded: true } };
}

function journalOf(snapshot: Snapshot, nutritionText: string | null = 'FILE'): RestoreJournal {
    return { id: 'restore-1', mode: 'restore', startedAt: 1, snapshot, nutritionText };
}

test('a restore that finishes writes both halves and clears the journal', async () => {
    const w = world();
    await commitRestore(journalOf(targetSnapshot(7)), io(w));
    assert.equal(w.workout.updatedAt, 7);
    assert.deepEqual(w.nutrition, ['FILE']);
    assert.equal(w.journal, null);
});

test('killed before the journal landed: the device stays wholly on the old state', async () => {
    const w = world();
    const before = w.workout;
    w.dieAt = 'journal';
    await assert.rejects(commitRestore(journalOf(targetSnapshot(7)), io(w)));
    assert.equal(w.journal, null, 'no journal to finish');
    assert.equal(w.workout, before, 'workout untouched');
    assert.deepEqual(w.nutrition, [], 'nutrition untouched');
});

test('killed in the nutrition half: the journal is cleared, nothing is written', async () => {
    const w = world();
    const before = w.workout;
    w.dieAt = 'nutrition';
    await assert.rejects(commitRestore(journalOf(targetSnapshot(7)), io(w)));
    assert.equal(w.journal, null, 'nothing half-done is left to finish');
    assert.equal(w.workout, before);
    assert.deepEqual(w.nutrition, []);
});

test('killed in the workout half: the next open finishes it, and the result is the new state', async () => {
    const w = world();
    w.dieAt = 'workout';
    await assert.rejects(commitRestore(journalOf(targetSnapshot(7)), io(w)));
    assert.ok(w.journal, 'the journal survives, so the restore can be finished');

    w.dieAt = undefined;
    await finishRestore(w.journal as RestoreJournal, io(w));
    assert.equal(w.workout.updatedAt, 7, 'the workout half landed on reopen');
    assert.deepEqual(w.nutrition, ['FILE']);
    assert.equal(w.journal, null);
});

test('finishing the same journal twice does not double the nutrition half', async () => {
    const w = world();
    const journal = journalOf(targetSnapshot(7));
    await commitRestore(journal, io(w));
    await finishRestore(journal, io(w));
    await finishRestore(journal, io(w));
    assert.deepEqual(w.nutrition, ['FILE'], 'a restore replaces, so replaying it is the same state');
    assert.equal(w.workout.updatedAt, 7);
});

test('a merge journal replayed twice adds nothing the second time', async () => {
    const w = world();
    const journal: RestoreJournal = { ...journalOf(targetSnapshot(9), 'FILE'), mode: 'merge' };
    await commitRestore(journal, io(w, 'merge'));
    await finishRestore(journal, io(w, 'merge'));
    assert.deepEqual(w.nutrition, ['FILE'], 'the file is not applied twice');
    assert.equal(w.workout.updatedAt, 9);
});

test('a fresh device means empty in every place a person can have put something', () => {
    assert.equal(isFreshDevice({ sessions: 0, foodEntries: 0 }), true);
    assert.equal(isFreshDevice({ sessions: 0, foodEntries: 0, onboarded: true }), true, 'setup done, no data');
    for (const key of ['templates', 'cardio', 'body', 'checkins', 'active', 'savedMeals', 'typedFoods'] as const) {
        assert.equal(isFreshDevice({ sessions: 0, foodEntries: 0, [key]: 1 }), false, `${key} counts as data`);
    }
    assert.equal(isFreshDevice({ sessions: 1, foodEntries: 0 }), false);
    assert.equal(isFreshDevice({ sessions: 0, foodEntries: 1 }), false);
});
