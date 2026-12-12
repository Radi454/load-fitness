/* The close, and the window inside it.
 *
 * endActive commits the closed session to the device and then starts an enqueue it
 * does not wait for. A crash in that window leaves a session the account never gets:
 * no operation exists, so nothing is pending, nothing errors, and no later pass can
 * notice, because the poll only drains a queue the session never entered.
 *
 * The order here is the fix. The intent to upload is written first, in the same
 * IndexedDB transaction that writes the rows it describes (commitUnit), and only then
 * is the device's own state written. A crash after the intent leaves work the next
 * pass picks up. A crash before it leaves the session open, which is what the device
 * shows, rather than a session that looks saved and will never leave.
 *
 * The limit, for the guide: the intent is durable and the send is not atomic with it.
 * The drain is at least once, so a session can be offered twice; the function answers
 * duplicate the second time and the queue settles.
 */
import type { Session, Snapshot } from '../types';
import type { SyncClient } from './app';

/** The session a close produces, or null when nothing is open. */
export function closedSession(snapshot: Snapshot, end: number): Session | null {
    const active = snapshot.active as { session?: Session } | null | undefined;
    const session = active?.session;
    return session ? { ...session, end } : null;
}

/**
 * One close: the intent first, then the state write.
 *
 * `commit` is the caller's own write of the closed state, passed in so this can be
 * tested without a screen. It runs after the intent is durable, and its result is
 * handed back untouched.
 */
export async function closeSessionStep<R>(opts: {
    client: SyncClient | null;
    snapshot: Snapshot;
    end: number;
    commit: () => Promise<R>;
}): Promise<{ session: Session | null; intent: boolean; result: R }> {
    const session = closedSession(opts.snapshot, opts.end);
    /* A device with no session keeps its sessions to itself: there is no account to
       write an intent for, and a queue entry with no account behind it is the thing
       that would carry one person's history into another person's account. */
    const intent = session && opts.client ? await opts.client.enqueueSession(session) : false;
    const result = await opts.commit();
    return { session, intent, result };
}
