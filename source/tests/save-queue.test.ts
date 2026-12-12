import test from 'node:test';
import assert from 'node:assert/strict';
import { createSaveQueue } from '../src/lib/save-queue';

/* The queue against a controllable disk and a controllable clock: no real
   delays anywhere. A "disk" write is a promise the test settles itself. */

type S = { set: number; theme?: string; unit?: string };

function rig(initial: S | null = { set: 0 }) {
    const timers: { id: number; run: () => void }[] = [];
    let nextId = 1;
    const writes: S[] = [];                       // snapshots in the order they started
    const disk: { value: S | null } = { value: null };  // what is durable
    const pending: { state: S; ok: () => void; fail: (e: Error) => void }[] = [];
    const settled: boolean[] = [];
    const queue = createSaveQueue<S>({
        initial,
        write: (state) => new Promise<void>((resolve, reject) => {
            writes.push(state);
            pending.push({
                state,
                ok: () => { disk.value = state; resolve(); },
                fail: (e) => reject(e),
            });
        }),
        setTimer: (run) => { const id = nextId++; timers.push({ id, run }); return id; },
        clearTimer: (id) => { const i = timers.findIndex((t) => t.id === id); if (i >= 0) timers.splice(i, 1); },
        onSettled: (ok) => settled.push(ok),
    });
    const tick = () => new Promise<void>((r) => setImmediate(r));
    return {
        queue, timers, writes, disk, pending, settled, tick,
        fireTimers: () => { for (const t of timers.splice(0)) t.run(); },
        /** Settle the oldest write that has not settled yet. */
        async finish(ok = true) {
            await tick();
            const w = pending.shift();
            assert.ok(w, 'no write to finish');
            if (ok) w.ok(); else w.fail(new Error('disk full'));
            await tick();
        },
    };
}

test('an edit that was waiting for the debounce is not written after a newer commit', async () => {
    const r = rig();
    r.queue.change((c) => ({ ...c!, theme: 'dark' }));          // waits for the debounce
    const done = r.queue.commit((c) => ({ ...c!, set: 1 }));     // tapped at once
    assert.equal(r.timers.length, 0, 'the commit took over the waiting write');
    await r.finish();
    assert.deepEqual((await done).ok, true);
    r.fireTimers();                                              // nothing left to fire
    await r.tick();
    assert.deepEqual(r.disk.value, { set: 1, theme: 'dark' });
    assert.equal(r.writes.length, 1);
});

test('cancelling the waiting write loses no earlier edit, even one no screen has drawn yet', async () => {
    const r = rig();
    // Two edits and a commit in the same tick: nothing could have rendered between them.
    r.queue.change((c) => ({ ...c!, theme: 'dark' }));
    r.queue.change((c) => ({ ...c!, unit: 'lb' }));
    const done = r.queue.commit((c) => ({ ...c!, set: 1 }));
    await r.finish();
    await done;
    assert.deepEqual(r.disk.value, { set: 1, theme: 'dark', unit: 'lb' });
});

test('a write that already started cannot land on top of a newer one', async () => {
    const r = rig();
    r.queue.change((c) => ({ ...c!, theme: 'dark' }));
    r.fireTimers();                          // the old write starts now
    await r.tick();
    assert.equal(r.writes.length, 1, 'the old write is in flight');
    const done = r.queue.commit((c) => ({ ...c!, set: 1 }));
    await r.tick();
    assert.equal(r.writes.length, 1, 'the new write waits for the old one');
    await r.finish();                        // old write lands
    await r.finish();                        // new write runs after it
    await done;
    assert.deepEqual(r.disk.value, { set: 1, theme: 'dark' });
    // Whatever order the writes started in, the last one to land is the newest.
    assert.deepEqual(r.writes.at(-1), { set: 1, theme: 'dark' });
});

