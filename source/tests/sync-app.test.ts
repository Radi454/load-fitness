import test from 'node:test';
import assert from 'node:assert/strict';
import { IDBFactory } from 'fake-indexeddb';
import { deleteUnit, mergePulled, sessionUnit, SyncClient } from '../src/lib/sync/app';
import { openLocalDb, readOutbox, readRows } from '../src/lib/sync/local';
import { emptySnapshot } from '../src/lib/storage';
import { summaryOf } from '../src/lib/session-state';
import type { Session, Snapshot } from '../src/lib/types';

const USER = '11111111-1111-1111-1111-111111111111';

const finished = (over: Partial<Session> = {}): Session => ({
    id: 'aaaaaaaa-0000-4000-8000-000000000001',
    at: 1_765_400_000_000,
    end: 1_765_403_600_000,
    name: 'Push',
    entries: [
        {
            exId: 'bench-press',
            target: [8, 12],
            rest: 120,
            active: 40,
            sets: [
                { reps: 8, weight: 60, rir: 2, at: 1_765_400_100_000, done: true, kind: 'work' },
                { reps: 8, weight: 60, rir: 1, at: 1_765_400_300_000, done: true, kind: 'work' },
            ],
        },
    ],
    ...over,
});

const snapshotOf = (sessions: Session[]): Snapshot => ({ ...emptySnapshot(), sessions });

/* ---------------- the setting that turns sync on ---------------- */

test('a session still open is not uploaded, and neither is one with nothing logged', () => {
    assert.equal(sessionUnit(finished({ end: undefined })), null, 'an open session');
    const unlogged = finished();
    unlogged.entries[0].sets = unlogged.entries[0].sets.map((s) => ({ ...s, done: false, at: 0 }));
    assert.equal(sessionUnit(unlogged), null, 'a session with no logged set');
});

test('the upload carries the entries and the logged sets, with the ids every device derives', () => {
    const unit = sessionUnit(finished());
    assert.ok(unit);
    const payload = unit.op.payload as { entries: { id: string; sets: { id: string }[] }[] };
    assert.equal(payload.entries.length, 1);
    assert.equal(payload.entries[0].sets.length, 2, 'both logged sets travel');

    const again = sessionUnit(finished());
    assert.deepEqual(again?.op.payload, unit.op.payload, 'the same session converts the same way');
    assert.notEqual(again?.op.op_id, unit.op.op_id, 'each upload is its own operation');
    assert.equal(unit.op.table, 'workout_sessions');
    assert.equal(unit.op.row_id, finished().id);

    const tables = unit.rows.map((r) => r.table);
    assert.deepEqual([...new Set(tables)].sort(), ['workout_entries', 'workout_sessions', 'workout_sets']);
    assert.equal(unit.rows.filter((r) => r.table === 'workout_sets').length, 2, 'one row per logged set');
});

test('a set that was planned but never logged does not travel', () => {
    const session = finished();
    session.entries[0].sets.push({ reps: 8, weight: 0, rir: 0, at: 0, done: false, kind: 'work' });
    const unit = sessionUnit(session);
    const payload = unit?.op.payload as { entries: { sets: unknown[] }[] };
    assert.equal(payload.entries[0].sets.length, 2);
});

/* ---------------- what a pull does to the snapshot ---------------- */

const rowsFor = (session: Session, id = session.id) => [
    { table: 'workout_sessions', id, data: { id, name: session.name, started_at: session.at, ended_at: session.end, plan_id: null, plan_day: null, deleted_at: null } },
    { table: 'workout_entries', id: 'e1', data: { id: 'e1', session_id: id, exercise_id: 'bench-press', position: 0, target_low: 8, target_high: 12, rest: 120, active: 40, deleted_at: null } },
    { table: 'workout_sets', id: 's1', data: { id: 's1', entry_id: 'e1', position: 0, reps: 8, weight: 60, rir: 2, kind: 'work', done: true, logged_at: 1_765_400_100_000, deleted_at: null } },
];

test('a session another device logged is added to the snapshot, with its sets', () => {
    const rows = rowsFor(finished());
    const { next, added } = mergePulled(snapshotOf([]), rows);
    assert.equal(added, 1);
    assert.equal(next.sessions.length, 1);
    assert.equal(next.sessions[0].entries[0].sets[0].weight, 60);
    assert.equal(next.sessions[0].entries[0].sets[0].kind, 'work');
    assert.equal(next.sessions[0].end, finished().end);
});

