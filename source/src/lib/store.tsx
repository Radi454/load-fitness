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
import { PROGRAM_BY_ID } from '../data/programs';
import { createSaveQueue } from './save-queue';
import type { SaveQueue } from './save-queue';

const CHUNK = 20;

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

/** Which save failed: a confirmed set that is not recorded, or a routine save. */
export type WriteError = 'set' | 'save' | 'close';

export type DB = {
    ready: boolean;
    backend: Backend;
    writeError: WriteError | null;
    retryWrite: () => void;
    /** A critical write (a set) is unresolved: the screens must not start another. */
    saving: boolean;
    settings: Settings;
    sessions: Session[];
    templates: Template[];
    body: BodyEntry[];
    checkins: Checkin[];
    cardio: CardioEntry[];
    active: Active | null;
    activeBroken: boolean;
    /* Every mutator below composes on the newest state when its write starts.
       None of them takes a snapshot a screen captured at render time, so a
       control cannot write an older active over a newer one. */
    commitActive: (fn: (cur: Active | null) => Active | null) => Promise<boolean>;
    updateActive: (fn: (cur: Active) => Active) => void;
    patchActive: (p: Partial<Active>) => void;
    setActive: (a: Active | null) => void;
    endActive: (end: number) => Promise<boolean>;
    patchSettings: (p: Partial<Settings>) => void;
    deleteSession: (id: string) => void;
    addTemplate: (t: Template) => void;
    deleteTemplate: (id: string) => void;
    addBody: (b: BodyEntry) => void;
    addCheckin: (c: Checkin) => void;
    addCardio: (c: CardioEntry) => void;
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
    /* The newest snapshot, for the sync client, which runs outside React. */
    const snapRef = useRef<Snapshot | null>(null);
    snapRef.current = snap;
    const [backend, setBackend] = useState<Backend>('checking');
    const backendRef = useRef<Backend>('checking');
    backendRef.current = backend;
    const [writeError, setWriteError] = useState<WriteError | null>(null);
    const [saving, setSaving] = useState(0);
    const savingRef = useRef(0);
    const hydrated = useRef(false);
    /* The hosted viewer's change stamp. The device never uses it. */
    const lastSaved = useRef<string>('');
    const [sync, setSync] = useState<SyncStatus>({ state: 'off', pending: 0, error: null });
    const syncClient = useRef<SyncClient | null>(null);
    const syncStarted = useRef(false);

    /* Every device write goes through this one queue (see save-queue.ts): the
       newest state lives in it, writes run one at a time, and a write always
       carries the newest state when it starts. */
    const queueRef = useRef<SaveQueue<Snapshot> | null>(null);
    if (!queueRef.current) {
        queueRef.current = createSaveQueue<Snapshot>({
            initial: null,
            write: (state) => (backendRef.current === 'device' ? idbSave(state) : Promise.resolve()),
            /* A routine write's outcome clears only a routine failure: a set that
               was refused stays "not recorded" until a set is actually written. */
            onSettled: (ok) => setWriteError((cur) => (
                /* A refused set and a refused close stay until they are settled by
                   their own action, whatever a later routine write does. */
                cur === 'set' || cur === 'close' ? cur : ok ? null : 'save')),
        });
    }
    const queue = queueRef.current;

    /* A refused close says the workout is still open. It must not outlive the
       session it describes: discarding, clearing or erasing leaves nothing open,
       and a notice that still says otherwise is false on every screen. */
    const activeOpen = !!snap?.active;
    useEffect(() => {
        if (!activeOpen) setWriteError((cur) => (cur === 'close' ? null : cur));
    }, [activeOpen]);

    /* Hydrate: device storage first, then the hosted viewer's store. */
    useEffect(() => {
        let alive = true;
        (async () => {
            try {
                const fromIdb = await idbLoad();
                if (!alive) return;
                if (fromIdb && (fromIdb.sessions.length || fromIdb.templates.length || fromIdb.cardio.length || fromIdb.body.length || fromIdb.checkins.length || fromIdb.settings.onboarded)) {
                    setBackend('device');
                    backendRef.current = 'device';
                    hydrated.current = true;
                    setSnap(queue.replace(fromIdb));
                    return;
                }
                const legacy = migrateLegacy();
                if (legacy && (legacy.sessions.length || legacy.settings.onboarded)) {
                    setBackend('device');
                    backendRef.current = 'device';
                    hydrated.current = true;
                    setSnap(queue.replace(legacy));
                    return;
                }
                setBackend('device');
                backendRef.current = 'device';
                hydrated.current = true;
                setSnap(queue.replace(fromIdb || emptySnapshot()));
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
                /* A pulled row is a change to the device like any other, so it is
                   applied through the queue: the next write composes on it, and it
                   cannot be lost to a write that was already in flight. Applying it
                   to React state alone left the queue holding the pre-pull snapshot,
                   which the next save then wrote back over the pulled rows. */
                setSnap(queue.change((cur) => {
                    const merged = mergePulled(cur || emptySnapshot(), out.rows);
                    /* Sync delete wiring: a pull that only removes a session (the
                       tombstone for one this device already has) still changes it. */
                    /* Sync delete wiring: a pull that only removes a session (the
                       tombstone for one this device already has) still changes it.
                       A rename is the same story: neither added nor removed, and the
                       rows carry the new name while the screen keeps the old one
                       unless the merge is applied. */
                    return merged.added || merged.removed || merged.changed ? merged.next : (cur || emptySnapshot());
                }));
            }
            setSync({ state: offline ? 'offline' : 'idle', pending: out.pending, error: out.error });
        } catch (err) {
            setSync({ state: offline ? 'offline' : 'error', pending: 0, error: err instanceof Error ? err.message : String(err) });
        }
    }, [queue]);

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
        setSnap(queue.replace(fromKit));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [backend, kitReady, meta, k0, k1, k2, k3, k4, k5]);

    /* The hosted viewer's store. Device storage is written by the queue above. */
    const persist = useCallback((next: Snapshot) => {
        if (backend !== 'preview') return;
        const stamp = JSON.stringify({ s: next.settings, n: next.sessions.length, t: next.templates.length, u: next.updatedAt });
        if (stamp === lastSaved.current) return;
        lastSaved.current = stamp;
        const list = [...next.sessions].sort((a, b) => b.at - a.at);
        setMeta({
            settings: next.settings, templates: next.templates, body: next.body,
            checkins: next.checkins, cardio: next.cardio, active: next.active, updatedAt: next.updatedAt,
        });
        [setK0, setK1, setK2, setK3, setK4, setK5].forEach((setter, i) => {
            setter(list.slice(i * CHUNK, (i + 1) * CHUNK));
        });
    }, [backend, setMeta, setK0, setK1, setK2, setK3, setK4, setK5]);

    useEffect(() => {
        if (!snap || !hydrated.current) return;
        persist(snap);
    }, [snap, persist]);

    /* While a critical write is unresolved, the screens see the state without it,
       so nothing can be built on top of an edit that may still be refused. */
    const publish = useCallback(() => {
        setSnap(queue.busy() > 0 ? queue.settled() : queue.current());
    }, [queue]);

    const update = useCallback((fn: (s: Snapshot) => Snapshot) => {
        queue.change((cur) => ({ ...fn(cur || emptySnapshot()), updatedAt: Date.now() }));
        publish();
    }, [queue, publish]);

    const patchSettings = useCallback((p: Partial<Settings>) => update((cur) => ({ ...cur, settings: withDefaults({ ...cur.settings, ...p }) })), [update]);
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
    const addTemplate = useCallback((t: Template) => update((cur) => ({ ...cur, templates: [t, ...cur.templates] })), [update]);
    const deleteTemplate = useCallback((id: string) => update((cur) => ({ ...cur, templates: cur.templates.filter((x) => x.id !== id) })), [update]);
    const addBody = useCallback((b: BodyEntry) => update((cur) => ({ ...cur, body: [...cur.body.filter((x) => x.d !== b.d), b] })), [update]);
    const addCheckin = useCallback((c: Checkin) => update((cur) => ({ ...cur, checkins: [...cur.checkins.filter((x) => x.d !== c.d), c] })), [update]);
    const addCardio = useCallback((c: CardioEntry) => update((cur) => ({ ...cur, cardio: [c, ...cur.cardio] })), [update]);
    const setActive = useCallback((a: Active | null) => update((cur) => ({ ...cur, active: a })), [update]);

    /** Compose the running session on the newest state, never on a render copy. */
    const updateActive = useCallback((fn: (cur: Active) => Active) => {
        update((cur) => {
            const a = safeActive(cur.active);
            return a ? { ...cur, active: fn(a) } : cur;
        });
    }, [update]);
    const patchActive = useCallback((p: Partial<Active>) => updateActive((cur) => ({ ...cur, ...p })), [updateActive]);

    /** End the running session: its log entry, the plan's next day and the cleared
        session all come from the newest state, in one write. */
    const endActive = useCallback(async (end: number) => {
        /* Closing the session is critical too. It waits for the set whose write is
           still unresolved, then writes the close itself and resolves true only
           once that write is on disk: the caller navigates on the result, never
           before it. A set whose write was refused is not in the newest state, so
           it is not in the closed session. */
        await queue.idle();
        if (savingRef.current > 0) await queue.idle();
        savingRef.current += 1;
        setSaving(savingRef.current);
        try {
            const res = await queue.commit((cur) => {
                const base = cur || emptySnapshot();
                const a = safeActive(base.active);
                if (!a) return base;
                const s: Session = { ...a.session, end };
                const hasDone = s.entries.some((e) => e.sets.some((x) => x.done));
                let settings = base.settings;
                let sessions = base.sessions;
                if (hasDone) {
                    sessions = [s, ...base.sessions].sort((x, y) => y.at - x.at);
                    if (s.planId && s.planDay !== undefined && base.settings.planId === s.planId) {
                        const program = PROGRAM_BY_ID[s.planId];
                        if (program) {
                            const days = program.days.length;
                            const nextDay = (s.planDay + 1) % days;
                            settings = { ...base.settings, planDay: nextDay, planCycle: nextDay === 0 ? base.settings.planCycle + 1 : base.settings.planCycle };
                        }
                    }
                }
                return { ...base, sessions, settings, active: null };
            });
            setSnap(queue.current() || res.state);
            if (!res.ok) {
                /* The session is still open: say so, and keep a refused set's own
                   notice, which is about the set and not about this write. */
                setWriteError((cur) => (cur === 'set' ? 'set' : 'close'));
                return false;
            }
            setWriteError((cur) => (cur === 'set' ? 'set' : null));
            /* The closed session is what the account gets: it is queued in the
               outbox only now, after its write is on the device, so the op the
               server receives is a session that really exists here. This is the
               call the sync branch had on the finish path; the save fix moved the
               close onto the queue and it went with the old path. */
            const closed = queue.current()?.sessions.find((x) => x.end === end);
            const client = syncClient.current;
            if (closed && client) {
                client.enqueueSession(closed)
                    .then((queued) => { if (queued) return syncOnce(client); })
                    .catch((err) => setSync({ state: 'error', pending: 0, error: err instanceof Error ? err.message : String(err) }));
            }
            return true;
        } finally {
            savingRef.current -= 1;
            setSaving(savingRef.current);
            if (savingRef.current === 0) setSnap(queue.current());
        }
    }, [queue, update, syncOnce]);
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
        setSnap(queue.change((cur) => {
            const merged = mergeSnapshot(cur || emptySnapshot(), parsed.snapshot);
            added = merged.added;
            return merged.next;
        }));
        return { ok: true, added };
    }, [queue]);

    /* Write the running session immediately and only report success once the bytes are on disk.
       The save confirmation the user sees is a promise, so it waits for the write. */
    const commitActive = useCallback(async (fn: (cur: Active | null) => Active | null) => {
        /* One critical write at a time: a second set cannot be built on top of a
           set whose write is still unresolved. */
        if (savingRef.current > 0) return false;
        savingRef.current += 1;
        setSaving(savingRef.current);
        try {
            const res = await queue.commit((cur) => {
                const base = cur || emptySnapshot();
                return { ...base, active: fn(safeActive(base.active)), updatedAt: Date.now() };
            });
            /* A refused set never happened, so this shows the state the queue kept. */
            const nextSnap = queue.current() || res.state;
            setSnap(nextSnap);
            if (!res.ok) {
                /* The set is not recorded, and it stays that way until a set is. */
                setWriteError('set');
                return false;
            }
            setWriteError(null);
            if (backend === 'preview') {
                lastSaved.current = JSON.stringify({ s: nextSnap.settings, n: nextSnap.sessions.length, t: nextSnap.templates.length, u: nextSnap.updatedAt });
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
        } finally {
            savingRef.current -= 1;
            setSaving(savingRef.current);
            if (savingRef.current === 0) setSnap(queue.current());
        }
    }, [backend, queue, setMeta, setK0, setK1, setK2, setK3, setK4, setK5]);

    /* Retry a routine save. It never clears the notice: only a write that lands does. */
    const retryWrite = useCallback(() => {
        lastSaved.current = '';
        queue.change((cur) => ({ ...(cur || emptySnapshot()), updatedAt: Date.now() }));
        publish();
    }, [queue, publish]);

    const activeSafe = useMemo(() => safeActive(snap?.active || null), [snap?.active]);
    const activeBroken = !!snap?.active && !activeSafe;

    const value: DB = {
        ready: !!snap,
        backend,
        writeError,
        retryWrite,
        saving: saving > 0,
        settings: snap ? snap.settings : { ...DEFAULT_SETTINGS },
        sessions: snap ? snap.sessions : [],
        templates: snap ? snap.templates : [],
        body: snap ? snap.body : [],
        checkins: snap ? snap.checkins : [],
        cardio: snap ? snap.cardio : [],
        active: activeSafe,
        activeBroken,
        commitActive, updateActive, patchActive, setActive, endActive,
        patchSettings, deleteSession, addTemplate, deleteTemplate, addBody, addCheckin, addCardio,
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
