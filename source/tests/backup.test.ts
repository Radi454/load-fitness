import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeSnapshot, parseBackup, restoreSnapshot } from '../src/lib/storage';
import { emptySnapshot } from '../src/lib/storage';
import { DEFAULT_SETTINGS } from '../src/lib/types';
import type { Session, Snapshot } from '../src/lib/types';

const session = (id: string): Session => ({
    id, at: 1, name: 'x', entries: [{ exId: 'bench-press', target: [8, 10], rest: 120, active: 40, sets: [{ reps: 8, weight: 60, rir: 2, at: 1, done: true, kind: 'work' }] }],
});

const device: Snapshot = {
    ...emptySnapshot(),
    settings: { ...DEFAULT_SETTINGS, lang: 'ar', onboarded: true },
    sessions: [session('device-1')],
};

const file: Snapshot = {
    ...emptySnapshot(),
    settings: { ...DEFAULT_SETTINGS, lang: 'en', unit: 'lb', onboarded: true },
    sessions: [session('file-1')],
};

test('merge adds history and keeps the settings of the device it runs on', () => {
    const { next, added } = mergeSnapshot(device, file);
    assert.equal(added.sessions, 1);
    assert.equal(next.settings.lang, 'ar', 'the device keeps its language');
    assert.equal(next.settings.unit, 'kg', 'the device keeps its units');
    assert.deepEqual(next.sessions.map((s) => s.id).sort(), ['device-1', 'file-1']);
});

test('merging the same file twice changes nothing the second time', () => {
    const once = mergeSnapshot(device, file).next;
    const twice = mergeSnapshot(once, file);
    assert.equal(twice.added.sessions, 0);
    assert.equal(twice.next.sessions.length, 2);
});

test('restore brings the file settings back', () => {
    const restored = restoreSnapshot(file);
    assert.equal(restored.settings.lang, 'en');
    assert.equal(restored.settings.unit, 'lb');
    assert.deepEqual(restored.sessions.map((s) => s.id), ['file-1']);
});

test('a backup file is validated before anything is written', () => {
    assert.equal(parseBackup('{').ok, false);
    assert.equal(parseBackup(JSON.stringify({ nope: true })).ok, false);
    const good = parseBackup(JSON.stringify({ app: 'load', version: 2, data: { settings: { lang: 'ar' }, sessions: [session('s1')] } }));
    assert.equal(good.ok, true);
    if (good.ok) assert.equal(good.snapshot.sessions.length, 1);
});

test('the workout half is refused field by field, not only by its outer shape', () => {
    const badSet = parseBackup(JSON.stringify({
        app: 'load', version: 2,
        data: { sessions: [{ id: 's1', at: 1, entries: [{ exId: 'bench-press', sets: [{ reps: 8 }] }] }] },
    }));
    assert.equal(badSet.ok, false);
    if (!badSet.ok) {
        assert.equal(badSet.error, 'invalid');
        assert.match(badSet.detail ?? '', /sessions\[0\]\.entries\[0\]\.sets\[0\]/);
    }

    const badSetting = parseBackup(JSON.stringify({ app: 'load', version: 2, data: { settings: { unit: 'stone' } } }));
    assert.equal(badSetting.ok, false);
    if (!badSetting.ok) assert.match(badSetting.detail ?? '', /settings\.unit/);

    const badActive = parseBackup(JSON.stringify({ app: 'load', version: 2, data: { active: { session: { entries: 'nope' } } } }));
    assert.equal(badActive.ok, false);

    /* The same file with readable records still parses. */
    const good = parseBackup(JSON.stringify({ app: 'load', version: 2, data: { sessions: [session('s1')] } }));
    assert.equal(good.ok, true);
});

/* ---------------- the settings gym mode adds ---------------- */

test('a file may not put a number that is not a number in the gym-mode settings', () => {
    const file = (settings: Record<string, unknown>) => JSON.stringify({
        app: 'load',
        version: 2,
        exportedAt: '2026-12-11T00:00:00.000Z',
        data: { settings, sessions: [], templates: [], body: [], checkins: [], cardio: [] },
    });

    /* The three fields are new, and a restore is the only way a foreign value can
       reach them: the settings screen cannot type a string into a number. */
    const bad = parseBackup(file({ lang: 'ar', defaultWeight: 'heavy', defaultReps: 10, measureSetTime: 'yes' }));
    assert.equal(bad.ok, false);
    if (bad.ok) return;
    assert.deepEqual(bad.refusals.map((r) => r.path).sort(), ['settings.defaultWeight', 'settings.measureSetTime']);

    const good = parseBackup(file({ lang: 'ar', defaultWeight: 20, defaultReps: 10, measureSetTime: true }));
    assert.equal(good.ok, true);
    if (!good.ok) return;
    assert.equal(good.snapshot.settings.defaultWeight, 20);
    assert.equal(good.snapshot.settings.measureSetTime, true);

    /* A file from before gym mode carries none of them, and the defaults fill in. */
    const older = parseBackup(file({ lang: 'ar' }));
    assert.equal(older.ok, true);
    if (!older.ok) return;
    assert.equal(older.snapshot.settings.defaultWeight, DEFAULT_SETTINGS.defaultWeight);
    assert.equal(older.snapshot.settings.measureSetTime, false);
});