test('a session this device already has is left alone', () => {
    const session = finished();
    const { next, added } = mergePulled(snapshotOf([session]), rowsFor(session));
    assert.equal(added, 0);
    assert.equal(next.sessions[0], session, 'the local copy was not replaced');
});

test('a session renamed on another device takes the pulled name, and says it changed', () => {
    const session = finished();
    const rows = rowsFor({ ...session, name: 'Push A' });
    const { next, added, removed, changed } = mergePulled(snapshotOf([session]), rows);
    assert.equal(added, 0);
    assert.equal(removed, 0);
    assert.equal(changed, 1, 'a rename is neither an add nor a remove, so it needs its own count');
    assert.equal(next.sessions[0].name, 'Push A');
    assert.equal(next.sessions[0].entries[0].sets.length, 2, 'the sets are untouched by a rename');
});

test('a pull with nothing new keeps the snapshot object, so the store can skip the write', () => {
    const session = finished();
    const { next, changed } = mergePulled(snapshotOf([session]), rowsFor(session));
    assert.equal(changed, 0);
    assert.equal(next.sessions[0], session);
});

test('an undone set and a deleted session do not come back', () => {
    const session = finished();
    const rows = rowsFor(session);
    rows[2].data.deleted_at = '2026-12-10T19:00:00Z';
    const { added } = mergePulled(snapshotOf([]), rows);
    assert.equal(added, 0, 'a session whose only set was undone is not history');

    const deleted = rowsFor(finished({ id: 'bbbbbbbb-0000-4000-8000-000000000002' }));
    deleted[0].data.deleted_at = '2026-12-10T19:00:00Z';
    assert.equal(mergePulled(snapshotOf([]), deleted).added, 0, 'a deleted session stays deleted');
});

/* ---------------- deleting a session ---------------- */

test('a delete is one operation against the session row, carrying no rows', () => {
    const session = finished();
    const unit = deleteUnit(session.id);
    assert.equal(unit.op.kind, 'delete');
    assert.equal(unit.op.table, 'workout_sessions');
    assert.deepEqual(unit.op.payload, { id: unit.op.row_id }, 'the payload names the row it deletes');
    assert.equal(unit.op.base_rev, null, 'a delete is not conditional on a revision');
    assert.equal(unit.rows.length, 0, 'the tombstone is the whole change');
    assert.equal(unit.op.row_id, sessionUnit(session)?.op.row_id, 'the delete names the row the upload made');
    assert.notEqual(deleteUnit(session.id).op.op_id, unit.op.op_id, 'each delete is its own operation');
});

test('a pulled tombstone removes the session this device has, under either id', () => {
    const session = finished();
    const rowId = deleteUnit(session.id).op.row_id;
    const tombstone = (id: string) => [
        { table: 'workout_sessions', id, data: { id, name: session.name, started_at: session.at, ended_at: session.end, deleted_at: '2026-12-10T19:00:00Z' } },
    ];

    /* Stored under the app's own id, which is what a device that uploaded it holds. */
    const local = mergePulled(snapshotOf([session]), tombstone(rowId));
    assert.equal(local.removed, 1);
    assert.equal(local.next.sessions.length, 0, 'the deleted session is gone');

    /* And under the row id, for a copy that came from a pull. */
    const pulled = mergePulled(snapshotOf([{ ...session, id: rowId }]), tombstone(rowId));
    assert.equal(pulled.removed, 1);

    /* A tombstone for another session leaves this one alone. */
    const other = mergePulled(snapshotOf([session]), tombstone('bbbbbbbb-0000-4000-8000-0000000000ff'));
    assert.equal(other.removed, 0);
    assert.equal(other.next.sessions.length, 1);
    assert.equal(other.next.sessions[0], session, 'an unrelated tombstone does not touch it');
});

/* ---------------- the client, against a fake server ---------------- */

type Call = { path: string; body?: unknown };

