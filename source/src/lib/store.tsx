import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useLocalState } from '@instinct/files';
import { DEFAULT_SETTINGS } from './types';
import type { Active, BodyEntry, CardioEntry, Checkin, Session, Settings, Snapshot, Template } from './types';
import {
    emptySnapshot, idbLoad, idbSave, makeBackup, mergeSnapshot, migrateLegacy, normalizeSnapshot,
    parseBackup, restoreSnapshot, withDefaults,
} from './storage';
import type { ImportMode } from './storage';
import { isFreshDevice } from '../features/nutrition/contracts/backup';
import type { BackupNutritionSlice, MergeSummary } from './storage';
import { BACKUP_VERSION } from './storage';
import { NUTRITION } from './features';
import { nutritionStore } from './nutrition-bridge';

const CHUNK = 20;
const CHUNKS = 6;

type KitMeta = {
    settings: Settings; templates: Template[]; body: BodyEntry[]; checkins: Checkin[];
    cardio: CardioEntry[]; active: Active | null; updatedAt: number;
};

export type Backend = 'device' | 'preview' | 'checking';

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
    exportBackup: () => Promise<string>;
    importBackup: (text: string, mode?: ImportMode) => Promise<{ ok: boolean; error?: string; added?: MergeSummary; restored?: boolean }>;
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
    const addSession = useCallback((s: Session) => update((cur) => ({ ...cur, sessions: [s, ...cur.sessions].sort((a, b) => b.at - a.at) })), [update]);
    const deleteSession = useCallback((id: string) => update((cur) => ({ ...cur, sessions: cur.sessions.filter((x) => x.id !== id) })), [update]);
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
    /* One file, both halves: the shell's snapshot and the nutrition slice, which
       the nutrition store exports itself so its own validator owns the shape. */
    const exportBackup = useCallback(async () => {
        let slice: BackupNutritionSlice = {};
        if (NUTRITION) {
            try {
                const own = await nutritionStore().exportBackup({ version: BACKUP_VERSION });
                /* Prefer the block the store exports; fall back to reading the
                   settings directly, so the calorie target is in the file even if
                   an older exporter left it out. */
                const nested = (own.data?.settings && typeof own.data.settings === 'object')
                    ? (own.data.settings as Record<string, unknown>).nutrition as Record<string, unknown> | undefined
                    : undefined;
                const ownSettings = nested ?? (await nutritionStore().getSettings() as unknown as Record<string, unknown>);
                slice = {
                    foodEntries: own.data?.foodEntries,
                    savedMeals: own.data?.savedMeals,
                    foods: own.data?.foods,
                    /* The nutrition store's own settings block, carried as it
                       exports it so the importer finds the calorie target. */
                    settings: ownSettings,
                };
            } catch {
                /* No nutrition storage on this device: the file still carries the
                   workout half rather than failing the whole export. */
                slice = {};
            }
        }
        return makeBackup(snap || emptySnapshot(), slice);
    }, [snap]);

    const importBackup = useCallback(async (text: string, mode: ImportMode = 'merge') => {
        const parsed = parseBackup(text);
        if (!parsed.ok) return { ok: false, error: parsed.error };
        const cur = snapRef.current || emptySnapshot();
        /* The nutrition half runs first: if it refuses (a restore over a log that
           already holds food), nothing on this device has been replaced yet. */
        /* The real food count, not a stand-in: the fresh-device check has to see
           a device that already holds a log. */
        let foodEntries = 0;
        if (NUTRITION) {
            try { foodEntries = await nutritionStore().countEntries(); } catch { foodEntries = 0; }
        }
        const nutrition = await importNutrition(text, mode, {
            sessions: cur.sessions.length,
            onboarded: cur.settings.onboarded,
        });
        if (nutrition && !nutrition.ok) return { ok: false, error: nutrition.error };

        if (mode === 'restore') {
            /* Replace, and only when the device has nothing worth keeping. */
            const fresh = isFreshDevice({ sessions: cur.sessions.length, foodEntries, onboarded: cur.settings.onboarded });
            if (!fresh) return { ok: false, error: 'restoreOverHistory' };
            setSnap(restoreSnapshot(parsed.snapshot));
            return { ok: true, restored: true };
        }
        let added: MergeSummary = {
            sessions: 0, templates: 0, body: 0, checkins: 0, cardio: 0,
            foodEntries: 0, savedMeals: 0, typedFoods: 0, skippedEntries: 0, skippedMeals: 0, skippedFoods: 0,
        };
        setSnap((c) => {
            const merged = mergeSnapshot(c || emptySnapshot(), parsed.snapshot);
            added = merged.added;
            return merged.next;
        });
        if (nutrition?.counts) added = { ...added, ...nutrition.counts };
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
    };
    return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useDB(): DB {
    const v = useContext(Ctx);
    if (!v) throw new Error('store missing');
    return v;
}

/* The nutrition half of a backup file, run inside the shell's own import so the
   user gets one summary and one failure path. Returns null when nutrition is off
   or there is no nutrition storage on this device. */
async function importNutrition(
    text: string,
    mode: ImportMode,
    device: { sessions: number; onboarded: boolean },
): Promise<{ ok: boolean; error?: string; counts?: Partial<MergeSummary> } | null> {
    if (!NUTRITION) return null;
    try {
        const result = await nutritionStore().importBackup(text, mode, device, { maxVersion: BACKUP_VERSION });
        const c = result.counts;
        return {
            ok: true,
            counts: {
                foodEntries: c.foodEntries, savedMeals: c.savedMeals, typedFoods: c.typedFoods,
                skippedEntries: c.skippedEntries, skippedMeals: c.skippedMeals, skippedFoods: c.skippedFoods,
            },
        };
    } catch (e) {
        const code = (e as { code?: string }).code;
        if (code === 'restore_over_history') return { ok: false, error: 'restoreOverHistory' };
        if (code === 'version_newer' || code === 'nutrition_version_newer') return { ok: false, error: 'newer' };
        if (code) return { ok: false, error: 'importInvalid' };
        /* No nutrition database on this device: the workout half still imports. */
        return null;
    }
}
