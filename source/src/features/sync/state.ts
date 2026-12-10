/* The four visible states of contract §5, derived from the outbox and the last
 * send results. Pure: no React, no port, no clock of its own.
 *
 *   saved    the change is on this device, nothing is owed to the server
 *   waiting  operations are queued (or held back by a paused client)
 *   synced   nothing is owed and the account has synced at least once
 *   failed   the last attempt left work behind: retryable, or a conflict
 *
 * A failed operation keeps its op id, so retrying it cannot duplicate it.
 */

import type { OpResult } from './contract';

export type SyncState = 'saved' | 'waiting' | 'synced' | 'failed';

/** The line under the state, and the reason the state is what it is. */
export type SyncDetailKey =
    | 'syncOffline'
    | 'syncRetryHint'
    | 'syncConflictRev'
    | 'syncConflictDeleted';

export type SyncInput = {
    /** Operations waiting for a first attempt. */
    queued: number;
    /** Operations whose attempt never reached the server. */
    failedOffline: number;
    /** Operations the server refused because the row moved on. */
    conflictRev: number;
    /** Operations the server refused because the row was deleted elsewhere. */
    conflictDeleted: number;
    /** Last successful send for this account, or null if it never synced. */
    lastSyncedAt: number | null;
    online: boolean;
};

export type SyncView = {
    state: SyncState;
    /** Everything still owed to the server. */
    pending: number;
    /** Failures a retry can fix by itself. */
    failed: number;
    /** Failures that need the row refetched or the user's decision (lane L). */
    conflicts: number;
    /** True only when a retry is worth offering. */
    retryable: boolean;
    detailKey: SyncDetailKey | null;
    labelKey: 'syncSaved' | 'syncWaiting' | 'syncSynced' | 'syncFailed';
    lastSyncedAt: number | null;
};

const LABEL: Record<SyncState, SyncView['labelKey']> = {
    saved: 'syncSaved',
    waiting: 'syncWaiting',
    synced: 'syncSynced',
    failed: 'syncFailed',
};

export function deriveSyncState(input: SyncInput): SyncView {
    const queued = Math.max(0, input.queued);
    const failedOffline = Math.max(0, input.failedOffline);
    const conflictRev = Math.max(0, input.conflictRev);
    const conflictDeleted = Math.max(0, input.conflictDeleted);
    const pending = queued + failedOffline + conflictRev + conflictDeleted;
    const conflicts = conflictRev + conflictDeleted;

    let state: SyncState;
    let detailKey: SyncDetailKey | null = null;

    if (failedOffline + conflicts > 0) {
        state = 'failed';
        if (conflictRev > 0) detailKey = 'syncConflictRev';
        else if (conflictDeleted > 0) detailKey = 'syncConflictDeleted';
        else if (input.online) detailKey = 'syncRetryHint';
        else detailKey = 'syncOffline';
    } else if (queued > 0) {
        state = 'waiting';
        detailKey = input.online ? null : 'syncOffline';
    } else if (input.lastSyncedAt !== null) {
        state = 'synced';
    } else {
        state = 'saved';
    }

    return {
        state,
        pending,
        failed: failedOffline,
        conflicts,
        retryable: failedOffline > 0 && input.online,
        detailKey,
        labelKey: LABEL[state],
        lastSyncedAt: input.lastSyncedAt,
    };
}

/** Count the last send results per outcome, so the view can be derived from them. */
export function summarizeResults(results: OpResult[]): {
    applied: number; duplicate: number; failedOffline: number; conflictRev: number; conflictDeleted: number;
} {
    const out = { applied: 0, duplicate: 0, failedOffline: 0, conflictRev: 0, conflictDeleted: 0 };
    for (const r of results) {
        if (r.outcome === 'applied') out.applied += 1;
        else if (r.outcome === 'duplicate') out.duplicate += 1;
        else if (r.outcome === 'offline') out.failedOffline += 1;
        else if (r.outcome === 'conflict_rev') out.conflictRev += 1;
        else if (r.outcome === 'conflict_deleted') out.conflictDeleted += 1;
    }
    return out;
}

/** True when the last send moved something: the account has now synced once. */
export function touchedServer(results: OpResult[]): boolean {
    return results.some((r) => r.outcome === 'applied' || r.outcome === 'duplicate');
}