test('a write carries the newest state when it starts, not the state it was queued with', async () => {
    const r = rig();
    r.queue.change((c) => ({ ...c!, theme: 'dark' }));
    r.fireTimers();                          // write 1 starts with {theme: dark}
    await r.tick();
    r.queue.change((c) => ({ ...c!, unit: 'lb' }));   // edit while write 1 is in flight
    r.fireTimers();                          // write 2 is queued behind it
    await r.finish();                        // write 1 lands
    await r.finish();                        // write 2 lands
    assert.deepEqual(r.disk.value, { set: 0, theme: 'dark', unit: 'lb' });
});

test('a failed commit reports false, leaves the disk as it was and restores the state', async () => {
    const r = rig();
    r.queue.change((c) => ({ ...c!, theme: 'dark' }));
    r.fireTimers();
    await r.finish();                        // theme is durable
    assert.deepEqual(r.disk.value, { set: 0, theme: 'dark' });

    const done = r.queue.commit((c) => ({ ...c!, set: 1 }));
    await r.finish(false);                   // the disk refuses it
    const res = await done;
    assert.equal(res.ok, false);
    assert.deepEqual(r.disk.value, { set: 0, theme: 'dark' }, 'disk untouched');
    assert.deepEqual(r.queue.current(), { set: 0, theme: 'dark' }, 'the failed set never happened');
    assert.deepEqual(r.settled, [true, false]);
});

test('a failed commit puts the edit it replaced back in line', async () => {
    const r = rig();
    r.queue.change((c) => ({ ...c!, theme: 'dark' }));   // waiting for the debounce
    const done = r.queue.commit((c) => ({ ...c!, set: 1 }));
    await r.finish(false);
    assert.equal((await done).ok, false);
    assert.deepEqual(r.queue.current(), { set: 0, theme: 'dark' });
    assert.equal(r.timers.length, 1, 'the waiting edit is queued again');
    r.fireTimers();
    await r.finish();
    assert.deepEqual(r.disk.value, { set: 0, theme: 'dark' }, 'the earlier edit still reaches the disk');
});

test('a retry after a failed commit lands', async () => {
    const r = rig();
    const first = r.queue.commit((c) => ({ ...c!, set: 1 }));
    await r.finish(false);
    assert.equal((await first).ok, false);
    const second = r.queue.commit((c) => ({ ...c!, set: 1 }));
    await r.finish();
    assert.equal((await second).ok, true);
    assert.deepEqual(r.disk.value, { set: 1 });
});

test('a failed waiting write is reported and a later edit writes again', async () => {
    const r = rig();
    r.queue.change((c) => ({ ...c!, theme: 'dark' }));
    r.fireTimers();
    await r.finish(false);
    assert.deepEqual(r.settled, [false]);
    r.queue.change((c) => ({ ...c!, unit: 'lb' }));
    r.fireTimers();
    await r.finish();
    assert.deepEqual(r.disk.value, { set: 0, theme: 'dark', unit: 'lb' });
});

test('a failed commit is taken back out even when a newer edit arrived while it was in flight', async () => {
    const r = rig();
    const done = r.queue.commit((c) => ({ ...c!, set: 1 }));   // the set's write starts
    r.queue.change((c) => ({ ...c!, theme: 'dark' }));         // an edit while it is in flight
    await r.finish(false);                                     // the set's write is refused
    const res = await done;
    assert.equal(res.ok, false);
    assert.deepEqual(r.queue.current(), { set: 0, theme: 'dark' }, 'the set is gone, the newer edit is kept');
    r.fireTimers();                                            // the newer edit saves on its own
    await r.finish();
    assert.deepEqual(r.disk.value, { set: 0, theme: 'dark' }, 'the set never reaches the disk');
});

test('a later routine save does not revive a failed commit', async () => {
    const r = rig();
    const done = r.queue.commit((c) => ({ ...c!, set: 1 }));
    await r.finish(false);
    assert.equal((await done).ok, false);
    r.queue.change((c) => ({ ...c!, unit: 'lb' }));             // an ordinary edit afterwards
    r.fireTimers();
    await r.finish();
    assert.deepEqual(r.disk.value, { set: 0, unit: 'lb' });
    assert.equal(r.queue.current()!.set, 0);
});