function fakeServer(pages: Record<string, unknown>[][]) {
    const calls: Call[] = [];
    const answered = new Set<string>();
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const path = String(input);
        const body = init && typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
        calls.push({ path, body });
        const answer = (value: unknown, status = 200) => ({
            ok: status < 400,
            status,
            text: async () => JSON.stringify(value),
            json: async () => value,
        });
        if (path.endsWith('/rpc/pull_watermark')) return answer(900);
        if (path.includes('/rpc/')) return answer('applied');
        const table = path.split('/rest/v1/')[1].split('?')[0];
        /* The script holds `{ table, id, data }` rows; the server sends the row itself.
           One page per table, and the pull's follow-up request for that table is
           answered with nothing left: the same answer a server gives when the table
           has no more rows below the watermark. */
        if (answered.has(table)) return answer([]);
        answered.add(table);
        const page = (pages.shift() || []) as { table?: string; data?: unknown }[];
        return answer(page.filter((row) => !row.table || row.table === table).map((row) => (row.data === undefined ? row : row.data)));
    }) as unknown as typeof fetch;
    return { fetchImpl, calls };
}

const config = { url: 'http://sync.test', anonKey: 'k', token: USER, userId: USER, env: 'test' };

test('the sessions a device recorded before anyone signed in are not uploaded to the account that signs in', async () => {
    /* The snapshot is not account-scoped, so whatever the device had before a sign-in
       would be inherited by the first account to sign in, and a second person on the
       same browser would inherit the first person's history. The sign-in path used to
       hand the whole snapshot to the client, which queued every finished session in
       it; nothing enumerates the device's earlier work any more. This fails if that
       comes back on the sign-in path under any name. */
    const factory = new IDBFactory();
    const { fetchImpl } = fakeServer([[], [], []]);
    const client = new SyncClient(config, factory, fetchImpl);
    await client.open();

    const anyClient = client as unknown as { bootstrap?: (snapshot: Snapshot) => Promise<number> };
    if (anyClient.bootstrap) await anyClient.bootstrap(snapshotOf([finished(), finished({ id: 'cccccccc-0000-4000-8000-000000000003' })]));

    const out = await client.syncNow();
    assert.equal(out.pushed, 0, 'nothing the device recorded before a sign-in went up');
    const db = await openLocalDb(factory, 'test', USER);
    assert.equal((await readOutbox(db)).length, 0, 'and nothing was queued for the account');
});

test('a sync sends the queue and brings back what the other device wrote', async () => {
    const factory = new IDBFactory();
    const other = finished({ id: 'dddddddd-0000-4000-8000-000000000004', name: 'Other device' });
    const { fetchImpl, calls } = fakeServer([rowsFor(other), rowsFor(other), rowsFor(other)]);
    const client = new SyncClient(config, factory, fetchImpl);

    await client.enqueueSession(finished());
    const out = await client.syncNow();

    assert.equal(out.pushed, 1, 'the queued session went up');
    assert.equal(out.pending, 0);
    assert.equal(out.error, null);
    assert.ok(calls.some((c) => c.path.includes('/rpc/apply_session_op')), 'it went up through the session function');
    const { next, added } = mergePulled(snapshotOf([finished()]), out.rows);
    assert.equal(added, 1);
    assert.equal(next.sessions.find((s) => s.id === other.id)?.name, 'Other device');
});

test('an operation that never reached the server stays pending, so reconnecting sends it', async () => {
    const factory = new IDBFactory();
    const offline = (async () => {
        throw new TypeError('fetch failed');
    }) as unknown as typeof fetch;
    const client = new SyncClient(config, factory, offline);
    await client.enqueueSession(finished());

    const out = await client.syncNow();
    assert.equal(out.pushed, 0);
    assert.equal(out.pending, 1, 'the operation is still waiting');

    const db = await openLocalDb(factory, 'test', USER);
    const queued = await readOutbox(db, 'pending');
    assert.equal(queued.length, 1);
    assert.equal(queued[0].last_error, 'fetch failed');
});

