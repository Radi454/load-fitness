import test from 'node:test';
import assert from 'node:assert/strict';
import { IDBFactory } from 'fake-indexeddb';
import { commitUnit, getRow, openLocalDb, readCursor, readOutbox } from '../src/lib/sync/local';
import { drainOutbox, pullOnce } from '../src/lib/sync/engine';
import type { OpResult, Transport } from '../src/lib/sync/engine';
import type { OutboxOp, Row } from '../src/lib/sync/local';

const fresh = () => new IDBFactory();

const op = (id: string, over: Partial<OutboxOp> = {}): OutboxOp => ({
    op_id: id,
    kind: 'insert',
    table: 'nutrition_entries',
    row_id: `row-${id}`,
    payload: { id: `row-${id}` },
    base_rev: null,
    created_at: 1000,
    attempts: 0,
    state: 'pending',
    last_error: null,
    ...over,
});

const row = (id: string, data: Record<string, unknown> = {}): Row => ({ table: 'nutrition_entries', id, data });

/** A transport that answers from a script and records what it was asked. */
function scripted(answers: (OpResult | Error)[], pages: { rows: Row[]; cursor: string }[] = []) {
    const pushed: string[] = [];
    const pulls: { cursor: string; tables: string[] }[] = [];
    const transport: Transport = {
        async push(o) {
            pushed.push(o.op_id);
            const answer = answers.shift();
            if (!answer) throw new Error('no answer left in the script');
            if (answer instanceof Error) throw answer;
            return answer;
        },
        async pull(cursor, tables) {
            pulls.push({ cursor, tables });
            const page = pages.shift();
            if (!page) throw new Error('no page left in the script');
            return page;
        },
    };
    return { transport, pushed, pulls };
}

test('the outbox is drained in order and every applied operation leaves the queue', async () => {
    const db = await openLocalDb(fresh(), 'prod', 'acct-a');
    /* Made in this order, b then a, and the timestamps agree with it: the counter decides
       between two operations a device wrote, so a fixture that gave the clock the last word
       would be asserting an order this queue does not use. */
    await commitUnit(db, { ops: [op('b', { created_at: 100 }), op('a', { created_at: 200 })] });
    const { transport, pushed } = scripted(['applied', 'duplicate']);

    const report = await drainOutbox(db, transport);

    assert.deepEqual(pushed, ['b', 'a'], 'the operations were not sent in the order they were made');
    assert.deepEqual(report, { sent: 2, remaining: 0, stopped: null });
    assert.equal((await readOutbox(db)).length, 0);
});

test('a conflict stops the drain and keeps that operation with its op id, and the ones behind it wait', async () => {
    const db = await openLocalDb(fresh(), 'prod', 'acct-a');
    await commitUnit(db, { ops: [op('a', { created_at: 100 }), op('b', { created_at: 200 }), op('c', { created_at: 300 })] });
    const { transport, pushed } = scripted(['applied', 'conflict_rev']);

    const report = await drainOutbox(db, transport);

    assert.deepEqual(pushed, ['a', 'b'], 'an operation behind a conflict was sent anyway');
    assert.equal(report.sent, 1);
    assert.equal(report.stopped?.op.op_id, 'b');
    assert.equal(report.stopped?.result, 'conflict_rev');
    const [failed] = await readOutbox(db, 'failed');
    assert.equal(failed.op_id, 'b', 'the conflicted operation lost its op id');
    assert.equal(failed.last_error, 'conflict_rev');
    assert.deepEqual((await readOutbox(db, 'pending')).map((o) => o.op_id), ['c'], 'the rest must stay pending');
});

test('a transport error stops the drain and says why, and the operation keeps its op id', async () => {
    const db = await openLocalDb(fresh(), 'prod', 'acct-a');
    await commitUnit(db, { ops: [op('a')] });
    const { transport } = scripted([new Error('offline')]);

    const report = await drainOutbox(db, transport);

    assert.equal(report.sent, 0);
    assert.equal(report.stopped?.result, 'error');
    assert.equal(report.stopped?.error, 'offline');
    const [failed] = await readOutbox(db, 'failed');
    assert.equal(failed.op_id, 'a');
    assert.equal(failed.last_error, 'offline');
});

test('an operation that already failed is not sent again behind the person’s back', async () => {
    const db = await openLocalDb(fresh(), 'prod', 'acct-a');
    await commitUnit(db, { ops: [op('a')] });
    const first = scripted(['conflict_deleted']);
    await drainOutbox(db, first.transport);

    const second = scripted(['applied']);
    const report = await drainOutbox(db, second.transport);

    assert.deepEqual(second.pushed, [], 'a failed operation was retried without a decision');
    assert.deepEqual(report, { sent: 0, remaining: 0, stopped: null });
});

