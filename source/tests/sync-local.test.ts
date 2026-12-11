import test from 'node:test';
import assert from 'node:assert/strict';
import { IDBFactory } from 'fake-indexeddb';
import {
    commitUnit, fail, getRow, localDbName, openLocalDb, readOutbox, readRows, settle,
} from '../src/lib/sync/local';
import type { OutboxOp, Row, Unit } from '../src/lib/sync/local';

const fresh = () => new IDBFactory();

const row = (id: string, data: Record<string, unknown> = {}): Row => ({ table: 'workout_sets', id, data });

const op = (id: string, over: Partial<OutboxOp> = {}): OutboxOp => ({
    op_id: id,
    kind: 'insert',
    table: 'workout_sets',
    row_id: 'set-1',
    payload: { reps: 8 },
    base_rev: null,
    created_at: 1000,
    attempts: 0,
    state: 'pending',
    last_error: null,
    ...over,
});

test('the database is per account and per environment, and a pending operation stays inside its own', async () => {
    const factory = fresh();
    assert.notEqual(localDbName('prod', 'acct-a'), localDbName('prod', 'acct-b'));
    assert.notEqual(localDbName('prod', 'acct-a'), localDbName('dev', 'acct-a'));

    const a = await openLocalDb(factory, 'prod', 'acct-a');
    const b = await openLocalDb(factory, 'prod', 'acct-b');
    await commitUnit(a, { rows: [row('set-1')], ops: [op('op-1')] });

    assert.equal((await readOutbox(a)).length, 1);
    assert.equal((await readOutbox(b)).length, 0, "another account's outbox sees it");
    assert.equal((await readRows(b, 'workout_sets')).length, 0, "another account's rows see it");
});

test('the row and the operation that carries it land in one transaction', async () => {
    const db = await openLocalDb(fresh(), 'prod', 'acct-a');
    await commitUnit(db, { rows: [row('set-1', { reps: 8 })], ops: [op('op-1')] });

    assert.equal((await getRow(db, 'workout_sets', 'set-1'))?.data.reps, 8);
    assert.deepEqual((await readOutbox(db)).map((o) => o.op_id), ['op-1']);
});

test('when a row cannot be written, neither the rows nor the operation land', async () => {
    const db = await openLocalDb(fresh(), 'prod', 'acct-a');
    const broken = { table: 'workout_sets', data: {} } as unknown as Row;

    await assert.rejects(commitUnit(db, { rows: [row('set-1'), broken], ops: [op('op-1')] }));
    assert.equal((await readRows(db, 'workout_sets')).length, 0, 'a row landed');
    assert.equal((await readOutbox(db)).length, 0, 'the operation landed without its row');
});

test('when the operation cannot be written, the rows do not land either', async () => {
    const db = await openLocalDb(fresh(), 'prod', 'acct-a');
    const broken = { kind: 'insert', table: 'workout_sets' } as unknown as OutboxOp;

    await assert.rejects(commitUnit(db, { rows: [row('set-1')], ops: [op('op-1'), broken] }));
    assert.equal((await readRows(db, 'workout_sets')).length, 0, 'the row landed without its operation');
    assert.equal((await readOutbox(db)).length, 0);
});

test('a failed operation keeps its op id, and the retry reuses it', async () => {
    const db = await openLocalDb(fresh(), 'prod', 'acct-a');
    const first = op('op-1');
    await commitUnit(db, { rows: [row('set-1')], ops: [first] });

    await fail(db, first, 'offline');
    const [failed] = await readOutbox(db, 'failed');
    assert.equal(failed.op_id, 'op-1', 'the op id changed');
    assert.equal(failed.attempts, 1);
    assert.equal(failed.last_error, 'offline');
    assert.equal((await readOutbox(db, 'pending')).length, 0);

    await commitUnit(db, { ops: [failed] });
    assert.deepEqual((await readOutbox(db)).map((o) => o.op_id), ['op-1'], 'the retry created a second operation');
});

test('settling drops the operation and records the revision the server returned', async () => {
    const db = await openLocalDb(fresh(), 'prod', 'acct-a');
    const pending = op('op-1');
    await commitUnit(db, { rows: [row('set-1', { reps: 8 })], ops: [pending] });

    await settle(db, pending, 2);

    assert.equal((await readOutbox(db)).length, 0, 'the operation stayed in the outbox');
    const stored = await getRow(db, 'workout_sets', 'set-1');
    assert.equal(stored?.data.rev, 2);
    assert.equal(typeof stored?.data.synced_at, 'number');
    assert.equal(stored?.data.reps, 8, 'settling lost the row');
});

test('the same operation queued twice is one record, so a retry cannot duplicate', async () => {
    const db = await openLocalDb(fresh(), 'prod', 'acct-a');
    await commitUnit(db, { rows: [row('set-1')], ops: [op('op-1')] });
    await commitUnit(db, { ops: [op('op-1')] });
    assert.equal((await readOutbox(db)).length, 1);
});

test('the outbox comes back in the order the operations were made', async () => {
    const db = await openLocalDb(fresh(), 'prod', 'acct-a');
    /* Made c, a, b, with timestamps that agree and ids that do not: the read follows the
       order they were made, not the store's key order and not the alphabet. */
    await commitUnit(db, { ops: [op('c', { created_at: 100 }), op('a', { created_at: 200 }), op('b', { created_at: 300 })] });
    assert.deepEqual((await readOutbox(db)).map((o) => o.op_id), ['c', 'a', 'b']);
});

test('the unit type accepts rows and operations on their own', async () => {
    const db = await openLocalDb(fresh(), 'prod', 'acct-a');
    const rowsOnly: Unit = { rows: [row('set-1')] };
    const opsOnly: Unit = { ops: [op('op-1')] };
    await commitUnit(db, rowsOnly);
    await commitUnit(db, opsOnly);
    assert.equal((await readRows(db, 'workout_sets')).length, 1);
    assert.equal((await readOutbox(db)).length, 1);
});

/* The base's regression covers a legacy pair with no counter, where the kind is the
   only thing left to decide. This is the other half of the rule: when both operations
   carry a counter, the counter decides and the kind is not consulted, even where the
   kind would order them the other way. Delete carries seq 1 and insert seq 2 on one
   created_at, so a read that fell through to the kind would put the insert first. */
test('a counter on both operations decides the read order before the kind is consulted', async () => {
    const db = await openLocalDb(fresh(), 'prod', 'acct-counter');
    const at = 1_700_000_000_000;
    /* The ids sort the other way round from the counter, so the store's key order
       answers [2, 1] and only a sort produces [1, 2]. */
    const remove = op('op-bbbbbbbb', { kind: 'delete', created_at: at, seq: 1 });
    const insert = op('op-aaaaaaaa', { kind: 'insert', created_at: at, seq: 2 });
    /* Written the other way round, so neither key order nor insertion order can answer. */
    await commitUnit(db, { rows: [row('set-1')], ops: [insert] });
    await commitUnit(db, { rows: [], ops: [remove] });

    const back = await readOutbox(db, 'pending');
    assert.deepEqual(back.map((o) => o.seq), [1, 2], 'the counter decided, not the kind');
});