test('an operation the server refused stops there, with the reason kept', async () => {
    const factory = new IDBFactory();
    const refused = (async (input: RequestInfo | URL) => {
        const path = String(input);
        if (path.endsWith('/rpc/pull_watermark')) return { ok: true, status: 200, text: async () => '900', json: async () => 900 };
        if (path.includes('/rpc/')) return { ok: false, status: 400, text: async () => 'bad payload', json: async () => ({}) };
        return { ok: true, status: 200, text: async () => '[]', json: async () => [] };
    }) as unknown as typeof fetch;
    const client = new SyncClient(config, factory, refused);
    await client.enqueueSession(finished());

    const out = await client.syncNow();
    assert.match(String(out.error), /apply_session_op: 400/);
    const db = await openLocalDb(factory, 'test', USER);
    assert.equal((await readOutbox(db, 'failed')).length, 1, 'a refusal is not retried forever');
});

test('a deleted session goes up as a delete, and the other device pulls the tombstone away', async () => {
    const factory = new IDBFactory();
    const session = finished();
    const rowId = deleteUnit(session.id).op.row_id;
    const tombstone = { table: 'workout_sessions', id: rowId, data: { id: rowId, started_at: session.at, deleted_at: '2026-12-10T19:00:00Z' } };
    const { fetchImpl, calls } = fakeServer([[tombstone], [tombstone], [tombstone]]);
    const client = new SyncClient(config, factory, fetchImpl);

    await client.enqueueSession(session);
    const opId = await client.deleteSession(session.id);
    assert.match(opId, /^[0-9a-f-]{36}$/);

    const db = await openLocalDb(factory, 'test', USER);
    const queued = await readOutbox(db, 'pending');
    assert.deepEqual(queued.map((o) => o.kind), ['insert', 'delete'], 'the upload went first, then the delete');

    const out = await client.syncNow();
    assert.equal(out.pushed, 2, 'both operations went up');
    assert.equal(out.pending, 0);
    const sent = calls.find((c) => c.path.includes('/rpc/apply_session_op') && (c.body as { p_kind?: string }).p_kind === 'delete');
    assert.ok(sent, 'the delete went up through the session function');
    assert.deepEqual((sent?.body as { p_session?: unknown }).p_session, { id: rowId }, 'it names the row, not the whole session');

    const merged = mergePulled(snapshotOf([session]), out.rows);
    assert.equal(merged.removed, 1, 'the tombstone took the local copy away');
    assert.equal(merged.next.sessions.length, 0);
});

test('deleting a session the account never received queues nothing', async () => {
    /* Without bootstrap, a device can hold sessions that were recorded before anyone
       signed in. They are not in the account's store, so a delete for one has nothing
       to delete on the server: the function would answer conflict_rev, and the drain
       treats that as a stop, so the queue would sit on it and every later operation
       would wait behind a session the server never had. */
    const factory = new IDBFactory();
    const { fetchImpl } = fakeServer([[], [], []]);
    const client = new SyncClient(config, factory, fetchImpl);
    await client.open();

    const opId = await client.deleteSession(finished().id);
    assert.equal(opId, '', 'nothing was queued');

    const db = await openLocalDb(factory, 'test', USER);
    assert.equal((await readOutbox(db)).length, 0);

    /* A session the account does hold still queues its delete. */
    await client.enqueueSession(finished());
    const queued = await client.deleteSession(finished().id);
    assert.match(queued, /^[0-9a-f-]{36}$/);
    assert.deepEqual((await readOutbox(db, 'pending')).map((o) => o.kind), ['insert', 'delete']);
});

test('a session the app named itself is deleted, not silently kept', async () => {
    /* The app names its sessions `s-<time>-<random>` and the account keys them by a
       uuid derived from that id. The delete compared the app's id with the row id,
       which only matched for a session that already carried a uuid: for every session
       the app named itself the comparison failed, nothing was queued, and the next
       pull brought the session back. The id here is the shape the app actually
       writes, not a uuid, so this fails if the two spellings are compared again. */
    const factory = new IDBFactory();
    const appId = 's-mbk3z1-a1b2';
    const { fetchImpl } = fakeServer([[], [], []]);
    const client = new SyncClient(config, factory, fetchImpl);
    await client.enqueueSession(finished({ id: appId }));

    const opId = await client.deleteSession(appId);
    assert.match(opId, /^[0-9a-f-]{36}$/, 'the delete was queued');

    const db = await openLocalDb(factory, 'test', USER);
    const queued = await readOutbox(db, 'pending');
    assert.deepEqual(queued.map((o) => o.kind), ['insert', 'delete']);
    const deleteOp = queued.find((o) => o.kind === 'delete');
    assert.equal(deleteOp?.row_id, sessionUnit(finished({ id: appId }))?.op.row_id, 'it names the row the upload made');
    assert.notEqual(deleteOp?.row_id, appId, 'the row id is the derived uuid, not the app id');
});