test('two overlapping commits that are both refused leave neither edit behind', async () => {
    const r = rig();
    const a = r.queue.commit((c) => ({ ...c!, set: 1 }));      // starts first
    const b = r.queue.commit((c) => ({ ...c!, theme: 'dark' })); // starts before A settles
    await r.finish(false);                                      // A is refused
    await r.finish(false);                                      // B is refused
    assert.equal((await a).ok, false);
    assert.equal((await b).ok, false);
    assert.deepEqual(r.queue.current(), { set: 0 }, 'neither edit is in the state');
});

test('an ordinary write after two refused commits carries neither of them', async () => {
    const r = rig();
    const a = r.queue.commit((c) => ({ ...c!, set: 1 }));
    const b = r.queue.commit((c) => ({ ...c!, theme: 'dark' }));
    await r.finish(false);
    await r.finish(false);
    await a; await b;
    r.queue.change((c) => ({ ...c!, unit: 'lb' }));             // an ordinary edit afterwards
    r.fireTimers();
    await r.finish();
    assert.deepEqual(r.disk.value, { set: 0, unit: 'lb' }, 'neither refused edit reaches the disk');
});

test('the second of two overlapping commits keeps its own result', async () => {
    const r = rig();
    const a = r.queue.commit((c) => ({ ...c!, set: 1 }));
    const b = r.queue.commit((c) => ({ ...c!, theme: 'dark' }));
    await r.finish(false);                                      // A is refused
    await r.finish();                                           // B lands
    assert.equal((await a).ok, false);
    assert.equal((await b).ok, true);
    assert.deepEqual(r.queue.current(), { set: 0, theme: 'dark' });
    assert.deepEqual(r.disk.value, { set: 0, theme: 'dark' }, 'the refused set never lands');
});

test('settled() hides an unresolved commit while busy() counts it', async () => {
    const r = rig();
    assert.equal(r.queue.busy(), 0, 'nothing is unresolved');
    const a = r.queue.commit((c) => ({ ...c!, set: 1 }));
    assert.equal(r.queue.busy(), 1, 'the set is unresolved');
    assert.deepEqual(r.queue.current(), { set: 1 }, 'the newest state shows the pending set');
    assert.deepEqual(r.queue.settled(), { set: 0 }, 'the settled state does not');
    r.queue.change((c) => ({ ...c!, unit: 'lb' }));
    assert.deepEqual(r.queue.settled(), { set: 0, unit: 'lb' }, 'a newer ordinary edit is settled');
    await r.finish();
    await a;
    assert.equal(r.queue.busy(), 0, 'the commit resolved');
    assert.deepEqual(r.queue.settled(), { set: 1, unit: 'lb' }, 'now it counts everywhere');
});

test('a refused commit leaves busy() at zero and the settled state without it', async () => {
    const r = rig();
    const a = r.queue.commit((c) => ({ ...c!, set: 1 }));
    r.queue.change((c) => ({ ...c!, unit: 'lb' }));
    await r.finish(false);
    assert.equal((await a).ok, false);
    assert.equal(r.queue.busy(), 0);
    assert.deepEqual(r.queue.settled(), { set: 0, unit: 'lb' }, 'the newer edit stays, the set does not');
});

/* The reviewer's repro: after a refused set, an edit made while a held write is
   in flight can be dropped once a later commit is refused, because the log was
   cut by `version`, which also moves on a refusal. The queue now cuts by the seq
   the snapshot carries. This test fails when the cut is reverted, so it guards
   the fix. */
