/* The sync port: the seam between the sync UI (lane U) and the client that talks
 * to Supabase (lane L).
 *
 * Types and one interface only: no React, no storage, no network. The rules
 * these types carry come from docs/sync/contract-draft.md (draft, not frozen):
 *   §1  a client-generated op id, unique per account, survives a retry
 *   §3  edit against an edit is `conflict_rev`; edit against a delete is
 *       `conflict_deleted` and the delete wins
 *   §5  the outbox is per account, so a pending operation for one account is
 *       never sent under another
 *
 * Lane U renders the states this port reports. It never decides what is sent,
 * and it never talks to a server itself.
 */

export type AccountId = string;

export type Account = {
    id: AccountId;
    /** Shown in the account sheet. A first name is enough. */
    name: string;
    email: string;
};

export type OpKind =
    | 'set.log'
    | 'set.undo'
    | 'session.close'
    | 'session.rename'
    | 'food.log'
    | 'food.edit'
    | 'meal.save'
    | 'targets.write';

/** One queued write. `opId` is unique per account and is reused on every retry,
 *  so a lost response or a second tab cannot apply the same change twice. */
export type SyncOp = {
    opId: string;
    accountId: AccountId;
    kind: OpKind;
    recordId: string;
    /** The revision the edit was computed on. Absent for events (a logged set). */
    baseRev?: number;
    /** When the change was made on this device. */
    at: number;
};

/** What the server did with an operation (contract §1 and §3). */
export type OpOutcome =
    /** Written. */
    | 'applied'
    /** The op id was already recorded: the change is in, nothing was written again. */
    | 'duplicate'
    /** The row moved on: refetch it and re-apply on the new revision. */
    | 'conflict_rev'
    /** The row is tombstoned on the server. The delete wins. */
    | 'conflict_deleted'
    /** Nothing reached the server. The operation keeps its op id and waits. */
    | 'offline';

export type OpResult = {
    opId: string;
    outcome: OpOutcome;
    /** The revision after the write, when the server applied one. */
    rev?: number;
};

export type SyncPort = {
    /** 'fake' is the lane U stand-in. 'live' is lane L's client. */
    readonly kind: 'fake' | 'live';
    accounts(): Promise<Account[]>;
    currentAccount(): Promise<Account | null>;
    /** Allowed with operations still pending: the outbox travels with the account. */
    switchAccount(id: AccountId): Promise<void>;
    /** Operations still owed to the server for this account, oldest first. */
    pending(id: AccountId): Promise<SyncOp[]>;
    /** Send this account's outbox. Never touches another account's operations. */
    flush(id: AccountId): Promise<OpResult[]>;
    /** Called whenever the outbox or the current account changes. Returns an unsubscribe. */
    subscribe(onChange: () => void): () => void;
};