test('a pull writes the rows and the cursor together, and the next pull starts where the last one ended', async () => {
    const db = await openLocalDb(fresh(), 'prod', 'acct-a');
    const { transport, pulls } = scripted([], [{ rows: [row('a'), row('b')], cursor: '900' }]);

    const first = await pullOnce(db, transport, ['nutrition_entries']);
    assert.deepEqual(first, { from: '0', to: '900', rows: 2 });
    assert.equal((await getRow(db, 'nutrition_entries', 'a'))?.id, 'a');
    assert.equal(await readCursor(db), '900');

    const next = scripted([], [{ rows: [], cursor: '900' }]);
    await pullOnce(db, next.transport, ['nutrition_entries']);
    assert.deepEqual(next.pulls, [{ cursor: '900', tables: ['nutrition_entries'] }], 'the pull did not resume from the stored cursor');
});

test('a pull whose rows cannot be stored leaves the cursor where it was', async () => {
    const db = await openLocalDb(fresh(), 'prod', 'acct-a');
    const broken = { table: 'nutrition_entries', data: {} } as unknown as Row;
    const { transport } = scripted([], [{ rows: [broken], cursor: '900' }]);

    await assert.rejects(pullOnce(db, transport, ['nutrition_entries']));
    assert.equal(await readCursor(db), null, 'the cursor moved past rows that were never stored');
});

test('a cursor that goes backwards is refused instead of re-reading the same page forever', async () => {
    const db = await openLocalDb(fresh(), 'prod', 'acct-a');
    await pullOnce(db, scripted([], [{ rows: [], cursor: '900' }]).transport, ['nutrition_entries']);
    const backwards = scripted([], [{ rows: [], cursor: '800' }]);

    await assert.rejects(pullOnce(db, backwards.transport, ['nutrition_entries']), /went backwards/);
    assert.equal(await readCursor(db), '900');
});

test('settling does not blank a revision it was not told about', async () => {
    const db = await openLocalDb(fresh(), 'prod', 'acct-a');
    const pending = op('a', { row_id: 'row-a' });
    await commitUnit(db, { rows: [row('row-a', { rev: 4 })], ops: [pending] });
    await drainOutbox(db, scripted(['applied']).transport);

    const stored = await getRow(db, 'nutrition_entries', 'row-a');
    assert.equal(stored?.data.rev, 4, 'the revision the pull will bring was blanked');
    assert.equal(typeof stored?.data.synced_at, 'number');
});

test('an operation the network never delivered stays pending, and the next drain sends it', async () => {
    const db = await openLocalDb(fresh(), 'prod', 'acct-a');
    await commitUnit(db, { ops: [op('a', { created_at: 100 })] });

    const offline: Transport = {
        async push() {
            throw new TypeError('fetch failed');
        },
        async pull() {
            throw new TypeError('fetch failed');
        },
    };
    const first = await drainOutbox(db, offline, { retryable: (err) => err instanceof TypeError });
    assert.equal(first.stopped?.result, 'error');
    assert.equal((await readOutbox(db, 'pending')).length, 1, 'it is still waiting, not failed');
    assert.equal((await readOutbox(db, 'failed')).length, 0);

    /* The same op id goes again: a retry after a lost answer is still one operation. */
    const { transport, pushed } = scripted(['applied']);
    const second = await drainOutbox(db, transport, { retryable: (err) => err instanceof TypeError });
    assert.deepEqual(pushed, ['a']);
    assert.equal(second.sent, 1);
    assert.equal((await readOutbox(db)).length, 0);
});

test('an answer the server refused is not retried, even with a retry test in place', async () => {
    const db = await openLocalDb(fresh(), 'prod', 'acct-b');
    await commitUnit(db, { ops: [op('a', { created_at: 100 })] });
    const { transport } = scripted([new Error('apply_food_op: 400 bad payload')]);

    await drainOutbox(db, transport, { retryable: (err) => err instanceof TypeError });

    assert.equal((await readOutbox(db, 'failed')).length, 1, 'a refusal stays failed with its reason');
    assert.equal((await readOutbox(db, 'pending')).length, 0);
});

