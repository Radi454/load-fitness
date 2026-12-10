import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useLocalState } from '@instinct/files';
import { DEFAULT_SETTINGS } from './types';
import type { Active, BodyEntry, CardioEntry, Checkin, Session, Settings, Snapshot, Template } from './types';
import {
    emptySnapshot, idbLoad, idbSave, makeBackup, mergeSnapshot, migrateLegacy, normalizeSnapshot,
    parseBackup, withDefaults,
} from './storage';
import type { MergeSummary } from './storage';
import { mergePulled, readSyncConfig, SyncClient } from './sync/app';

const CHUNK = 20;
const CHUNKS = 6;

/* How often a visible tab asks the server for what changed. A placeholder: the
   screens lane owns the real policy (backoff, what the user is told, a manual
   retry), and this is only here so a second device shows up without a reload. */
const SYNC_POLL_MS = 5000;

type KitMeta = {
    settings: Settings; templates: Template[]; body: BodyEntry[]; checkins: Checkin[];
    cardio: CardioEntry[]; active: Active | null; updatedAt: number;
};

export type Backend = 'device' | 'preview' | 'checking';

/** What the app can say about sync today. The screens lane turns this into words. */
export type SyncStatus = {
    state: 'off' | 'idle' | 'syncing' | 'offline' | 'error';
    pending: number;
    error: string | null;
};

export type DB = {
    ready: boolean;
    backend: Backend;
    writeError: string | null;
    retryWrite: () => void;
    settings: Settings;
    sessions: Session[];
    templates: Template[];
    body: BodyEntry[];
    checkins: Checkin[];
    cardio: CardioEntry[];
    active: Active | null;
    activeBroken: boolean;
    commitActive: (a: Active | null) => Promise<boolean>;
    setSettings: (s: Settings) => void;
    patchSettings: (p: Partial<Settings>) => void;
    addSession: (s: Session) => void;
    deleteSession: (id: string) => void;
    setTemplates: (t: Template[]) => void;
    setBody: (b: BodyEntry[]) => void;
    setCheckins: (c: Checkin[]) => void;
    setCardio: (c: CardioEntry[]) => void;
    setActive: (a: Active | null) => void;
    replaceAll: (data: Partial<Snapshot>) => void;
    clearTraining: () => void;
    exportBackup: () => string;
    importBackup: (text: string) => { ok: boolean; error?: string; added?: MergeSummary };
    sync: SyncStatus;
};

const Ctx = createContext<DB | null>(null);

function safeActive(a: Active | null): Active | null {
    if (!a || typeof a !== 'object') return null;
    if (!a.session || !Array.isArray(a.session.entries) || !a.session.entries.length) return null;
    if (typeof a.ex !== 'number' || typeof a.set !== 'number') return null;
    if (!a.session.entries[a.ex]) return null;
    return a;
}

