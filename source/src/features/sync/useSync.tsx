/* Sync state for the shell: who is signed in, what each account still owes the
 * server, and the one visible state for the account on screen.
 *
 * The port owns the outbox (lane L). This provider only reads it, sends it when
 * asked, and turns the result into one of the four states of contract §5.
 */

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { Account, AccountId, OpResult, SyncOp, SyncPort } from './contract';
import { deriveSyncState, summarizeResults, touchedServer } from './state';
import type { SyncView } from './state';

export type SyncApi = {
    port: SyncPort;
    view: SyncView;
    accounts: Account[];
    current: Account | null;
    pendingFor: (id: AccountId) => number;
    lastSyncedAt: number | null;
    busy: boolean;
    online: boolean;
    syncNow: () => Promise<void>;
    switchTo: (id: AccountId) => Promise<void>;
};

const Ctx = createContext<SyncApi | null>(null);

const browserOnline = () => {
    try { return typeof navigator === 'undefined' ? true : navigator.onLine !== false; } catch { return true; }
};

export function SyncProvider({ port, children }: { port: SyncPort; children: React.ReactNode }) {
    const [accounts, setAccounts] = useState<Account[]>([]);
    const [current, setCurrent] = useState<Account | null>(null);
    const [outboxes, setOutboxes] = useState<Record<AccountId, SyncOp[]>>({});
    const [results, setResults] = useState<Record<AccountId, OpResult[]>>({});
    const [lastSynced, setLastSynced] = useState<Record<AccountId, number | null>>({});
    const [busy, setBusy] = useState(false);
    const [online, setOnline] = useState(browserOnline);
    const sending = useRef(false);
    const attempted = useRef('');

    const refresh = useCallback(async () => {
        const list = await port.accounts();
        const me = await port.currentAccount();
        const next: Record<AccountId, SyncOp[]> = {};
        for (const account of list) next[account.id] = await port.pending(account.id);
        setAccounts(list);
        setCurrent(me);
        setOutboxes(next);
    }, [port]);

    useEffect(() => {
        let alive = true;
        void (async () => { if (alive) await refresh(); })();
        const off = port.subscribe(() => { void refresh(); });
        return () => { alive = false; off(); };
    }, [port, refresh]);

    useEffect(() => {
        const up = () => setOnline(true);
        const down = () => setOnline(false);
        window.addEventListener('online', up);
        window.addEventListener('offline', down);
        return () => { window.removeEventListener('online', up); window.removeEventListener('offline', down); };
    }, []);

    const syncNow = useCallback(async () => {
        if (sending.current) return;
        sending.current = true;
        setBusy(true);
        try {
            const me = await port.currentAccount();
            if (!me) return;
            const out = await port.flush(me.id);
            setResults((all) => ({ ...all, [me.id]: out }));
            if (touchedServer(out)) {
                setLastSynced((all) => ({ ...all, [me.id]: Date.now() }));
            }
            await refresh();
        } finally {
            sending.current = false;
            setBusy(false);
        }
    }, [port, refresh]);

    /* One automatic attempt per account and queue size: a failed send is not
       retried in a loop, it waits for the retry button or a reconnect. */
    useEffect(() => {
        if (!current || !online) return;
        const queued = outboxes[current.id]?.length ?? 0;
        if (!queued) return;
        const key = `${current.id}:${queued}`;
        if (attempted.current === key) return;
        attempted.current = key;
        void syncNow();
    }, [current, online, outboxes, syncNow]);

    const switchTo = useCallback(async (id: AccountId) => {
        await port.switchAccount(id);
        await refresh();
    }, [port, refresh]);

    const view = useMemo(() => {
        if (!current) {
            return deriveSyncState({
                queued: 0, failedOffline: 0, conflictRev: 0, conflictDeleted: 0, lastSyncedAt: null, online,
            });
        }
        const out = results[current.id] ?? [];
        const counts = summarizeResults(out);
        const queuedTotal = outboxes[current.id]?.length ?? 0;
        const failedHere = counts.failedOffline + counts.conflictRev + counts.conflictDeleted;
        return deriveSyncState({
            queued: Math.max(0, queuedTotal - failedHere),
            failedOffline: counts.failedOffline,
            conflictRev: counts.conflictRev,
            conflictDeleted: counts.conflictDeleted,
            lastSyncedAt: lastSynced[current.id] ?? null,
            online,
        });
    }, [current, results, outboxes, lastSynced, online]);

    const value: SyncApi = {
        port,
        view,
        accounts,
        current,
        pendingFor: (id) => outboxes[id]?.length ?? 0,
        lastSyncedAt: current ? lastSynced[current.id] ?? null : null,
        busy,
        online,
        syncNow,
        switchTo,
    };

    return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** Null when the build has no sync port, which is every production build today. */
export function useSync(): SyncApi | null {
    return useContext(Ctx);
}
