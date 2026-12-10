/* Sync feature: the port, the four states, and the screens that show them.
 *
 * Lane U builds the UI against the draft contract in docs/sync/contract-draft.md
 * and a stand-in port. Lane L replaces `createSyncPort` with the real client; the
 * screens and the state derivation do not change when it does.
 */

import type { SyncPort } from './contract';
import { FakeSyncPort, makeOp } from './fake-port';

export type { Account, AccountId, OpKind, OpOutcome, OpResult, SyncOp, SyncPort } from './contract';
export type { SyncState, SyncView } from './state';
export { deriveSyncState, summarizeResults, touchedServer } from './state';
export { SyncProvider, useSync } from './useSync';
export type { SyncApi } from './useSync';
export { SyncBar, SyncCard } from './SyncStatus';
export { AccountSheet } from './AccountSheet';

/** ?sync=saved|waiting|synced|failed|conflict picks the state a reviewer opens. */
type Scenario = 'saved' | 'waiting' | 'synced' | 'failed' | 'conflict';

const SCENARIOS: Scenario[] = ['saved', 'waiting', 'synced', 'failed', 'conflict'];

function devScenario(): Scenario {
    try {
        const raw = new URLSearchParams(window.location.search).get('sync');
        return SCENARIOS.includes(raw as Scenario) ? (raw as Scenario) : 'saved';
    } catch {
        return 'saved';
    }
}

/**
 * The port the UI runs against, or null when this build has none.
 *
 * Null is every production build today: a fake port in the shipped bundle would
 * let the app claim "synced" with no server behind it. build.mjs fails if the
 * fake port's marker string reaches the production assets.
 */
export function createSyncPort(): SyncPort | null {
    if (!__DEV__) return null;

    const scenario = devScenario();
    if (scenario === 'waiting') {
        const port = new FakeSyncPort({ paused: true });
        port.seedPending('acct-amina', 2);
        return port;
    }
    if (scenario === 'synced') {
        const port = new FakeSyncPort();
        port.seedPending('acct-amina', 1);
        return port;
    }
    if (scenario === 'failed') {
        const port = new FakeSyncPort({ online: false });
        port.seedPending('acct-amina', 2);
        return port;
    }
    if (scenario === 'conflict') {
        const port = new FakeSyncPort();
        port.bumpRev('acct-amina', 'acct-amina-row');
        port.enqueue(makeOp({
            accountId: 'acct-amina', opId: 'conflict-1', recordId: 'acct-amina-row',
            kind: 'food.edit', baseRev: 0,
        }));
        return port;
    }
    return new FakeSyncPort();
}