test('an edit made while a write is in flight survives a later refused commit', async () => {
    const r = rig({ set: 0 });

    /* A refused set moves the queue's version past the seq of its own edit. */
    const refusedSet = r.queue.commit((c) => ({ ...c!, set: 1 }));
    await r.finish(false);
    assert.equal((await refusedSet).ok, false);

    /* A unit change whose write is held open ... */
    r.queue.change((c) => ({ ...c!, unit: 'lb' }));
    r.fireTimers();
    await r.tick();
    /* ... and a newer edit that arrives while that write is in flight. */
    r.queue.change((c) => ({ ...c!, theme: 'dark' }));
    await r.finish();

    /* A second set, refused: it must not take the theme down with it. */
    const refusedAgain = r.queue.commit((c) => ({ ...c!, set: 2 }));
    await r.finish(false);
    assert.equal((await refusedAgain).ok, false);
    assert.equal(r.queue.current()?.theme, 'dark', 'the theme was never refused and is still in the state');

    /* The next write carries it to the disk. */
    r.queue.change((c) => ({ ...c!, unit: 'kg' }));
    r.fireTimers();
    await r.finish();
    assert.deepEqual(r.disk.value, { set: 0, unit: 'kg', theme: 'dark' });
});

/* The floor this branch sits on has a restore path, and the sync pull is a write
   to the same snapshot. These two cases are the seam between them, and they are
   written as the real interleave rather than as two calls in a row: `commit`
   applies its edit synchronously but starts its write on a microtask, so a change
   made immediately after `commit` lands before the write has captured anything.
   The tick is what puts the pull on the far side of that boundary, which is the
   case that matters: the restore's write already carries a snapshot when the pull
   arrives. */
test('a pull that lands while a restore is writing composes on the restore and is not lost', async () => {
    const r = rig({ set: 0 });

    /* The restore: the whole snapshot, written now. */
    const restore = r.queue.commit(() => ({ set: 7, theme: 'dark' }));

    /* One tick: the write has started, and its snapshot is the restored one. */
    await r.tick();
    assert.deepEqual(r.writes.at(-1), { set: 7, theme: 'dark' }, "the restore's write captured no pull");

    /* The pull arrives while that write is still in flight. */
    const afterPull = r.queue.change((c) => ({ ...c!, unit: 'lb' }));
    assert.equal(afterPull.set, 7, 'the pull composes on the restored snapshot, not the pre-restore one');
    assert.equal(afterPull.unit, 'lb');

    await r.finish();
    assert.equal((await restore).ok, true);
    assert.deepEqual(r.disk.value, { set: 7, theme: 'dark' }, 'the write that started before the pull carried only the restore');

    /* The pull's own write runs after it, and carries both. */
    r.fireTimers();
    await r.finish();
    assert.deepEqual(r.disk.value, { set: 7, theme: 'dark', unit: 'lb' }, 'the pulled change reaches the disk on top of the restore');
});

test('a restore that lands after a pull keeps the pulled rows and does not write them back over', async () => {
    const r = rig({ set: 0 });

    /* A pull merges into the queue and its write runs. */
    r.queue.change((c) => ({ ...c!, theme: 'dark' }));
    r.fireTimers();
    await r.finish();
    assert.deepEqual(r.disk.value, { set: 0, theme: 'dark' });

    /* Then the user restores a backup over it. The write starts before the next
       routine save arrives, so it is the restore's own snapshot that lands. */
    const restore = r.queue.commit(() => ({ set: 7, theme: 'dark' }));
    await r.tick();
    assert.deepEqual(r.writes.at(-1), { set: 7, theme: 'dark' }, "the restore's write captured the restore, not the state it replaced");

    r.queue.change((c) => ({ ...c!, unit: 'kg' }));
    r.fireTimers();
    await r.finish();
    assert.equal((await restore).ok, true);
    assert.deepEqual(r.disk.value, { set: 7, theme: 'dark' }, 'the restore landed without the later edit riding along');

    await r.finish();
    assert.deepEqual(r.disk.value, { set: 7, theme: 'dark', unit: 'kg' }, 'the later save composed on the restore, not on the state it replaced');
});

