/* The window between "the session is saved" and "the session must be uploaded".
 *
 * endActive commits the closed session to the device and then starts an enqueue it
 * does not wait for. If the app dies in that window the session is on the device and
 * nowhere else: no operation exists, so nothing is pending, nothing errors, and no
 * later pass notices. The close now writes the intent to the outbox before the state
 * write, so a crash leaves work the next pass picks up rather than work that never
 * existed.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { IDBFactory } from 'fake-indexeddb';
import { closeSessionStep } from '../src/lib/sync/close';
import { SyncClient } from '../src/lib/sync/app';
import { openLocalDb, readOutbox } from '../src/lib/sync/local';
import { emptySnapshot } from '../src/lib/storage';
import type { Session, Snapshot } from '../src/lib/types';

const USER = '11111111-1111-1111-1111-111111111111';
const config = { url: 'http://sync.test', anonKey: 'k', token: USER, userId: USER, env: 'test' };

const open: Session = {
    id: 'aaaaaaaa-0000-4000-8000-000000000001',
    at: 1_765_400_000_000,
    name: 'Push',
    entries: [
        {
            exId: 'bench-press',
            target: [8, 12],
            rest: 120,
            active: 40,
            sets: [{ reps: 8, weight: 60, rir: 2, at: 1_765_400_100_000, done: true, kind: 'work' }],
        },
    ],
};

const withOpen = (): Snapshot => ({ ...emptySnapshot(), active: { session: open, startedAt: open.at } as Snapshot['active'] });

const accepting = (async () => ({ ok: true, status: 200, text: async () => 'applied', json: async () => 'applied' })) as unknown as typeof fetch;

test('a close that dies before the state write has already left the intent to upload', async () => {
    const factory = new IDBFactory();
    const client = new SyncClient(config, factory, accepting);
    await client.open();

    /* The commit is where the app stops: whatever happens after it, in the old order
       the enqueue had not started yet, so the operation did not exist. */
    await assert.rejects(
        closeSessionStep({
            client,
            snapshot: withOpen(),
            end: 1_765_403_600_000,
            commit: async () => {
                throw new Error('the app closed here');
            },
        }),
        /the app closed here/,
    );

    const db = await openLocalDb(factory, 'test', USER);
    const pending = await readOutbox(db, 'pending');
    assert.equal(pending.length, 1, 'the intent outlived the crash');
    assert.equal(pending[0].kind, 'insert');
    assert.equal(pending[0].table, 'workout_sessions');
});

test('the intent left by a close goes up on the next pass, without the close being repeated', async () => {
    const factory = new IDBFactory();
    const calls: string[] = [];
    const fetchImpl = (async (input: RequestInfo | URL) => {
        const path = String(input);
        calls.push(path);
        if (path.endsWith('/rpc/pull_watermark')) return { ok: true, status: 200, text: async () => '900', json: async () => 900 };
        if (path.includes('/rpc/')) return { ok: true, status: 200, text: async () => '"applied"', json: async () => 'applied' };
        return { ok: true, status: 200, text: async () => '[]', json: async () => [] };
    }) as unknown as typeof fetch;

    const first = new SyncClient(config, factory, fetchImpl);
    await first.open();
    const step = await closeSessionStep({ client: first, snapshot: withOpen(), end: 1_765_403_600_000, commit: async () => 'committed' });
    assert.equal(step.session?.end, 1_765_403_600_000, 'the close still produces the closed session');
    assert.equal(step.result, 'committed');

    /* The app dies here. The next launch builds a client over the same database. */
    const next = new SyncClient(config, factory, fetchImpl);
    const out = await next.syncNow();
    assert.equal(out.pushed, 1, 'the next pass sent it');
    assert.equal(out.pending, 0);
    assert.ok(calls.some((c) => c.includes('/rpc/apply_session_op')));
});

test('a close with no session leaves nothing to upload', async () => {
    const factory = new IDBFactory();
    const step = await closeSessionStep({ client: null, snapshot: withOpen(), end: 1_765_403_600_000, commit: async () => 'committed' });
    assert.equal(step.intent, false, 'a device with no account keeps its sessions to itself');
    assert.equal(step.session?.end, 1_765_403_600_000);
});

test('a close with nothing open is a no-op', async () => {
    const factory = new IDBFactory();
    const client = new SyncClient(config, factory, accepting);
    await client.open();
    const step = await closeSessionStep({ client, snapshot: emptySnapshot(), end: 1_765_403_600_000, commit: async () => 'committed' });
    assert.equal(step.session, null);
    assert.equal(step.intent, false);
});
