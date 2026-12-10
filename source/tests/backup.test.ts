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