test('flush writes what the debounce is still holding, and resolves once it is on disk', async () => {
    /* Switching the account's database is the case this exists for: a debounced
       write left pending opens its database by whatever scope is current when it
       finally runs, so a switch has to be able to say "write it now, under the
       database that is still open, and tell me when it landed". */
    const r = rig();
    r.queue.change((c) => ({ ...c!, theme: 'dark' }));
    assert.equal(r.timers.length, 1, 'the write is waiting on the debounce');
    assert.equal(r.writes.length, 0);

    const flushed = r.queue.flush();
    await r.tick();
    assert.equal(r.timers.length, 0, 'the debounce is not left armed behind it');
    assert.equal(r.writes.length, 1, 'the pending state went to disk without waiting');
    assert.deepEqual(r.writes[0], { set: 0, theme: 'dark' });

    let done = false;
    void flushed.then(() => { done = true; });
    await r.tick();
    assert.equal(done, false, 'it resolves when the write lands, not when it starts');

    await r.finish();
    await flushed;
    assert.deepEqual(r.disk.value, { set: 0, theme: 'dark' });

    /* Nothing pending: flush is a no-op that still resolves. */
    await r.queue.flush();
    assert.equal(r.writes.length, 1);
});

test('a write that started before the queue was replaced never puts the previous state back', async () => {
    /* The account switch, in the queue's own terms. `replace` is what a switch does
       once the new scope's data is read; a write that was already carrying the
       previous scope's state can still be running, because reading the next scope is
       an await. If that write is allowed to record itself as the durable state, the
       queue believes the disk holds the previous account's records, `settled()` says
       so to the screens, and the next refused write rebuilds from it and writes it
       into the new account's database. */
    const r = rig({ set: 0, theme: 'a' });
    const flushed = r.queue.flush();
    await r.tick();
    assert.equal(r.writes.length, 1, 'the write is in flight, carrying the state before the switch');

    r.queue.replace({ set: 100, theme: 'b' });
    await r.finish();
    await flushed;

    assert.deepEqual(r.queue.current(), { set: 100, theme: 'b' });
    assert.deepEqual(r.queue.settled(), { set: 100, theme: 'b' }, 'the screens are not told the previous state is on disk');

    /* A refusal rebuilds from the durable state. It must rebuild from this state. */
    const refused = r.queue.commit((c) => ({ ...c!, set: 101 }));
    await r.finish(false);
    const res = await refused;
    assert.equal(res.ok, false);
    assert.deepEqual(res.state, { set: 100, theme: 'b' }, 'a refused write does not bring the previous state back');
    assert.deepEqual(r.queue.current(), { set: 100, theme: 'b' });

    /* And the next write carries this state, not the one the queue replaced. */
    r.fireTimers();
    await r.tick();
    assert.deepEqual(r.writes[r.writes.length - 1], { set: 100, theme: 'b' });
});

test('a failed write from the previous state does not raise the save notice on the new one', async () => {
    /* The notice is one value the screens render as "not saved". A write that was
       carrying the previous state when the queue was replaced fails afterwards: its
       failure is that state's, and telling the new state about it puts a statement
       about the wrong account in front of the person. */
    const r = rig({ set: 0, theme: 'a' });
    const flushed = r.queue.flush();
    await r.tick();
    r.queue.replace({ set: 100, theme: 'b' });
    await r.finish(false);
    await flushed;
    assert.deepEqual(r.settled, [], 'no notice was raised for the state the queue is no longer on');
});