export function StoreProvider({ children }: { children: React.ReactNode }) {
    const [meta, setMeta, metaSaved] = useLocalState('load.v2.meta', null as KitMeta | null);
    const [k0, setK0, k0s] = useLocalState('load.v2.s0', [] as Session[]);
    const [k1, setK1, k1s] = useLocalState('load.v2.s1', [] as Session[]);
    const [k2, setK2, k2s] = useLocalState('load.v2.s2', [] as Session[]);
    const [k3, setK3, k3s] = useLocalState('load.v2.s3', [] as Session[]);
    const [k4, setK4, k4s] = useLocalState('load.v2.s4', [] as Session[]);
    const [k5, setK5, k5s] = useLocalState('load.v2.s5', [] as Session[]);

    const [snap, setSnap] = useState<Snapshot | null>(null);
    const snapRef = useRef<Snapshot | null>(null);
    snapRef.current = snap;
    const [backend, setBackend] = useState<Backend>('checking');
    const [writeError, setWriteError] = useState<string | null>(null);
    const hydrated = useRef(false);
    const saveTimer = useRef<number | null>(null);
    const lastSaved = useRef<string>('');
    const [sync, setSync] = useState<SyncStatus>({ state: 'off', pending: 0, error: null });
    const syncClient = useRef<SyncClient | null>(null);
    const syncStarted = useRef(false);

    /* Hydrate: device storage first, then the hosted viewer's store. */
    useEffect(() => {
        let alive = true;
        (async () => {
            try {
                const fromIdb = await idbLoad();
                if (!alive) return;
                if (fromIdb && (fromIdb.sessions.length || fromIdb.templates.length || fromIdb.cardio.length || fromIdb.body.length || fromIdb.checkins.length || fromIdb.settings.onboarded)) {
                    setBackend('device');
                    hydrated.current = true;
                    setSnap(fromIdb);
                    return;
                }
                const legacy = migrateLegacy();
                if (legacy && (legacy.sessions.length || legacy.settings.onboarded)) {
                    setBackend('device');
                    hydrated.current = true;
                    setSnap(legacy);
                    return;
                }
                setBackend('device');
                hydrated.current = true;
                setSnap(fromIdb || emptySnapshot());
            } catch {
                if (!alive) return;
                setBackend('preview');
            }
        })();
        return () => { alive = false; };
    }, []);

    /* One pass: send what is queued, take what is new, and let the snapshot show it. */
    const syncOnce = useCallback(async (client: SyncClient) => {
        const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
        setSync((cur) => ({ ...cur, state: offline ? 'offline' : 'syncing' }));
        try {
            const out = await client.syncNow();
            if (out.rows.length) {
                setSnap((cur) => {
                    const merged = mergePulled(cur || emptySnapshot(), out.rows);
                    /* Sync delete wiring: a pull that only removes a session (the
                       tombstone for one this device already has) still changes it. */
                    return merged.added || merged.removed ? merged.next : cur;
                });
            }
            setSync({ state: offline ? 'offline' : 'idle', pending: out.pending, error: out.error });
        } catch (err) {
            setSync({ state: offline ? 'offline' : 'error', pending: 0, error: err instanceof Error ? err.message : String(err) });
        }
    }, []);

    const ready = !!snap;

    /* Set up sync once, when the device has been told where its server is. Without
       that setting the app stays exactly what it was: local only. */
    useEffect(() => {
        if (!ready || syncStarted.current) return;
        const cfg = readSyncConfig(typeof window === 'undefined' ? null : window.localStorage);
        if (!cfg) return;
        syncStarted.current = true;
        const client = new SyncClient(cfg, window.indexedDB);
        syncClient.current = client;
        (async () => {
            await client.open();
            await client.bootstrap(snapRef.current || emptySnapshot());
            await syncOnce(client);
        })().catch((err) => {
            setSync({ state: 'error', pending: 0, error: err instanceof Error ? err.message : String(err) });
        });
        const kick = () => { void syncOnce(client); };
        window.addEventListener('online', kick);
        const timer = window.setInterval(() => {
            if (document.visibilityState === 'visible') kick();
        }, SYNC_POLL_MS);
        return () => {
            window.removeEventListener('online', kick);
            window.clearInterval(timer);
        };
    }, [ready, syncOnce]);

    const kitReady = [metaSaved, k0s, k1s, k2s, k3s, k4s, k5s].every((s) => !s || s.ready !== false);

    /* Hosted viewer fallback: hydrate from the viewer store once it is ready. */
    useEffect(() => {
        if (hydrated.current || backend !== 'preview' || !kitReady) return;
        const chunks = [k0, k1, k2, k3, k4, k5].filter(Array.isArray) as Session[][];
        const sessions = chunks.flat();
        const fromKit = normalizeSnapshot({
            settings: meta?.settings, templates: meta?.templates, body: meta?.body,
            checkins: meta?.checkins, cardio: meta?.cardio, active: meta?.active,
            sessions, updatedAt: meta?.updatedAt || 0,
        });
        hydrated.current = true;
        setSnap(fromKit);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [backend, kitReady, meta, k0, k1, k2, k3, k4, k5]);

    /* Persist. Device storage when it exists, and the viewer store when it does not. */
    const persist = useCallback((next: Snapshot) => {
        const stamp = JSON.stringify({ s: next.settings, n: next.sessions.length, t: next.templates.length, u: next.updatedAt });
        if (stamp === lastSaved.current) return;
        lastSaved.current = stamp;
        if (backend === 'device') {
            if (saveTimer.current) window.clearTimeout(saveTimer.current);
            saveTimer.current = window.setTimeout(() => {
                idbSave(next).then(() => setWriteError(null)).catch(() => setWriteError('write'));
            }, 250);
        } else if (backend === 'preview') {
            const list = [...next.sessions].sort((a, b) => b.at - a.at);
            setMeta({
                settings: next.settings, templates: next.templates, body: next.body,
                checkins: next.checkins, cardio: next.cardio, active: next.active, updatedAt: next.updatedAt,
            });
            [setK0, setK1, setK2, setK3, setK4, setK5].forEach((setter, i) => {
                setter(list.slice(i * CHUNK, (i + 1) * CHUNK));
            });
        }
    }, [backend, setMeta, setK0, setK1, setK2, setK3, setK4, setK5]);

    useEffect(() => {
        if (!snap || !hydrated.current) return;
        persist(snap);
    }, [snap, persist]);

    const update = useCallback((fn: (s: Snapshot) => Snapshot) => {
        setSnap((cur) => {
            const base = cur || emptySnapshot();
            const next = fn(base);
            return { ...next, updatedAt: Date.now() };
        });
    }, []);

    const setSettings = useCallback((s: Settings) => update((cur) => ({ ...cur, settings: withDefaults(s) })), [update]);
    const patchSettings = useCallback((p: Partial<Settings>) => update((cur) => ({ ...cur, settings: withDefaults({ ...cur.settings, ...p }) })), [update]);
    /* A finished session is the one thing that goes up (decision 1). It is queued
       in the account's outbox first, so a reload before the upload keeps it. */
    const addSession = useCallback((s: Session) => {
        update((cur) => ({ ...cur, sessions: [s, ...cur.sessions].sort((a, b) => b.at - a.at) }));
        const client = syncClient.current;
        if (!client) return;
        client.enqueueSession(s)
            .then((queued) => { if (queued) return syncOnce(client); })
            .catch((err) => setSync({ state: 'error', pending: 0, error: err instanceof Error ? err.message : String(err) }));
    }, [update, syncOnce]);
    /* Sync delete wiring: the tombstone is queued with the client before the session
       leaves the screen, so the other device learns about it on its next pull. */
    const deleteSession = useCallback((id: string) => {
        const client = syncClient.current;
        if (client) {
            client.deleteSession(id)
                .then(() => syncOnce(client))
                .catch((err) => setSync({ state: 'error', pending: 0, error: err instanceof Error ? err.message : String(err) }));
        }
        update((cur) => ({ ...cur, sessions: cur.sessions.filter((x) => x.id !== id) }));
    }, [update, syncOnce]);
    const setTemplates = useCallback((t: Template[]) => update((cur) => ({ ...cur, templates: t })), [update]);
    const setBody = useCallback((b: BodyEntry[]) => update((cur) => ({ ...cur, body: b })), [update]);
    const setCheckins = useCallback((c: Checkin[]) => update((cur) => ({ ...cur, checkins: c })), [update]);
    const setCardio = useCallback((c: CardioEntry[]) => update((cur) => ({ ...cur, cardio: c })), [update]);
    const setActive = useCallback((a: Active | null) => update((cur) => ({ ...cur, active: a })), [update]);
    const replaceAll = useCallback((data: Partial<Snapshot>) => update((cur) => normalizeSnapshot({ ...cur, ...data, updatedAt: Date.now() })), [update]);
    const clearTraining = useCallback(() => update((cur) => ({
        ...cur, sessions: [], templates: [], body: [], checkins: [], cardio: [], active: null,
        settings: { ...cur.settings, planId: null, planDay: 0, planCycle: 1 },
    })), [update]);
    const exportBackup = useCallback(() => makeBackup(snap || emptySnapshot()), [snap]);

    const importBackup = useCallback((text: string) => {
        const parsed = parseBackup(text);
        if (!parsed.ok) return { ok: false, error: parsed.error };
        let added: MergeSummary = { sessions: 0, templates: 0, body: 0, checkins: 0, cardio: 0 };
        setSnap((cur) => {
            const merged = mergeSnapshot(cur || emptySnapshot(), parsed.snapshot);
            added = merged.added;
            return merged.next;
        });
        return { ok: true, added };
    }, []);

    /* Write the running session immediately and only report success once the bytes are on disk.
       The save confirmation the user sees is a promise, so it waits for the write. */
    const commitActive = useCallback(async (next: Active | null) => {
        const cur = snapRef.current || emptySnapshot();
        const nextSnap: Snapshot = { ...cur, active: next, updatedAt: Date.now() };
        if (backend === 'device') {
            try {
                await idbSave(nextSnap);
            } catch {
                setWriteError('write');
                return false;
            }
        }
        lastSaved.current = JSON.stringify({ s: nextSnap.settings, n: nextSnap.sessions.length, t: nextSnap.templates.length, u: nextSnap.updatedAt });
        setWriteError(null);
        setSnap(nextSnap);
        if (backend === 'preview') {
            const list = [...nextSnap.sessions].sort((a, b) => b.at - a.at);
            setMeta({
                settings: nextSnap.settings, templates: nextSnap.templates, body: nextSnap.body,
                checkins: nextSnap.checkins, cardio: nextSnap.cardio, active: nextSnap.active, updatedAt: nextSnap.updatedAt,
            });
            [setK0, setK1, setK2, setK3, setK4, setK5].forEach((setter, i) => {
                setter(list.slice(i * CHUNK, (i + 1) * CHUNK));
            });
        }
        return true;
    }, [backend, setMeta, setK0, setK1, setK2, setK3, setK4, setK5]);

    const retryWrite = useCallback(() => {
        if (!snap) return;
        lastSaved.current = '';
        setWriteError(null);
        persist({ ...snap, updatedAt: Date.now() });
    }, [snap, persist]);

    const activeSafe = useMemo(() => safeActive(snap?.active || null), [snap?.active]);
    const activeBroken = !!snap?.active && !activeSafe;

    const value: DB = {
        ready: !!snap,
        backend,
        writeError,
        retryWrite,
        settings: snap ? snap.settings : { ...DEFAULT_SETTINGS },
        sessions: snap ? snap.sessions : [],
        templates: snap ? snap.templates : [],
        body: snap ? snap.body : [],
        checkins: snap ? snap.checkins : [],
        cardio: snap ? snap.cardio : [],
        active: activeSafe,
        activeBroken,
        commitActive,
        setSettings, patchSettings, addSession, deleteSession, setTemplates, setBody, setCheckins, setCardio, setActive,
        replaceAll, clearTraining, exportBackup, importBackup,
        sync,
    };
    return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useDB(): DB {
    const v = useContext(Ctx);
    if (!v) throw new Error('store missing');
    return v;
}