test('the queue drains in the order the operations were made, not the order they read back', async () => {
    const db = await openLocalDb(fresh(), 'prod', 'acct-a');
    /* Made in this order, with ids that do not sort like it: the store keys the outbox by
       op id, so only the queue's own order can put them back in order. The timestamps agree
       with the order they were made, as they do on a device whose clock holds still. */
    await commitUnit(db, {
        ops: [
            op('aaa', { created_at: 1000 }),
            op('zzz', { created_at: 2000 }),
            op('mmm', { created_at: 3000 }),
        ],
    });
    /* Two operations made in the same millisecond, after the three above: the counter
       decides between them, not the op id, which sorts the other way round. This is the
       case that reached the server as ['delete', 'insert'] and left a delete ahead of the
       upload it depends on. */
    await commitUnit(db, {
        ops: [
            op('tie-b', { created_at: 4000 }),
            op('tie-a', { created_at: 4000 }),
        ],
    });
    const { transport, pushed } = scripted(['applied', 'applied', 'applied', 'applied', 'applied']);
    await drainOutbox(db, transport);
    assert.deepEqual(
        pushed,
        ['aaa', 'zzz', 'mmm', 'tie-b', 'tie-a'],
        'an operation overtook one made before it',
    );
});

test('the queue reads back in the order it was made, even when the store holds it the other way round', async () => {
    /* The pair that reached the server as ['delete', 'insert']: written delete first, in
       the same millisecond, with ids that sort delete first too, so nothing but the
       queue's own order can put the insert in front. Reading the outbox directly has to
       give the same order the drain sends. */
    const db = await openLocalDb(fresh(), 'prod', 'acct-a');
    const at = 7000;
    await putRaw(db, [
        op('aaaa-delete', { kind: 'delete', created_at: at }),
        op('zzzz-insert', { kind: 'insert', created_at: at }),
    ]);

    const queued = await readOutbox(db, 'pending');
    assert.deepEqual(queued.map((o) => o.op_id), ['zzzz-insert', 'aaaa-delete'], 'the read gave the store key order');

    const { transport, pushed } = scripted(['applied', 'applied']);
    await drainOutbox(db, transport);
    assert.deepEqual(pushed, ['zzzz-insert', 'aaaa-delete'], 'the delete drained before the insert it depends on');
});

test('a clock that went backwards does not invert two operations that were made in order', async () => {
    /* The regression that was measured: an insert stamped seq 1 at created_at 2000, then the
       device clock moved backwards and a delete was stamped seq 2 at created_at 1000.
       Sorting on the clock sends the delete first, the server refuses it for a row that is
       not there yet, and the set comes back. The ids sort delete first too, so neither the
       store's key order nor the clock can produce a pass here. */
    const db = await openLocalDb(fresh(), 'prod', 'acct-a');
    await putRaw(db, [
        op('aaaa-delete', { kind: 'delete', created_at: 1000, seq: 2 }),
        op('zzzz-insert', { kind: 'insert', created_at: 2000, seq: 1 }),
    ]);

    const queued = await readOutbox(db, 'pending');
    assert.deepEqual(queued.map((o) => o.op_id), ['zzzz-insert', 'aaaa-delete'], 'the read followed the clock, not the counter');

    const { transport, pushed } = scripted(['applied', 'applied']);
    await drainOutbox(db, transport);
    assert.deepEqual(pushed, ['zzzz-insert', 'aaaa-delete'], 'the server took the delete before the insert it depends on');
});

test('operations written before the counter existed go out first, and the stamped ones still follow the counter', async () => {
    /* The upgrade, on a queue that already had work in it: every unstamped operation was
       made before every stamped one, so they go out first, in their own clock order among
       themselves. Nothing else here agrees with that order: the stamped pair is the oldest
       by the clock and the first by id, and the unstamped pair sorts by id the other way
       round. */
    const db = await openLocalDb(fresh(), 'prod', 'acct-a');
    await putRaw(db, [
        op('mmmm-s1', { created_at: 500, seq: 1 }),
        op('zzzz-old', { created_at: 1000 }),
        op('aaaa-new', { created_at: 3000 }),
        op('nnnn-s2', { created_at: 600, seq: 2 }),
    ]);
    const queued = await readOutbox(db, 'pending');
    assert.deepEqual(
        queued.map((o) => o.op_id),
        ['zzzz-old', 'aaaa-new', 'mmmm-s1', 'nnnn-s2'],
        'the mixed queue did not put the unstamped work first, in its own clock order',
    );
    const { transport, pushed } = scripted(['applied', 'applied', 'applied', 'applied']);
    await drainOutbox(db, transport);
    assert.deepEqual(pushed, ['zzzz-old', 'aaaa-new', 'mmmm-s1', 'nnnn-s2'], 'the drain did not send the unstamped work first');

    /* And the counter still decides between the stamped ones with an unstamped operation
       between them: seq 1 goes before seq 2 although the clock and the ids both put seq 2
       first. */
    const second = await openLocalDb(fresh(), 'prod', 'acct-b');
    await putRaw(second, [
        op('xxxx-s2', { created_at: 100, seq: 2 }),
        op('wwww-old', { created_at: 200 }),
        op('yyyy-s1', { created_at: 300, seq: 1 }),
    ]);
    const { transport: aroundTransport, pushed: aroundPushed } = scripted(['applied', 'applied', 'applied']);
    await drainOutbox(second, aroundTransport);
    assert.deepEqual(
        aroundPushed,
        ['wwww-old', 'yyyy-s1', 'xxxx-s2'],
        'a stamped operation did not follow the counter around the unstamped one',
    );
});