test('erasing the log deletes every session the account holds, and leaves no row to pull back', async () => {
    /* The reported defect: "Erase training data" emptied the local snapshot and the
       sessions came straight back from sync, because the account's own rows were still
       in the local store and every one of them was a session the next pull added. */
    const factory = new IDBFactory();
    const first = finished({ id: 's-mbk3z1-a1b2' });
    const second = finished({ id: 's-mbk3z1-c3d4', name: 'Pull' });
    const { fetchImpl } = fakeServer([[], [], [], []]);
    const client = new SyncClient(config, factory, fetchImpl);
    await client.enqueueSession(first);
    await client.enqueueSession(second);

    const cleared = await client.clearSessions();
    assert.equal(cleared.sessions, 2);
    assert.equal(cleared.queued, 2, 'one tombstone per session row');

    const db = await openLocalDb(factory, 'test', USER);
    const queued = await readOutbox(db, 'pending');
    assert.deepEqual(queued.map((o) => o.kind), ['insert', 'insert', 'delete', 'delete']);
    const deleted = new Set(queued.filter((o) => o.kind === 'delete').map((o) => o.row_id));
    assert.deepEqual(
        deleted,
        new Set([sessionUnit(first)?.op.row_id, sessionUnit(second)?.op.row_id]),
        'the deletes name the rows the uploads made',
    );

    assert.equal((await readRows(db, 'workout_sessions')).length, 0, 'no session row is left to pull back');
    assert.equal((await readRows(db, 'workout_entries')).length, 0);
    assert.equal((await readRows(db, 'workout_sets')).length, 0);

    assert.deepEqual(new Set(await client.deletingRows()), deleted, 'the pending deletes are reported to the merge');
});

test('a pull that still carries a session the person erased does not put it back', () => {
    const session = finished({ id: 's-mbk3z1-a1b2' });
    const rowId = sessionUnit(session)?.op.row_id as string;
    const rows = rowsFor(session, rowId);

    /* Without the pending deletes the pull adds it: that is the defect, kept here so
       the fix cannot pass on a pull that would have added nothing anyway. */
    assert.equal(mergePulled(snapshotOf([]), rows).added, 1);

    const erased = mergePulled(snapshotOf([]), rows, [rowId]);
    assert.equal(erased.added, 0, 'the erase stands');
    assert.equal(erased.next.sessions.length, 0);

    /* A copy that is somehow still on screen goes too, under either id. */
    const shown = mergePulled(snapshotOf([{ ...session, id: rowId }]), rows, [rowId]);
    assert.equal(shown.removed, 1);
    assert.equal(shown.next.sessions.length, 0);
});

/* ---------------- what gym mode adds to a session, and what it does not ---------------- */

test('the timing a set carries never reaches the wire, and a pulled session reads as not measured', () => {
    const measured = finished();
    measured.entries[0].sets = measured.entries[0].sets.map((s, i) => ({
        ...s,
        startedAt: 1_765_400_050_000 + i,
        finishedAt: 1_765_400_090_000 + i,
        restMs: 120_000,
    }));

    const plain = sessionUnit(finished());
    const timed = sessionUnit(measured);
    assert.ok(plain && timed);
    assert.deepEqual(timed.op.payload, plain.op.payload, 'the payload is identical: the wire format did not change');
    assert.deepEqual(timed.rows, plain.rows, 'and so are the rows this device keeps');

    /* A session that arrives from another device carries no timing at all, so its
       sets read as «غير مقاس» rather than as measured in zero seconds. */
    const { next } = mergePulled(snapshotOf([]), rowsFor(finished()));
    const pulled = next.sessions[0];
    const summary = summaryOf(pulled, pulled.end ?? 0);
    assert.equal(summary.measuredSets, 0);
    assert.equal(summary.unmeasuredSets, pulled.entries[0].sets.length, 'every set it brought reads as not measured');
    assert.ok(summary.unmeasuredSets > 0);
    assert.equal(summary.measuredSetMs, 0);
});
