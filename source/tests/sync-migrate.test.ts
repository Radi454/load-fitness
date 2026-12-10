import test from 'node:test';
import assert from 'node:assert/strict';
import { derivedId, goalRow, migrateSnapshot, sessionRowId } from '../src/lib/sync/migrate';
import { DEFAULT_SETTINGS } from '../src/lib/types';
import type { Session, SessionEntry, SetLog, Snapshot } from '../src/lib/types';

const logged = (at: number, over: Partial<SetLog> = {}): SetLog => ({ reps: 8, weight: 60, rir: 2, at, done: true, kind: 'work', ...over });

const entry = (exId: string, sets: SetLog[], over: Partial<SessionEntry> = {}): SessionEntry => ({
    exId, sets, target: [8, 12], rest: 120, active: 0, ...over,
});

const session = (id: string, entries: SessionEntry[], over: Partial<Session> = {}): Session => ({
    id, at: 1765400000000, end: 1765403600000, name: 'Push', entries, ...over,
});

const snapshot = (over: Partial<Snapshot> = {}): Snapshot => ({
    settings: { ...DEFAULT_SETTINGS },
    sessions: [],
    templates: [],
    body: [],
    checkins: [],
    cardio: [],
    active: null,
    updatedAt: 0,
    ...over,
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/;

test('each row carries exactly the columns its table has', () => {
    const m = migrateSnapshot(snapshot({ sessions: [session('s1', [entry('bench', [logged(1000)])])] }));
    assert.deepEqual(Object.keys(m.sessions[0]).sort(), ['ended_at', 'id', 'name', 'plan_day', 'plan_id', 'started_at']);
    assert.deepEqual(Object.keys(m.entries[0]).sort(), ['active', 'exercise_id', 'id', 'position', 'rest', 'session_id', 'target_high', 'target_low']);
    assert.deepEqual(Object.keys(m.sets[0]).sort(), ['done', 'entry_id', 'id', 'kind', 'logged_at', 'position', 'reps', 'rir', 'weight']);
});

test('the same snapshot converts to the same ids every time', () => {
    const one = snapshot({ sessions: [session('s1', [entry('bench', [logged(1000), logged(2000)])])] });
    assert.deepEqual(migrateSnapshot(one), migrateSnapshot(one));
});

test('derived ids are UUIDs and two different sets never share one', () => {
    const sets = [logged(1000), logged(2000), logged(3000), logged(1000, { reps: 6 })];
    const m = migrateSnapshot(snapshot({ sessions: [session('s1', [entry('bench', sets)]), session('s2', [entry('bench', sets)])] }));
    assert.equal(m.sets.length, 8);
    for (const row of m.sets) assert.match(row.id, UUID, `id ${row.id} is not a UUID`);
    assert.equal(new Set(m.sets.map((s) => s.id)).size, 8, 'a set id repeats');
    assert.notEqual(derivedId('set', 'a', 1), derivedId('set', 'b', 1));
});

test('adding a set at the end leaves the ids of the sets before it alone', () => {
    const before = migrateSnapshot(snapshot({ sessions: [session('s1', [entry('bench', [logged(1000), logged(2000)])])] }));
    const after = migrateSnapshot(snapshot({ sessions: [session('s1', [entry('bench', [logged(1000), logged(2000), logged(3000)])])] }));
    assert.deepEqual(after.sets.slice(0, 2).map((s) => s.id), before.sets.map((s) => s.id));
    assert.equal(after.sets.length, 3);
});

test('removing a set from the middle leaves the ids of the others alone', () => {
    const all = [logged(1000), logged(2000), logged(3000)];
    const before = migrateSnapshot(snapshot({ sessions: [session('s1', [entry('bench', all)])] }));
    const after = migrateSnapshot(snapshot({ sessions: [session('s1', [entry('bench', [all[0], all[2]])])] }));
    const ids = (m) => m.sets.map((s) => s.id).sort();
    assert.deepEqual(ids(after), [before.sets[0].id, before.sets[2].id].sort());
});

test('a set that was planned but never logged is not history', () => {
    const m = migrateSnapshot(snapshot({
        sessions: [session('s1', [entry('bench', [logged(1000), logged(2000, { done: false })])])],
    }));
    assert.equal(m.sets.length, 1);
    assert.equal(m.sets[0].logged_at, 1000);
    assert.equal(m.skipped.unloggedSets, 1);
});

test('an entry with no logged set is counted and skipped, and the next entry keeps its position', () => {
    const m = migrateSnapshot(snapshot({
        sessions: [session('s1', [
            entry('bench', [logged(1000)]),
            entry('squat', [logged(2000, { done: false })]),
            entry('row', [logged(3000)]),
        ])],
    }));
    assert.deepEqual(m.entries.map((e) => [e.exercise_id, e.position]), [['bench', 0], ['row', 2]]);
    assert.equal(m.skipped.emptyEntries, 1);
    assert.equal(m.sets.length, 2);
});

test('a session that never ended is not converted, and the open session is reported', () => {
    const m = migrateSnapshot(snapshot({
        sessions: [session('s1', [entry('bench', [logged(1000)])], { end: undefined }), session('s2', [entry('row', [logged(2000)])])],
        active: { session: session('s3', [entry('bench', [])], { end: undefined }), ex: 0, set: 0, phase: 'ready', endsAt: null, pausedLeft: null, startedAt: 1765400000000 },
    }));
    assert.deepEqual(m.sessions.map((s) => s.id), [sessionRowId('s2')]);
    assert.equal(m.skipped.unfinishedSessions, 1);
    assert.equal(m.skipped.openSession, true);
    assert.equal(m.sets.length, 1);
});

test('the same exercise twice in one session gets two different entries', () => {
    const m = migrateSnapshot(snapshot({
        sessions: [session('s1', [entry('bench', [logged(1000)]), entry('bench', [logged(2000)])])],
    }));
    assert.equal(m.entries.length, 2);
    assert.notEqual(m.entries[0].id, m.entries[1].id);
    assert.equal(m.sets[0].entry_id, m.entries[0].id);
    assert.equal(m.sets[1].entry_id, m.entries[1].id);
});

test('plan and target fields travel with the record, and a missing one becomes null', () => {
    const m = migrateSnapshot(snapshot({
        sessions: [session('s1', [entry('bench', [logged(1000)], { target: undefined as unknown as [number, number] })], { planId: 'ppl', planDay: 2 })],
    }));
    assert.equal(m.sessions[0].plan_id, 'ppl');
    assert.equal(m.sessions[0].plan_day, 2);
    assert.equal(m.entries[0].target_low, null);
    assert.equal(m.entries[0].target_high, null);
});

test('the single stored goal becomes one goal effective from the earliest logged day', () => {
    assert.deepEqual(goalRow(2400, '2026-12-01', '2026-12-10'), { effective_date: '2026-12-01', kcal: 2400 });
});

test('with no logged day the goal takes effect today, so nothing before it changes meaning', () => {
    assert.deepEqual(goalRow(2100, null, '2026-12-10'), { effective_date: '2026-12-10', kcal: 2100 });
});

test('a logged day in the future, or a broken one, falls back to today', () => {
    assert.deepEqual(goalRow(2100, '2027-01-01', '2026-12-10'), { effective_date: '2026-12-10', kcal: 2100 });
    assert.deepEqual(goalRow(2100, '01/12/2026', '2026-12-10'), { effective_date: '2026-12-10', kcal: 2100 });
});

test('no goal means no row', () => {
    assert.equal(goalRow(null, '2026-12-01', '2026-12-10'), null);
    assert.equal(goalRow(undefined, '2026-12-01', '2026-12-10'), null);
    assert.equal(goalRow(Number.NaN, '2026-12-01', '2026-12-10'), null);
});

test('a session id that is not a uuid still becomes a stable server id', () => {
    const app = session('s-mxi43dnz-sde5', [entry('bench', [logged(1000)])]);
    const m = migrateSnapshot(snapshot({ sessions: [app] }));
    const row = m.sessions[0].id;
    assert.match(row, /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}$/, 'a uuid');
    assert.equal(row, sessionRowId(app.id), 'derived from the app id');
    assert.equal(sessionRowId(app.id), sessionRowId(app.id), 'the same on every run');
    assert.notEqual(sessionRowId('s-other'), row, 'a different session, a different row');
    assert.equal(sessionRowId('11111111-1111-1111-1111-111111111111'), '11111111-1111-1111-1111-111111111111', 'a uuid is kept as it is');
});