/** An operation written straight into the store, the way the outbox held it before the
 *  counter existed: no `seq` field at all. */
function putRaw(db: IDBDatabase, ops: OutboxOp[]): Promise<void> {
    return new Promise((resolve, reject) => {
        const tx = db.transaction('outbox', 'readwrite');
        for (const o of ops) tx.objectStore('outbox').put(o);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error || new Error('raw-write-failed'));
    });
}

test('an insert and a delete queued in the same millisecond go out insert first, whatever their ids sort like', async () => {
    const db = await openLocalDb(fresh(), 'prod', 'acct-a');
    const at = 5000;
    /* The ids sort the wrong way round on purpose: a session logged and deleted in the
       same millisecond, where the delete would be refused for a row that is not there yet
       if it drained first. Without the counter this drains in id order, delete first, and
       the check fails; with it, the counter decides. */
    await commitUnit(db, {
        ops: [
            op('zzzz-insert', { kind: 'insert', created_at: at }),
            op('aaaa-delete', { kind: 'delete', created_at: at }),
        ],
    });
    const { transport, pushed } = scripted(['applied', 'applied']);
    await drainOutbox(db, transport);
    assert.deepEqual(pushed, ['zzzz-insert', 'aaaa-delete'], 'the delete drained before the insert it depends on');
});

/* The case that decides whether the ordering covers a device that already had a queue.
 * Before the kind settled it, this drained in id order, delete first (aaaa-delete,
 * zzzz-insert); the check is what makes that regression visible. */
test('operations written before the counter existed go out insert first too, not in id order', async () => {
    const db = await openLocalDb(fresh(), 'prod', 'acct-a');
    const at = 6000;
    /* The residual case, not the general one: two operations created in the same
       millisecond by a build that had no counter, so neither carries one. An operation
       that is merely old is safe - `commitUnit` stamps `seq: op.seq ?? next`, so it keeps
       its created_at order and drains as it did before the counter existed. Only a pair
       made inside one millisecond by that build still tie-breaks on the op id, and it
       decides whether the fix protects what is already on a device or only what comes
       after it. These fixtures are engine rows rather than sessions, so the id-spelling
       asymmetry between a session's app id and its derived row id does not apply here. */
    const insert = op('zzzz-insert', { kind: 'insert', created_at: at });
    const del = op('aaaa-delete', { kind: 'delete', created_at: at });
    await putRaw(db, [insert, del]);
    const { transport, pushed } = scripted(['applied', 'applied']);
    await drainOutbox(db, transport);
    assert.deepEqual(
        pushed,
        ['zzzz-insert', 'aaaa-delete'],
        'operations with no counter still drain in id order, so a delete can overtake its insert',
    );

    /* All three kinds in one legacy millisecond, ids sorting the wrong way round: create,
       then change, then remove. */
    const db2 = await openLocalDb(fresh(), 'prod', 'acct-a');
    await putRaw(db2, [
        op('zzzz-insert', { kind: 'insert', created_at: at }),
        op('mmmm-update', { kind: 'update', created_at: at }),
        op('aaaa-delete', { kind: 'delete', created_at: at }),
    ]);
    const second = scripted(['applied', 'applied', 'applied']);
    await drainOutbox(db2, second.transport);
    assert.deepEqual(
        second.pushed,
        ['zzzz-insert', 'mmmm-update', 'aaaa-delete'],
        'the kinds are not ordered create, change, remove inside one legacy millisecond',
    );
});
