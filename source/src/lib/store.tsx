import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useLocalState } from '@instinct/files';
import { DEFAULT_SETTINGS } from './types';
import type { Active, BodyEntry, CardioEntry, Checkin, Session, Settings, Snapshot, Template } from './types';
import {
    commitRestore, emptySnapshot, finishRestore, idbJournalClear, idbJournalRead, idbJournalWrite,
    idbLoad, idbSave, isNutritionOnlyFile, makeBackup, mergeSnapshot, migrateLegacy, normalizeSnapshot,
    parseBackup, restoreSnapshot, withDefaults, RestoreError,
} from './storage';
import type { ImportMode, RestoreIo, RestoreJournal } from './storage';
import { isFreshDevice } from '../features/nutrition/contracts/backup';
import type { BackupNutritionSlice, MergeSummary } from './storage';
import { BACKUP_VERSION } from './storage';
import { DB_SUFFIX, NUTRITION } from './features';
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
    importBackup: (text: string, mode?: ImportMode) => Promise<{ ok: boolean; error?: string; detail?: string; added?: MergeSummary; restored?: boolean }>;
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
    /* A restore writes the whole snapshot itself. The debounced save from an
       earlier edit must not land on top of it, so it is held off until the
       restore is done. */
    const restoring = useRef(false);

    /* Hydrate: device storage first, then the hosted viewer's store. */
    useEffect(() => {
        let alive = true;
        (async () => {
            try {
                const fromIdb = await idbLoad();
                if (!alive) return;
                /* An interrupted restore leaves a journal naming the end state.
                   Finishing it here is what makes a reload mid-restore land on
                   the complete new state instead of half of it. */
                const journal = await idbJournalRead().catch(() => null);
                if (journal) {
                    try {
                        /* The guard judges the DEVICE, not the file: the counts
                           come from what this device holds now (idbLoad), never
                           from the journal's target snapshot. */
                        await finishRestore(journal, restoreIo(await deviceCounts(fromIdb || emptySnapshot()), journal.opId, {
                            nutritionOnly: journal.nutritionOnly === true,
                        }));
                        setWriteError(null);
                    } catch {
                        setWriteError('write');
                    }
                    if (!alive) return;
                    setBackend('device');
                    hydrated.current = true;
                    setSnap(journal.snapshot);
                    return;
                }
                if (fromIdb && (fromIdb.sessions.length || fromIdb.templates.length || fromIdb.cardio.length || fromIdb.body.length || fromIdb.checkins.length || fromIdb.settings.onboarded)) {
                    setBackend('device');
                    hydrated.current = true;
                    setSnap(fromIdb);
                    return;
                }
                /* The legacy keys are production's, on the same origin: a
                   preview build must not read them into its own database. */
                const legacy = DB_SUFFIX ? null : migrateLegacy();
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
        if (restoring.current) return;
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
                /* The store exports its own slice: the three lists and its
                   settings block, which rides inside `settings` where the
                   importer reads it back. */
                slice = await nutritionStore().exportBackupSlice({ version: BACKUP_VERSION });
            } catch {
                /* No nutrition storage on this device: the file still carries the
                   workout half rather than failing the whole export. */
                slice = {};
            }
        }
        return makeBackup(snap || emptySnapshot(), slice);
    }, [snap]);

    type ImportOutcome = { ok: boolean; error?: string; detail?: string; added?: MergeSummary; restored?: boolean };
    const importBackup = useCallback(async (text: string, mode: ImportMode = 'merge'): Promise<ImportOutcome> => {
        const parsed = parseBackup(text);
        /* The nutrition screen exports the nutrition half on its own. That file
           has no workout keys, so it is imported as the nutrition half only and
           the workout on this device is left exactly as it is. */
        const nutritionOnly = NUTRITION && isNutritionOnlyFile(text);
        if (!parsed.ok && !nutritionOnly) return { ok: false, error: parsed.error, detail: parsed.detail };
        const cur = snapRef.current || emptySnapshot();

        /* The device's real contents first: a restore is only allowed onto a
           device with nothing to lose, in any of the places listed above. A
           nutrition-only file can only put the food log at risk, so that is the
           part it has to find empty. */
        const counts = await deviceCounts(cur);
        if (mode === 'restore') {
            const blocked = nutritionOnly
                ? (counts.foodEntries > 0 || counts.savedMeals > 0 || counts.typedFoods > 0)
                : !isFreshDevice(counts);
            if (blocked) return { ok: false, error: 'restoreOverHistory' };
        }

        let next: Snapshot = cur;
        let added: MergeSummary | undefined;
        if (!nutritionOnly && parsed.ok) {
            if (mode === 'restore') {
                next = restoreSnapshot(parsed.snapshot);
            } else {
                const merged = mergeSnapshot(cur, parsed.snapshot);
                next = merged.next;
                added = merged.added;
            }
        }

        const opId = `restore-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
        const journal: RestoreJournal = {
            opId,
            id: opId,
            mode,
            startedAt: Date.now(),
            snapshot: next,
            nutritionText: NUTRITION ? text : null,
            nutritionOnly,
        };

        let nutritionCounts: Partial<MergeSummary> | null = null;
        const onNutritionCounts = (c: Partial<MergeSummary>) => { nutritionCounts = c; };

        restoring.current = true;
        if (backend === 'device') {
            try {
                await commitRestore(journal, restoreIo(counts, opId, { nutritionOnly, onNutritionCounts }));
            } catch (e) {
                restoring.current = false;
                if (e instanceof RestoreError && e.half === 'workout') {
                    /* The journal stays: the next open finishes the workout half,
                       so the device ends on the file's state, not a mix. */
                    setWriteError('write');
                    return { ok: false, error: 'write' };
                }
                const cause = (e as { cause?: { errorCode?: string; detail?: string } }).cause;
                return { ok: false, error: cause?.errorCode || 'importInvalid', detail: cause?.detail };
            }
        } else {
            /* No device storage: the hosted viewer's store has no journal to
               keep, so the halves run in order and the second cannot fail. */
            try {
                if (journal.nutritionText !== null) {
                    await restoreIo(counts, opId, { nutritionOnly, onNutritionCounts }).writeNutrition(journal.nutritionText, mode);
                }
            } catch (e) {
                restoring.current = false;
                const cause = (e as { errorCode?: string; detail?: string });
                return { ok: false, error: cause?.errorCode || 'importInvalid', detail: cause?.detail };
            }
        }

        restoring.current = false;
        lastSaved.current = JSON.stringify({ s: next.settings, n: next.sessions.length, t: next.templates.length, u: next.updatedAt });
        setSnap(next);
        if (mode === 'restore') return { ok: true, restored: true };
        /* One summary for one operation: the nutrition half's own counts ride in
           it, so the message can never say nothing was added while the log grew. */
        const zero: MergeSummary = {
            sessions: 0, templates: 0, body: 0, checkins: 0, cardio: 0,
            foodEntries: 0, savedMeals: 0, typedFoods: 0,
            skippedEntries: 0, skippedMeals: 0, skippedFoods: 0,
        };
        added = { ...zero, ...(added || {}), ...(nutritionCounts || {}) };
        return { ok: true, added };
    }, [backend]);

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

/* Everything a person can have put on this device, for the fresh-device check:
   finished sessions and an open one, templates, cardio, body, check-ins, food
   entries, saved meals and typed foods. */
type DeviceCounts = {
    sessions: number; templates: number; cardio: number; body: number; checkins: number;
    active: number; foodEntries: number; savedMeals: number; typedFoods: number; onboarded: boolean;
};

async function deviceCounts(cur: Snapshot): Promise<DeviceCounts> {
    let foodEntries = 0;
    let savedMeals = 0;
    let typedFoods = 0;
    if (NUTRITION) {
        try { foodEntries = await nutritionStore().countEntries(); } catch { foodEntries = 0; }
        try { savedMeals = (await nutritionStore().listSavedMeals()).length; } catch { savedMeals = 0; }
        try { typedFoods = (await nutritionStore().listManualFoods()).length; } catch { typedFoods = 0; }
    }
    return {
        sessions: cur.sessions.length,
        templates: cur.templates.length,
        cardio: cur.cardio.length,
        body: cur.body.length,
        checkins: cur.checkins.length,
        active: cur.active ? 1 : 0,
        foodEntries, savedMeals, typedFoods,
        onboarded: cur.settings.onboarded,
    };
}

/* The pair as one journaled write, so a reload or a crash between the halves
   cannot leave the device with half a restore. */
function restoreIo(
    counts: DeviceCounts,
    opId: string,
    options: { nutritionOnly?: boolean; onNutritionCounts?: (counts: Partial<MergeSummary>) => void } = {},
): RestoreIo {
    return {
        writeJournal: idbJournalWrite,
        clearJournal: idbJournalClear,
        writeWorkout: idbSave,
        writeNutrition: async (file, mode) => {
            /* A nutrition-only file is judged by its own scope: it cannot put the
               workout half at risk, so the device's training data is not the
               thing the guard looks at. */
            const res = await importNutrition(file, mode, {
                sessions: options.nutritionOnly ? 0 : counts.sessions,
                onboarded: options.nutritionOnly ? false : counts.onboarded,
            }, opId);
            if (res && res.ok && res.counts) options.onNutritionCounts?.(res.counts);
            if (res && !res.ok) {
                const failure = new Error(res.detail || res.error || 'import failed') as Error & { errorCode?: string; detail?: string };
                failure.errorCode = res.error;
                failure.detail = res.detail;
                throw failure;
            }
        },
    };
}

/* The nutrition half of a backup file, run inside the shell's own import so the
   user gets one summary and one failure path. Returns null when nutrition is off
   or there is no nutrition storage on this device. */
async function importNutrition(
    text: string,
    mode: ImportMode,
    device: { sessions: number; onboarded: boolean },
    opId?: string,
): Promise<{ ok: boolean; error?: string; detail?: string; counts?: Partial<MergeSummary> } | null> {
    if (!NUTRITION) return null;
    try {
        const result = await nutritionStore().importBackup(text, mode, device, { maxVersion: BACKUP_VERSION, opId });
        const c = result.counts;
        return {
            ok: true,
            counts: {
                foodEntries: c.foodEntries, savedMeals: c.savedMeals, typedFoods: c.typedFoods,
                skippedEntries: c.skippedEntries, skippedMeals: c.skippedMeals, skippedFoods: c.skippedFoods,
            },
        };
    } catch (e) {
        const err = e as { code?: string; message?: string; refusals?: { path: string; reason: string }[] };
        const code = err.code;
        if (code === 'restore_over_history') return { ok: false, error: 'restoreOverHistory' };
        if (code === 'version_newer' || code === 'nutrition_version_newer') return { ok: false, error: 'newer' };
        /* Every failure is a failure: a read or storage error must not come back
           looking like nothing happened while the caller reports success. */
        const refused = err.refusals && err.refusals.length ? err.refusals[0] : null;
        const detail = refused ? `${refused.path}: ${refused.reason}` : err.message;
        return { ok: false, error: code ? 'importInvalid' : 'importFailed', detail };
    }
}
