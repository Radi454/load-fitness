/* A stand-in for the Supabase client, for the sync UI only.
 *
 * It is not a database and it is not shipped: `createSyncPort` builds it behind
 * `if (__DEV__)`, and scripts/build.mjs fails the build if the marker string
 * 'fake-sync-port' reaches assets/app.*.js.
 *
 * It does implement the parts of docs/sync/contract-draft.md the UI has to show,
 * so the four states are driven by real outcomes and not by hardcoded flags:
 *   §1  the same op id twice is `duplicate`, and the second send writes nothing
 *   §3  a stale `baseRev` is `conflict_rev`; a tombstoned row is `conflict_deleted`
 *   §5  each account has its own outbox; `flush(a)` never sends b's operations
 *
 * Faults are injected, not timed: `setOnline(false)` and `failNext(n)`.
 */

import type { Account, AccountId, OpResult, SyncOp, SyncPort } from './contract';

/** A string that exists only while this module is in the bundle. */
export const FAKE_PORT_CANARY = 'fake-sync-port';

const rowKey = (accountId: AccountId, recordId: string) => `${accountId}:${recordId}`;

export type FakeRow = { rev: number; deleted: boolean };

export class FakeSyncPort implements SyncPort {
    readonly kind = 'fake' as const;

    private readonly accountList: Account[];
    private me: AccountId;
    private readonly outboxes = new Map<AccountId, SyncOp[]>();
    private readonly appliedOps = new Map<AccountId, Set<string>>();
    private readonly rows = new Map<string, FakeRow>();
    private readonly listeners = new Set<() => void>();
    private online = true;
    private failuresLeft = 0;
    /** While true, `flush` returns nothing and keeps the outbox: the 'waiting' state. */
    private sendsPaused = false;

    constructor(options: {
        accounts?: Account[];
        current?: AccountId;
        seed?: SyncOp[];
        online?: boolean;
        paused?: boolean;
    } = {}) {
        this.accountList = options.accounts ?? [
            { id: 'acct-amina', name: 'Amina', email: 'amina@load.test' },
            { id: 'acct-youssef', name: 'Youssef', email: 'youssef@load.test' },
        ];
        this.me = options.current ?? this.accountList[0].id;
        this.online = options.online ?? true;
        this.sendsPaused = options.paused ?? false;
        for (const op of options.seed ?? []) this.enqueue(op);
    }

    /* ---------- port ---------- */

    async accounts(): Promise<Account[]> {
        return this.accountList.map((a) => ({ ...a }));
    }

    async currentAccount(): Promise<Account | null> {
        const found = this.accountList.find((a) => a.id === this.me);
        return found ? { ...found } : null;
    }

    async switchAccount(id: AccountId): Promise<void> {
        if (!this.accountList.some((a) => a.id === id)) throw new Error(`unknown-account: ${id}`);
        if (this.me === id) return;
        this.me = id;
        this.emit();
    }

    async pending(id: AccountId): Promise<SyncOp[]> {
        return [...(this.outboxes.get(id) ?? [])];
    }

    async flush(id: AccountId): Promise<OpResult[]> {
        if (this.sendsPaused) return [];
        if (this.failuresLeft > 0) {
            this.failuresLeft -= 1;
            return this.holdEverything(id);
        }
        if (!this.online) return this.holdEverything(id);

        const queue = this.outboxes.get(id) ?? [];
        const results: OpResult[] = [];
        const stillQueued: SyncOp[] = [];
        const applied = this.appliedOps.get(id) ?? new Set<string>();
        this.appliedOps.set(id, applied);

        for (const op of queue) {
            if (applied.has(op.opId)) {
                results.push({ opId: op.opId, outcome: 'duplicate' });
                continue;
            }
            const key = rowKey(id, op.recordId);
            const row = this.rows.get(key);
            if (row?.deleted) {
                results.push({ opId: op.opId, outcome: 'conflict_deleted' });
                stillQueued.push(op);
                continue;
            }
            if (op.baseRev !== undefined && row && row.rev !== op.baseRev) {
                results.push({ opId: op.opId, outcome: 'conflict_rev', rev: row.rev });
                stillQueued.push(op);
                continue;
            }
            const next: FakeRow = { rev: (row?.rev ?? 0) + 1, deleted: false };
            this.rows.set(key, next);
            applied.add(op.opId);
            results.push({ opId: op.opId, outcome: 'applied', rev: next.rev });
        }

        this.outboxes.set(id, stillQueued);
        this.emit();
        return results;
    }

    subscribe(onChange: () => void): () => void {
        this.listeners.add(onChange);
        return () => { this.listeners.delete(onChange); };
    }

    /* ---------- test and review hooks ---------- */

    /** Queue an operation on the account that owns it (never on the current one). */
    enqueue(op: SyncOp): void {
        const list = this.outboxes.get(op.accountId) ?? [];
        if (!list.some((x) => x.opId === op.opId)) list.push(op);
        this.outboxes.set(op.accountId, list);
        this.emit();
    }

    /** `n` queued operations for one account, as if the user had just logged them. */
    seedPending(accountId: AccountId, n: number, kind: SyncOp['kind'] = 'set.log'): SyncOp[] {
        const made: SyncOp[] = [];
        for (let i = 0; i < n; i += 1) {
            const op: SyncOp = {
                opId: `${accountId}-op-${Date.now().toString(36)}-${i}`,
                accountId,
                kind,
                recordId: `${accountId}-record-${i}`,
                at: Date.now() + i,
            };
            this.enqueue(op);
            made.push(op);
        }
        return made;
    }

    setOnline(next: boolean): void {
        this.online = next;
        this.emit();
    }

    isOnline(): boolean {
        return this.online;
    }

    pauseSends(next: boolean): void {
        this.sendsPaused = next;
        this.emit();
    }

    /** The next `n` flushes fail as if the connection dropped mid-send. */
    failNext(n = 1): void {
        this.failuresLeft = n;
    }

    /** A row another device deleted: the next edit against it is `conflict_deleted`. */
    tombstone(accountId: AccountId, recordId: string): void {
        const key = rowKey(accountId, recordId);
        const row = this.rows.get(key) ?? { rev: 0, deleted: false };
        this.rows.set(key, { rev: row.rev + 1, deleted: true });
    }

    /** A row another device edited: the next edit on an older revision is `conflict_rev`. */
    bumpRev(accountId: AccountId, recordId: string): void {
        const key = rowKey(accountId, recordId);
        const row = this.rows.get(key) ?? { rev: 0, deleted: false };
        this.rows.set(key, { rev: row.rev + 1, deleted: row.deleted });
    }

    rowOf(accountId: AccountId, recordId: string): FakeRow | undefined {
        const row = this.rows.get(rowKey(accountId, recordId));
        return row ? { ...row } : undefined;
    }

    private holdEverything(id: AccountId): OpResult[] {
        return (this.outboxes.get(id) ?? []).map((op) => ({ opId: op.opId, outcome: 'offline' as const }));
    }

    private emit(): void {
        for (const listener of this.listeners) listener();
    }
}

/** An operation for a queue, with the id the caller can assert on later. */
export function makeOp(op: Partial<SyncOp> & { accountId: AccountId; opId: string }): SyncOp {
    return {
        kind: 'food.edit',
        recordId: `${op.accountId}-row`,
        at: 1_766_000_000_000,
        ...op,
    };
}
