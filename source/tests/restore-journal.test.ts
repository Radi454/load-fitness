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
import { createFakeIndexedDb } from './fake-idb';
import { createNutritionStore } from '../src/features/nutrition/storage/index';
import type { NutritionStore } from '../src/features/nutrition/storage/index';
import { ENTRY_REFERENCE_150 } from '../src/features/nutrition/contracts/fixtures';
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
    return { opId: 'restore-1', id: 'restore-1', mode: 'restore', startedAt: 1, snapshot, nutritionText };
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


/* The resume path against the real nutrition store on a real IndexedDB
 * implementation: the second half must complete, not re-import over its own
 * result and be refused. */
function realStore(): NutritionStore {
    const fake = createFakeIndexedDb();
    let counter = 0;
    return createNutritionStore({
        indexedDB: fake.factory,
        keyRange: fake.keyRange,
        now: () => new Date('2026-12-10T09:00:00.000Z'),
        makeId: () => `resume-${++counter}`,
    });
}

async function nutritionFile(): Promise<string> {
    const source = realStore();
    await source.addEntry(ENTRY_REFERENCE_150);
    const slice = await source.exportBackupSlice({ version: 2 });
    return JSON.stringify({ app: 'load', version: 2, data: slice });
}

test('without an operation id, a resume is refused by the half that already landed', async () => {
    const store = realStore();
    const file = await nutritionFile();
    await store.importBackup(file, 'restore', { sessions: 0, onboarded: false }, { maxVersion: 2 });
    /* This is the flaw the reviewer found: the same file again is refused,
       because the device now holds food. */
    await assert.rejects(store.importBackup(file, 'restore', { sessions: 0, onboarded: false }, { maxVersion: 2 }));
});

test('a resume after the nutrition half landed finishes the workout half and does not double the log', async () => {
    const store = realStore();
    const file = await nutritionFile();
    const opId = 'restore-op-1';
    const journal: RestoreJournal = {
        opId,
        id: opId,
        mode: 'restore',
        startedAt: 1,
        snapshot: targetSnapshot(7),
        nutritionText: file,
    };
    let workout: Snapshot | null = null;
    const io = (die: boolean): RestoreIo => ({
        async writeJournal() { /* the journal is given */ },
        async clearJournal() { /* nothing to clear in this world */ },
        async writeWorkout(snapshot) {
            if (die) throw new Error('killed before the workout half landed');
            workout = snapshot;
        },
        async writeNutrition(text, mode) {
            /* The real import, with the operation id the journal carries. */
            await store.importBackup(text, mode, { sessions: 0, onboarded: false }, { maxVersion: 2, opId });
        },
    });

    await assert.rejects(commitRestore(journal, io(true)), /workout/);
    assert.equal(await store.countEntries(), 1, 'the nutrition half landed');
    assert.equal(workout, null, 'the workout half did not');

    /* Resume: the nutrition database recognises the operation id, so this does
       not try to import over its own result. */
    await finishRestore(journal, io(false));
    assert.ok(workout, 'the workout half landed on resume');
    assert.equal((workout as Snapshot).updatedAt, 7);
    assert.equal(await store.countEntries(), 1, 'the log is not doubled by the resume');
});

test('a nutrition-only file leaves the workout alone and restores the food log', async () => {
    const store = realStore();
    const file = await nutritionFile();
    await store.importBackup(file, 'restore', { sessions: 0, onboarded: false }, { maxVersion: 2 });
    assert.equal(await store.countEntries(), 1);
    /* The file the nutrition screen exports has no workout keys at all. */
    const parsed = JSON.parse(file);
    for (const key of ['sessions', 'templates', 'body', 'checkins', 'cardio', 'active']) {
        assert.equal(key in parsed.data, false, `${key} is not in a nutrition export`);
    }
});
