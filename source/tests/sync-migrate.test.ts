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
    assert.deepEqual(Object.keys(m.sessions[0]).sort(), [
        'ended_at', 'id', 'mode', 'name', 'plan_day', 'plan_id', 'rest_sec', 'round_template', 'rounds_planned', 'started_at', 'work_sec',
    ]);
    assert.deepEqual(Object.keys(m.entries[0]).sort(), ['active', 'exercise_id', 'id', 'position', 'rest', 'session_id', 'target_high', 'target_low']);
    assert.deepEqual(Object.keys(m.sets[0]).sort(), [
        'done', 'entry_id', 'finished_at', 'id', 'kind', 'logged_at', 'position', 'reps', 'rest_ms', 'rir', 'started_at', 'weight',
    ]);
    assert.deepEqual(m.rounds, [], 'a weights session has no rounds');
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

/* ---------------- an interval session converts as its rounds ---------------- */

/** A Tabata session: eight rounds, no logged set, which is what the interval lane
 *  writes. `restMs` is absent on the last round: there is no rest after it. */
const tabata = (over: Partial<Session> = {}): Session => session('s-tabata-1', [
    { exId: 'jump-rope', sets: [], target: [0, 0], rest: 10, active: 20 },
], {
    name: 'Tabata',
    end: 1765400240000,
    mode: 'interval',
    rounds: { workSec: 20, restSec: 10, rounds: 8, template: 'tabata' },
    intervalLog: Array.from({ length: 8 }, (_, i) => ({
        n: i + 1,
        startedAt: 1765400000000 + i * 30000,
        finishedAt: 1765400020000 + i * 30000,
        ...(i === 7 ? {} : { restMs: 10000 }),
    })),
    ...over,
});

test('an interval session is a session row with its mode and the plan it ran against', () => {
    const m = migrateSnapshot(snapshot({ sessions: [tabata()] }));
    assert.equal(m.sessions.length, 1, 'the session converted');
    const row = m.sessions[0];
    assert.equal(row.mode, 'interval');
    assert.deepEqual([row.work_sec, row.rest_sec, row.rounds_planned, row.round_template], [20, 10, 8, 'tabata']);
    assert.equal(m.entries.length, 0, 'an interval round is not an entry with sets');
    assert.equal(m.sets.length, 0, 'and it is not a set');
});

test('every round converts, in order, with the work and rest it actually took', () => {
    const m = migrateSnapshot(snapshot({ sessions: [tabata()] }));
    assert.equal(m.rounds.length, 8);
    assert.deepEqual(m.rounds.map((r) => r.n), [1, 2, 3, 4, 5, 6, 7, 8]);
    assert.equal(m.rounds[0].started_at, 1765400000000);
    assert.equal(m.rounds[0].finished_at, 1765400020000);
    assert.equal(m.rounds[0].rest_ms, 10000);
    assert.equal(m.rounds[7].rest_ms, null, 'the last round has no rest after it');
    assert.equal(m.rounds.every((r) => r.session_id === m.sessions[0].id), true, 'every round hangs off the session');
    assert.equal(m.rounds.every((r) => r.skipped === false), true);
});

test('a round id depends on the round, not on its position in the list', () => {
    const before = migrateSnapshot(snapshot({ sessions: [tabata()] }));
    /* The same eight rounds, listed in a different order: the ids follow the round. */
    const shuffled = tabata({ intervalLog: [...(tabata().intervalLog ?? [])].reverse() });
    const after = migrateSnapshot(snapshot({ sessions: [shuffled] }));
    assert.deepEqual(after.rounds.map((r) => r.id).sort(), before.rounds.map((r) => r.id).sort());
    assert.equal(new Set(before.rounds.map((r) => r.id)).size, 8, 'no two rounds share an id');
    for (const row of before.rounds) assert.match(row.id, UUID, `round id ${row.id} is not a UUID`);
});

test('a round that was cut short keeps that fact', () => {
    const log = (tabata().intervalLog ?? []).map((r, i) => (i === 3 ? { ...r, skipped: true, restMs: 2000 } : r));
    const m = migrateSnapshot(snapshot({ sessions: [tabata({ intervalLog: log })] }));
    assert.equal(m.rounds.filter((r) => r.skipped).length, 1);
    assert.equal(m.rounds[3].skipped, true);
    assert.equal(m.rounds[3].rest_ms, 2000);
});

test('a weights session keeps its mode and carries no interval plan', () => {
    const m = migrateSnapshot(snapshot({ sessions: [session('s1', [entry('bench', [logged(1000)])])] }));
    assert.equal(m.sessions[0].mode, 'weights');
    assert.deepEqual([m.sessions[0].work_sec, m.sessions[0].rest_sec, m.sessions[0].rounds_planned, m.sessions[0].round_template], [null, null, null, null]);
});

test('the measured work and rest of a set convert, and an unmeasured set says nothing', () => {
    const measured = session('s1', [entry('bench', [
        logged(1000, { startedAt: 900, finishedAt: 940, restMs: 120000 }),
        logged(2000),
    ])]);
    const m = migrateSnapshot(snapshot({ sessions: [measured] }));
    assert.deepEqual([m.sets[0].started_at, m.sets[0].finished_at, m.sets[0].rest_ms], [900, 940, 120000]);
    assert.deepEqual([m.sets[1].started_at, m.sets[1].finished_at, m.sets[1].rest_ms], [null, null, null], 'the fast path stays unmeasured');
});