test('a successful write from the previous state does not clear the new state\'s notice', async () => {
    const r = rig({ set: 0, theme: 'a' });
    const flushed = r.queue.flush();
    await r.tick();
    r.queue.replace({ set: 100, theme: 'b' });
    await r.finish();
    await flushed;
    assert.deepEqual(r.settled, [], 'the new state\'s notice was not cleared by a write that carried the old one');

    /* The current state's own write still reports, both ways: that is what clears a
       routine notice and what raises a real one. */
    const refused = r.queue.commit((c) => ({ ...c!, set: 101 }));
    await r.finish(false);
    await refused;
    assert.deepEqual(r.settled, [false]);
});

test('flush says whether the pending edit reached the disk, and a refused flush keeps it', async () => {
    /* Signing out writes what is pending into the account's own database first, and
       the sign-out must not happen if that write was refused: the person would be
       leaving a change they believe is saved. So flush reports, and a refused flush
       leaves the edit in the queue to be retried. */
    const r = rig({ set: 0 });
    r.queue.change((c) => ({ ...c!, theme: 'dark' }));
    const landed = r.queue.flush();
    await r.tick();
    await r.finish();
    assert.equal(await landed, true, 'a landed flush says it landed');
    assert.deepEqual(r.disk.value, { set: 0, theme: 'dark' });

    r.queue.change((c) => ({ ...c!, unit: 'kg' }));
    const refused = r.queue.flush();
    await r.tick();
    await r.finish(false);
    assert.equal(await refused, false, 'a refused flush says it did not land');
    assert.deepEqual(r.queue.current(), { set: 0, theme: 'dark', unit: 'kg' }, 'and the edit is still there to retry');
});

test('a sealed queue takes no new edits, still writes what is pending, and takes edits again when unsealed', async () => {
    /* Signing out seals the queue before it flushes: an edit composed during the
       flush would be applied to the state the switch is about to replace, and the
       replace would drop it. What is already pending still has to reach the disk,
       which is the whole point of the flush that follows. */
    const r = rig({ set: 0 });
    r.queue.change((c) => ({ ...c!, theme: 'dark' }));
    r.queue.seal();

    r.queue.change((c) => ({ ...c!, unit: 'kg' }));
    assert.deepEqual(r.queue.current(), { set: 0, theme: 'dark' }, 'an edit made while sealed is not applied');

    const landed = r.queue.flush();
    await r.tick();
    await r.finish();
    assert.equal(await landed, true);
    assert.deepEqual(r.disk.value, { set: 0, theme: 'dark' }, 'what was pending still reached the disk');

    const refused = await r.queue.commit((c) => ({ ...c!, set: 9 }));
    assert.equal(refused.ok, false, 'a critical write while sealed is refused, not silently dropped');

    r.queue.unseal();
    r.queue.change((c) => ({ ...c!, unit: 'kg' }));
    assert.deepEqual(r.queue.current(), { set: 0, theme: 'dark', unit: 'kg' }, 'edits work again after a sign-out that did not happen');
});

/* The mechanism the session controls rely on: a flush issued while a commit is
   unresolved is not dropped and cannot be overtaken. This is what a Skip rest
   pressed while a set is still saving now goes through. */

test('a flush issued while a commit is unresolved carries the newer edit and lands after it', async () => {
    const r = rig();
    const set = r.queue.commit((c) => ({ ...c!, set: 1 }));      // the set write, in flight
    await r.tick();
    assert.equal(r.pending.length, 1, 'the set write is in flight');

    r.queue.change((c) => ({ ...c!, theme: 'ready' }));          // the control, pressed now
    const flushed = r.queue.flush();
    assert.deepEqual(r.queue.current(), { set: 1, theme: 'ready' }, 'the control applied at once');
    assert.equal(r.pending.length, 1, 'nothing is written over the write in flight');

    await r.finish();                                            // the set's write lands
    await r.tick();
    assert.equal(r.pending.length, 1, 'the flushed write starts only after it');
    await r.finish();                                            // the flushed write lands

    assert.equal(await flushed, true);
    assert.deepEqual(r.disk.value, { set: 1, theme: 'ready' }, 'the newer state is on disk, and it is last');
    assert.equal((await set).ok, true);
});
