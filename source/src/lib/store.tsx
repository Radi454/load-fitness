import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useLocalState } from '@instinct/files';
import { DEFAULT_SETTINGS } from './types';
import type { Active, BodyEntry, CardioEntry, Checkin, GroupId, PlanDraft, Session, SetDraft, SetLog, Settings, Snapshot, Template, TemplateEntry } from './types';
import {
    commitRestore, emptySnapshot, finishRestore, idbJournalClear, idbJournalRead, idbJournalWrite,
    idbLoad, idbLoadFor, idbSave, isNutritionOnlyFile, makeBackup, mergeSnapshot, migrateLegacy, normalizeSnapshot, setDeviceScope,
    parseBackup, restoreSnapshot, withDefaults, RestoreError,
} from './storage';
import type { ImportMode, RestoreIo, RestoreJournal } from './storage';
import { isFreshDevice } from '../features/nutrition/contracts/backup';
import type { BackupNutritionSlice, MergeSummary } from './storage';
import { BACKUP_VERSION } from './storage';
import { DB_SUFFIX, NUTRITION } from './features';
import { nutritionStore, setNutritionScope } from './nutrition-bridge';
import { mergePulled, SyncClient, syncConfigFromSession } from './sync/app';
import { closeSessionStep } from './sync/close';
import { setSyncConfig } from './sync/config';
import type { SyncAuth, SyncErrorKind } from './sync/app';
import {
    AuthError, clearSession, createTokenSource, readEndpoint, readSession, SESSION_KEY,
    signIn as authSignIn, signOut as authSignOut, writeEndpoint, writeSession,
} from './sync/auth';
import type { AuthEndpoint, SyncSession, TokenSource } from './sync/auth';
import { completeSignIn, startSignIn, withoutCallback } from './sync/oauth';
import { PROGRAM_BY_ID } from '../data/programs';
import { buildDraft, estimateMinutes, fitToMinutes, nextDraft } from './plan';
import type { DraftInputs } from './plan';
import {
    confirmSet as confirmSetState, extendRest as extendRestState, finishSet as finishSetState,
    logSetFast as logSetFastState, pauseSetClock as pauseSetClockState,
    resumeSetClock as resumeSetClockState, shiftSetStart as shiftSetStartState,
    settleExpiredRest, skipRest as skipRestState, startSet as startSetState,
    setRestNow, undoLastSet as undoLastSetState, openSummary as openSummaryState,
    closeSummary as closeSummaryState,
} from './session-state';
import { applyShorten, moveUp as moveUpOp, proposeShorten, skip as skipOp, swap as swapOp } from '../features/workout/state/plan-ops';
import {
    editIntervalPlan, finishInterval, newIntervalSession, pauseInterval as pauseIntervalState,
    resumeInterval as resumeIntervalState, settleInterval, skipInterval, startInterval as startIntervalState,
} from '../features/workout/state/interval';
import type { IntervalStamp } from '../features/workout/state/interval';
import type { IntervalRounds } from './types';
import type { ShortenProposal } from '../features/workout/state/plan-ops';
import type { SetPatch, SetRefusal, SetWrite } from './session-state';
import { createSaveQueue } from './save-queue';
import type { SaveQueue } from './save-queue';
import { tr } from '../i18n';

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
    /**
     * Operations the server refused and that no pass will send again. A person has
     * to change something and ask for them back, so the card says how many are
     * waiting on them instead of showing a queue that looks finished.
     */
    failed: number;
    /**
     * Which kind of refusal the server gave, when it refused. The card turns this
     * into a sentence; the response body itself is only in the console.
     */
    errorKind: SyncErrorKind | null;
    error: string | null;
    /** Whether this device has a session to sync under. */
    auth: SyncAuth;
    /** The account the session belongs to, when there is one. */
    email: string | null;
};

/** What a sign-in attempt is doing, for the screen that asks for the password. */
export type SignInState = { busy: boolean; error: string | null };

/** Which save failed: a confirmed set that is not recorded, a routine save, a close
 *  that left the workout open, or a session whose start was refused. */
export type WriteError = 'set' | 'save' | 'close' | 'start';

/** What erasing the training log did: how many sessions left the device, how many
 *  tombstones went into the account's queue, and the reason the account's own rows
 *  could not be reached when they could not. */
export type ClearOutcome = { sessions: number; queued: number; accountError: string | null };

/** What a set write resolved to. `duplicate` means the newest state already
 *  held this set with these numbers: a retry that changed nothing. */
export type SetWriteResult = {
    ok: boolean;
    set: SetLog | null;
    duplicate: boolean;
    /** The numbers were refused (a fractional rep count), so nothing was written. */
    refused: SetRefusal | null;
};

export type DB = {
    ready: boolean;
    backend: Backend;
    writeError: WriteError | null;
    retryWrite: () => void;
    /** The last sign-out was refused because a pending change did not reach the
     *  disk. The person is still signed in, and leaving anyway is their choice. */
    signOutBlocked: boolean;
    /** A sign-out is in progress: the button is disabled and the queue takes no edits. */
    signingOut: boolean;
    /** Leave the account without writing what is pending. Only ever reached by an
     *  explicit choice on screen. */
    signOutAnyway: () => Promise<void>;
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
    /* Resolves once the snapshot carrying `active` is on disk, so a screen that
       navigates on the strength of a started session cannot arrive before it. */
    setActive: (a: Active | null) => Promise<boolean>;
    endActive: (end: number) => Promise<boolean>;
    /* Gym mode. Each transition is applied to the newest state inside
       commitActive, and the set calls resolve only once the bytes are on disk:
       «تم حفظ المجموعة» is a promise that was kept, and a refused write leaves
       the set out of the state so the same button can retry it. */
    startSet: (targetSec?: number) => Promise<boolean>;
    finishSet: () => Promise<boolean>;
    confirmSet: (patch?: SetPatch) => Promise<SetWriteResult>;
    saveSetFast: (patch?: SetPatch) => Promise<SetWriteResult>;
    /** A pause moves a measured set's start forward; it is not a set write. */
    shiftSetStart: (deltaMs: number) => void;
    /** Stop the set's clock, and keep the fact that it stopped in the state. */
    pauseSetClock: () => void;
    /** Start it again, taking the paused time out of the set's duration. */
    resumeSetClock: () => void;
    skipRest: () => Promise<boolean>;
    extendRest: (ms?: number) => void;
    /** «عدّل الراحة»: the rest that is running gets a new length, from when it began. */
    setRest: (seconds: number) => void;
    settleRest: () => void;
    /* The session's plan. Each one is applied to the newest state and remaps the
       positions the session holds (which exercise is current, which entry a
       running rest belongs to), so a moved or swapped exercise never leaves the
       rest or the undo pointing at another exercise's set. */
    moveExerciseUp: (index: number) => void;
    swapExercise: (index: number, exId: string) => void;
    skipExercise: (index: number) => void;
    /** «اختصر الحصة»: fit what has not started into the time that is left. */
    shortenSession: (budgetMs: number) => void;
    /** The same, with a proposal the person already saw and agreed to. */
    applyShortening: (proposal: ShortenProposal) => void;
    /** The fourth stage: the summary is open, and a reload lands back on it. */
    openSummary: () => void;
    closeSummary: () => void;
    /* The interval session (work, rest, rounds). Each command is applied to the
       newest state, and every phase's end is a stamp: a round is never counted by a
       timer in a component. `startInterval` resolves once the session is on disk. */
    startInterval: (input: { plan: IntervalRounds; name: string; exId: string }) => Promise<boolean>;
    intervalStart: () => void;
    intervalPause: () => void;
    intervalResume: () => void;
    /** `drawn` is the phase the press was drawn against (see `IntervalStamp`). */
    intervalSkip: (drawn?: IntervalStamp) => void;
    intervalFinish: (drawn?: IntervalStamp) => void;
    /** «تعديل الخطة»: only before the first round. */
    intervalEditPlan: (plan: Partial<IntervalRounds>) => void;
    /** Walks the phases whose deadlines passed while the app was not looking. */
    settleIntervalNow: () => void;
    setDraft: (draft: SetDraft | null) => void;
    /** Takes the last recorded set back out. False when there was nothing to undo,
     *  so the screen does not announce a write that never happened. */
    undoLastSet: (restore?: SetDraft | null) => Promise<boolean>;
    patchSettings: (p: Partial<Settings>) => void;
    /** The session this device is about to run: اليوم, خططي and «بداية سريعة» all read
     *  this one, and every one of them starts these entries. Built from the settings
     *  and the plan day by lib/plan.ts `nextDraft`, and never by a screen. */
    planDraft: PlanDraft;
    /** Composes a draft from the muscle picker: the person chose what to train, so
     *  the plan day is no longer what this draft is. Persisted in the snapshot. */
    composeDraft: (focus: GroupId[]) => void;
    /** The list after the edit sheet. Persisted, so a reload comes back to it. */
    editDraft: (entries: TemplateEntry[]) => void;
    /** «قصّرها»: the same fit rule the builder used, applied to a draft a person
     *  made longer than their time. */
    fitDraft: () => void;
    deleteSession: (id: string) => void;
    addTemplate: (t: Template) => void;
    deleteTemplate: (id: string) => void;
    addBody: (b: BodyEntry) => void;
    addCheckin: (c: Checkin) => void;
    addCardio: (c: CardioEntry) => void;
    replaceAll: (data: Partial<Snapshot>) => void;
    /** Erase the training log here and, when signed in, from the account. Resolves
     *  with what happened, so the screen can say it rather than assume it. */
    clearTraining: () => Promise<ClearOutcome>;
    exportBackup: () => Promise<string>;
    importBackup: (text: string, mode?: ImportMode) => Promise<{ ok: boolean; error?: string; detail?: string; added?: MergeSummary; restored?: boolean }>;
    sync: SyncStatus;
    /** Where this device syncs, when it has been set up. Null means local only. */
    syncEndpoint: AuthEndpoint | null;
    /** The account this device is signed in as, or null. */
    session: SyncSession | null;
    signInState: SignInState;
    /** Sets the project this device syncs with. Not a secret: url and publishable key. */
    configureSync: (endpoint: { url: string; anonKey: string; env?: string; provider?: string }) => boolean;
    signIn: (email: string, password: string) => Promise<boolean>;
    /** Leaves this page for Google. The way back is handled at boot, by the same
     *  adoption path a password sign-in uses. */
    signInWithGoogle: () => void;
    signOut: () => Promise<void>;
    /**
     * Puts the operations the server refused back in the queue and runs a pass.
     * The answer to a wrong project URL or a key that does not belong to it is a
     * person fixing the setting and asking again; this is the asking again.
     */
    retryFailed: () => Promise<void>;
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
    const [signOutBlocked, setSignOutBlocked] = useState(false);
    const [signingOut, setSigningOut] = useState(false);
    const [saving, setSaving] = useState(0);
    const savingRef = useRef(0);
    const hydrated = useRef(false);
    const [accountLock, setAccountLock] = useState<{ expected: string; found: string | null } | null>(null);
    /* The lock is a one-way door until the page reloads, so it is also a ref: the
       storage listener and the visible-tab tick both need to know it is set without
       waiting for a render, and a tick that kept asking would set a fresh object
       every SYNC_POLL_MS and re-render a screen that cannot change. */
    const lockedRef = useRef(false);
    /* The account the device database was opened for, and whether the first load has
       finished reading it. Both are read by a listener that exists before hydration
       completes, because the sync effect cannot run until it does. */
    const scopeRef = useRef<string | null>(null);
    const lockAccount = useCallback((next: { expected: string; found: string | null }) => {
        if (lockedRef.current) return;
        lockedRef.current = true;
        setAccountLock(next);
    }, []);
    /* The hosted viewer's change stamp. The device never uses it. */
    const lastSaved = useRef<string>('');
    const [sync, setSync] = useState<SyncStatus>({ state: 'off', pending: 0, failed: 0, errorKind: null, error: null, auth: 'ok', email: null });
    const syncClient = useRef<SyncClient | null>(null);
    const syncStarted = useRef(false);
    /* Where this device syncs and who it is signed in as. Read once at boot, then
       kept in step by sign-in and sign-out. */
    const [endpoint, setEndpoint] = useState<AuthEndpoint | null>(() =>
        readEndpoint(typeof window === 'undefined' ? null : window.localStorage));
    const [session, setSession] = useState<SyncSession | null>(() =>
        readSession(typeof window === 'undefined' ? null : window.localStorage));
    const [signInState, setSignInState] = useState<SignInState>({ busy: false, error: null });
    const tokensRef = useRef<TokenSource | null>(null);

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
                /* A refused set, a refused close and a refused start stay until they
                   are settled by their own action, whatever a later routine write
                   does: a start that did not happen is not repaired by the next
                   debounced save. */
                cur === 'set' || cur === 'close' || cur === 'start' ? cur : ok ? null : 'save')),
        });
    }
    const queue = queueRef.current;

    /* A restore's workout half is a write of the whole snapshot, and it goes
       through the same queue as every other write: the queue is told the new
       state before the journal is cleared, so nothing that runs afterwards can
       compose an edit from the state the device had before the restore. A refused
       write throws, so the journal stays and the next open finishes the restore
       rather than leaving half of it behind. */
    const writeRestoreSnapshot = useCallback(async (snapshot: Snapshot) => {
        const res = await queue.commit(() => snapshot);
        if (!res.ok) throw new Error('restore-write-refused');
    }, [queue]);

    /* A refused close says the workout is still open. It must not outlive the
       session it describes: discarding, clearing or erasing leaves nothing open,
       and a notice that still says otherwise is false on every screen. */
    const activeOpen = !!snap?.active;
    useEffect(() => {
        if (!activeOpen) setWriteError((cur) => (cur === 'close' ? null : cur));
    }, [activeOpen]);

    /* The session can change while the first load is still reading IndexedDB, and the
       sync effect that owns the other listener cannot run until that load is done. So
       this one starts at mount and watches only the window before hydration finishes:
       a tab opened as one account must lock rather than finish loading into another
       account's session and write that account's work into the first one's database. */
    useEffect(() => {
        const onEarlyChange = (event: StorageEvent) => {
            if (event.key !== null && event.key !== SESSION_KEY) return;
            if (hydrated.current) return;
            const live = readSession(window.localStorage);
            /* Compared as null to null: a device with no account has no scope, and
               removing the session there is not a switch and must not lock the tab. */
            if ((live?.userId ?? null) === scopeRef.current) return;
            lockAccount({ expected: scopeRef.current ?? '', found: live?.userId ?? null });
        };
        window.addEventListener('storage', onEarlyChange);
        return () => window.removeEventListener('storage', onEarlyChange);
    }, [lockAccount]);

    /* Hydrate: device storage first, then the hosted viewer's store. */
    useEffect(() => {
        let alive = true;
        (async () => {
            try {
                /* Which device database this app reads is decided before anything is
                   read: the account's when a session is stored, the anonymous one
                   otherwise. A reload while signed in therefore lands on the
                   account's own data and not on the device's shared history. */
                const scopeAccount = readSession(window.localStorage)?.userId ?? null;
                scopeRef.current = scopeAccount;
                setDeviceScope(scopeAccount);
                /* One check, used after every await below and before anything is
                   published or pulled: the load belongs to the account that was in
                   storage when the scope was decided, and a session that changed while
                   IndexedDB was opening means this tab must not go on to build a client
                   for the new account on the old account's snapshot. */
                const switchedDuringLoad = () => {
                    const live = readSession(window.localStorage)?.userId ?? null;
                    if (live === scopeAccount) return false;
                    lockAccount({ expected: scopeAccount ?? '', found: live });
                    return true;
                };
                const fromIdb = await idbLoad();
                if (!alive || switchedDuringLoad()) return;
                /* An interrupted restore leaves a journal naming the end state.
                   Finishing it here is what makes a reload mid-restore land on
                   the complete new state instead of half of it. */
                const journal = await idbJournalRead().catch(() => null);
                if (!alive || switchedDuringLoad()) return;
                if (journal) {
                    /* The queue decides what a write does by this ref, so the
                       device backend is named before anything writes through it:
                       a recovery that ran while the backend was still 'checking'
                       would take the viewer's no-op path and lose the restore. */
                    backendRef.current = 'device';
                    let recovered = false;
                    try {
                        /* The guard judges the DEVICE, not the file: the counts
                           come from what this device holds now (idbLoad), never
                           from the journal's target snapshot. */
                        await finishRestore(journal, restoreIo(await deviceCounts(fromIdb || emptySnapshot()), journal.opId, {
                            nutritionOnly: journal.nutritionOnly === true,
                            writeWorkout: writeRestoreSnapshot,
                        }));
                        setWriteError(null);
                        recovered = true;
                    } catch {
                        /* The journal stays, so the next open tries again. What the
                           device holds is what is shown, not the file's target. */
                        setWriteError('save');
                    }
                    /* The restore wrote through the queue, and the account can have
                       changed while it did. A finished restore is not a licence to
                       carry on: the same identity check the rest of the load uses runs
                       here too, and a lock stops the load rather than letting it finish
                       into another account's session. */
                    if (!alive || lockedRef.current || switchedDuringLoad()) return;
                    /* Whatever happened, the queue starts from what is on disk: the
                       restored snapshot when the recovery wrote it, the device's own
                       state when it did not. Reading it back rather than trusting
                       the journal is what keeps a later edit from composing on a
                       state that never landed. */
                    const onDisk = recovered ? await idbLoad() : null;
                    if (!alive || lockedRef.current || switchedDuringLoad()) return;
                    const start = onDisk || (recovered ? journal.snapshot : null) || fromIdb || emptySnapshot();
                    setBackend('device');
                    hydrated.current = true;
                    setSnap(queue.replace(start));
                    return;
                }
                if (fromIdb && (fromIdb.sessions.length || fromIdb.templates.length || fromIdb.cardio.length || fromIdb.body.length || fromIdb.checkins.length || fromIdb.settings.onboarded)) {
                    setBackend('device');
                    backendRef.current = 'device';
                    hydrated.current = true;
                    setSnap(queue.replace(fromIdb));
                    return;
                }
                /* The legacy keys belong to the original production guest profile. */
                const legacy = DB_SUFFIX || scopeAccount ? null : migrateLegacy();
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
        /* A pass belongs to the client that started it. Signing out clears
           syncClient.current, and a pass already in the air would otherwise land its
           answer on whatever screen is current by then - another account's, or the
           signed-out one. A result that arrives for a client this app no longer
           holds is dropped, not merged. */
        if (syncClient.current !== client) return;
        const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
        setSync((cur) => ({ ...cur, state: offline ? 'offline' : 'syncing' }));
        try {
            const out = await client.syncNow();
            if (syncClient.current !== client) return;
            if (out.rows.length) {
                /* A pulled row is a change to the device like any other, so it is
                   applied through the queue: the next write composes on it, and it
                   cannot be lost to a write that was already in flight. Applying it
                   to React state alone left the queue holding the pre-pull snapshot,
                   which the next save then wrote back over the pulled rows. */
                setSnap(queue.change((cur) => {
                    /* The rows this account has asked the server to delete ride along:
                       a pull that still carries one of them is not a reason to put a
                       session the person erased back on the screen. */
                    const merged = mergePulled(cur || emptySnapshot(), out.rows, out.deleting);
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
            setSync({
                state: offline ? 'offline' : 'idle',
                pending: out.pending,
                failed: out.failed,
                errorKind: out.errorKind ?? null,
                error: out.error,
                auth: out.auth,
                email: client.session()?.email ?? null,
            });
            /* The screen follows the session that exists, not the one this component
               last saw: a session the server ended is gone from storage by the time a
               pass reports it, so the card goes back to asking for a password and the
               client stops until someone signs in. */
            if (out.auth !== 'ok') {
                const live = readSession(window.localStorage);
                setSession(live);
                if (!live) {
                    syncStarted.current = false;
                    syncClient.current = null;
                }
            }
        } catch (err) {
            /* A pass that was cancelled because the account changed says nothing: the
               card is about the account that is signed in now, not that one. */
            if (syncClient.current !== client) return;
            setSync((cur) => ({
                ...cur,
                state: offline ? 'offline' : 'error',
                pending: 0,
                error: err instanceof Error ? err.message : String(err),
            }));
        }
    }, [queue]);

    const ready = !!snap;
    /* The account this tab opened, and the account the shared session belongs to
       now. When they differ this tab cannot act: its queues belong to the account
       that is gone, and the session in storage belongs to the one that replaced it. */

    /* Set up sync once, when the device has been told where its server is and has a
       session to sync under. Without that setting the app stays exactly what it
       was: local only. With the setting but no session, it says so and keeps the
       local data; the sign-in below is what starts it. */
    useEffect(() => {
        /* The one place the app publishes its sync settings, so food sync reads the
           same config instead of looking for its own answer to "which account is this
           device". It is published above the guards below on purpose: a sign-out has
           to clear the holder and a device that signs in later has to publish, and
           neither of those rebuilds the client, so a publish placed after the
           syncStarted guard would run once and never again. */
        /* Food storage follows the same session as the sync config, and is switched
           first: the config is what starts a food drain, and that drain has to open
           the account's own database, not the one that was open a moment ago. */
        /* Published only while this tab is not locked: a locked tab is not the account
           in storage, and a config published from it is what starts a drain under the
           wrong account. The guard is here rather than implied by the effect's deps,
           so it holds by construction. */
        const locked = lockedRef.current;
        setNutritionScope(locked ? null : session?.userId ?? null);
        setSyncConfig(!locked && endpoint && session ? syncConfigFromSession(endpoint, session) : null);
        /* A locked tab starts nothing: the account it would start for is not the one
           in storage, and a client started here writes the new account's work into the
           old account's database. */
        if (lockedRef.current) return;
        if (!ready || syncStarted.current) return;
        if (!endpoint) {
            setSync((cur) => ({ ...cur, state: 'off', auth: 'ok', email: null }));
            return;
        }
        /* The account is read once, here, to open the client; from then on the token
           source is bound to it. Reading it again on every request is what let one
           window's queue go up under the next window's account. */
        const current = readSession(window.localStorage);
        if (!current) {
            /* No session to sync under. If the last pass said the session ended, say that
               and keep saying it until someone signs in: "signed out" would tell a person
               they chose this, and they did not. */
            setSync((cur) => ({ ...cur, state: 'idle', auth: cur.auth === 'expired' ? 'expired' : 'signed-out', email: null }));
            return;
        }
        const tokens = createTokenSource({ endpoint, storage: window.localStorage, userId: current.userId });
        tokensRef.current = tokens;
        /* The session is what syncs. A legacy static config is only a fallback for a
           device that was set up before this branch; nothing writes one any more. */
        const cfg = syncConfigFromSession(endpoint, current);
        /* Published with the session, so the food loop renews through the same token
           source instead of the fixed token it was handed at sign-in. Two sources
           renewing one refresh token in parallel would make the second renewal fail
           and sign the device out. */
        setSyncConfig(syncConfigFromSession(endpoint, current, tokens));
        syncStarted.current = true;
        /* One controller per session: signing out aborts what is still in the air
           instead of letting it answer into the next account's screen. */
        const inFlight = new AbortController();
        const client = new SyncClient(
            cfg,
            window.indexedDB,
            (input: RequestInfo | URL, init?: RequestInit) => fetch(input, { ...init, signal: inFlight.signal }),
            tokens,
        );
        syncClient.current = client;
        (async () => {
            await client.open();
            await syncOnce(client);
        })().catch((err) => {
            setSync((cur) => ({ ...cur, state: 'error', pending: 0, error: err instanceof Error ? err.message : String(err) }));
        });
        const kick = () => { void syncOnce(client); };
        window.addEventListener('online', kick);
        /* Another window changed the session under this one. The account this client
           works for is gone from storage, so the client stops now rather than on its
           next pass: what is queued stays in this account's own store, and nothing it
           still holds can reach the account that just signed in. The session in
           storage is the other window's and is not touched. */
        const onStorage = (event: StorageEvent) => {
            if (event.key !== null && event.key !== SESSION_KEY) return;
            const live = readSession(window.localStorage);
            if (live && live.userId === current.userId) return;
            inFlight.abort();
            syncStarted.current = false;
            syncClient.current = null;
            /* Food follows the same session, so it stops with it: the scope is what
               opens the account's own database and the config is what starts its
               drain, and either one left on the old account keeps a token and a timer
               alive for an account this tab no longer is. */
            setNutritionScope(null);
            setSyncConfig(null);
            /* The screen locks rather than pretending to be signed out: what is on it
               is the other account's work only if it is reloaded, and a reload is what
               switches the device database and the scope honestly. */
            lockAccount({ expected: current.userId, found: live?.userId ?? null });
        };
        window.addEventListener('storage', onStorage);
        /* The tick is the second trigger, and the one the browser cannot drop: a tab
           restored from the back/forward cache gets no storage event, and a frozen tab
           can miss one, which would leave this screen showing A's work with B signed
           in. Every visible tick compares the session in storage with the account this
           client was built for, and locks on a difference the same way the event does. */
        const checkAccount = () => {
            if (lockedRef.current) return;
            const live = readSession(window.localStorage);
            if (live && live.userId === current.userId) return;
            onStorage({ key: SESSION_KEY } as StorageEvent);
        };
        const timer = window.setInterval(() => {
            if (lockedRef.current) return;
            if (document.visibilityState !== 'visible') return;
            checkAccount();
            kick();
        }, SYNC_POLL_MS);
        document.addEventListener('visibilitychange', checkAccount);
        return () => {
            window.removeEventListener('online', kick);
            window.removeEventListener('storage', onStorage);
            document.removeEventListener('visibilitychange', checkAccount);
            window.clearInterval(timer);
            inFlight.abort();
        };
    }, [ready, syncOnce, endpoint, session, lockAccount]);

    /* Signing in writes the session and starts the client on the next render, the
       same way a reload does: one code path, so a sign-in and a reload cannot
       disagree about what a signed-in device is. */
    const configureSync = useCallback((next: { url: string; anonKey: string; env?: string; provider?: string }) => {
        if (session || signInState.busy || signingOut || lockedRef.current || readSession(window.localStorage)) return false;
        const clean: AuthEndpoint = {
            url: next.url.trim().replace(/\/+$/, ''),
            anonKey: next.anonKey.trim(),
            env: next.env && next.env.trim() ? next.env.trim() : 'local',
            ...(next.provider && next.provider.trim() ? { provider: next.provider.trim() } : {}),
        };
        if (!clean.url) return false;
        writeEndpoint(window.localStorage, clean);
        setEndpoint(clean);
        return true;
    }, [session, signInState.busy, signingOut]);

    /* Switching account switches which device database the screens read.
     *
     *  A write lands in whatever database the scope names when the write runs, and it
     *  carries the snapshot the queue composed. So a write still waiting when the
     *  scope changes would put one account's records in another account's database.
     *  This closes that: write what is pending and wait for it (flush writes now and
     *  resolves when it is on disk, idle waits for anything already queued behind
     *  it), then read the next scope's data by its own name - all before the flip.
     *  The flip and the replace then run in one synchronous block with no await
     *  between them, so no debounce timer and no queued job can start in the gap.
     *  queue.settled() was used here before, and it is a value rather than a wait,
     *  which is why the ordering looked safe when it was not. */
    const reloadFor = useCallback(async (accountId: string | null) => {
        /* A notice is about the account whose screens are up. The switch replaces
           them, so whatever it said belongs to the state it was raised in and must not
           be read as a statement about the next account. */
        setWriteError(null);
        await queue.flush();
        await queue.idle();
        const next = await idbLoadFor(accountId).catch(() => null);
        if (!setDeviceScope(accountId)) return;
        backendRef.current = 'device';
        setBackend('device');
        hydrated.current = true;
        setSnap(queue.replace(next || emptySnapshot()));
    }, [queue]);

    /* One way in, whatever signed the person in. A session from the Auth server is
     *  put on the device the same way whether it came from a password or from
     *  Google: the account's own store first, then the session, then the render that
     *  starts the client. A password sign-in and a Google sign-in therefore cannot
     *  disagree about what a signed-in device is, and neither can a reload. */
    const adoptSession = useCallback(async (next: SyncSession, serverUrl: string): Promise<boolean> => {
        if (accountLock) return false;
        const storage = window.localStorage;
        const serverChanged = () => readEndpoint(storage)?.url !== serverUrl;
        if (serverChanged()) throw new Error('The sync server changed. Sign in again.');
        await reloadFor(next.userId);
        if (serverChanged()) {
            await reloadFor(readSession(storage)?.userId ?? null);
            throw new Error('The sync server changed. Sign in again.');
        }
        writeSession(storage, next, serverUrl);
        setSession(next);
        setSignInState({ busy: false, error: null });
        setSync((cur) => ({ ...cur, auth: 'ok', email: next.email }));
        return true;
    }, [reloadFor, accountLock]);

    const signIn = useCallback(async (email: string, password: string): Promise<boolean> => {
        /* A locked tab has no business writing a session: the shared key belongs to
           the account that replaced it, and a sign-in here would overwrite it. */
        if (accountLock) return false;
        if (!endpoint) {
            setSignInState({ busy: false, error: 'no sync server is set up on this device' });
            return false;
        }
        setSignInState({ busy: true, error: null });
        try {
            const next = await authSignIn(endpoint, { email, password });
            return await adoptSession(next, endpoint.url);
        } catch (err) {
            const message = err instanceof AuthError
                ? (err.offline ? 'the server could not be reached' : err.message)
                : err instanceof Error ? err.message : String(err);
            setSignInState({ busy: false, error: message });
            return false;
        }
    }, [endpoint, adoptSession, accountLock]);

    /* The Google button: the browser leaves for the provider, and the way back is
     *  handled at boot, by the effect below. Nothing about the session is decided
     *  here; the verifier this call writes is what the callback is judged against. */
    const signInWithGoogle = useCallback(() => {
        if (accountLock) return;
        if (!endpoint) {
            setSignInState({ busy: false, error: 'no sync server is set up on this device' });
            return;
        }
        setSignInState({ busy: true, error: null });
        void startSignIn({ endpoint, storage: window.localStorage, location: window.location })
            .then(({ url }) => { window.location.assign(url); })
            .catch((err: unknown) => {
                setSignInState({ busy: false, error: err instanceof Error ? err.message : String(err) });
            });
    }, [endpoint, accountLock]);

    /* The way back from Google, once per page load.
     *
     *  The OAuth parameters come out of the URL before anything else runs, so a
     *  reload of this page is an ordinary load and a code is never offered twice.
     *  What is left is a code and the record this browser kept for it, and the
     *  exchange produces a session that goes through adoptSession: the same door, the
     *  same account store, the same flush on the way out. A code this browser cannot
     *  spend is reported as expired rather than retried, because a spent or foreign
     *  code can only ever fail. */
    const callbackHandled = useRef(false);
    /* The code comes out of the URL at mount, before anything else can run, so a
       reload of this page is an ordinary load and the code is never offered twice.
       The exchange waits for the first load to finish, though, and that is not a
       detail: adopting a session writes the shared key, and the hydrate below treats
       a key that changes while it is still reading IndexedDB as another tab signing
       in, which locks the screen the person is standing on. Measured, not assumed:
       the lock screen appeared on about one sign-in in three until this wait. */
    const callbackSearch = useRef<string | null>(null);
    useEffect(() => {
        const search = window.location.search;
        if (!search || !/\b(code|error)=/.test(search)) return;
        callbackSearch.current = search;
        window.history.replaceState(null, '', withoutCallback(window.location.href));
    }, []);
    useEffect(() => {
        if (callbackHandled.current || !ready) return;
        const search = callbackSearch.current;
        if (!search) return;
        callbackHandled.current = true;
        callbackSearch.current = null;
        if (!endpoint) {
            setSignInState({ busy: false, error: 'this device has no sync server set up, so the sign-in cannot be finished' });
            return;
        }
        setSignInState({ busy: true, error: null });
        void completeSignIn({ endpoint, storage: window.localStorage, search, location: window.location })
            .then(async (result) => {
                if (!result) {
                    setSignInState({ busy: false, error: null });
                    return;
                }
                if (result.kind === 'session') {
                    await adoptSession(result.session, endpoint.url);
                    return;
                }
                if (result.kind === 'cancelled') {
                    setSignInState({ busy: false, error: 'google-cancelled' });
                    return;
                }
                if (result.kind === 'stale') {
                    setSignInState({ busy: false, error: 'google-stale' });
                    return;
                }
                setSignInState({ busy: false, error: result.error.message });
            })
            .catch((err: unknown) => {
                setSignInState({ busy: false, error: err instanceof Error ? err.message : String(err) });
            });
    }, [endpoint, adoptSession, ready]);

    /* The switch itself, once the pending change is safe. */
    const leaveAccount = useCallback(async () => {
        /* Never from a locked tab: that would sign the account that is signed in now
           out, with this tab's stale idea of who that is. */
        if (lockedRef.current) return;
        /* The session this sign-out started on. Everything after the network round
           trip is judged against it, because the storage may belong to someone else
           by the time the answer comes back. */
        const current = tokensRef.current?.peek() ?? session;
        if (endpoint) await authSignOut(endpoint, current);
        /* Same guard again, after the await: a tab that changed account while this
           logout was in the air must not clear the session that is there now, and it
           must stop instead of going on to show the device's own data. */
        if (lockedRef.current) return;
        const live = readSession(window.localStorage);
        if (live && (!current || live.userId !== current.userId || live.refreshToken !== current.refreshToken)) {
            lockAccount({ expected: current?.userId ?? '', found: live.userId });
            return;
        }
        clearSession(window.localStorage);
        setSession(null);
        /* The client stops with the session: a signed-out device does not push, and
           what is still queued stays queued under that account's own database. */
        syncStarted.current = false;
        syncClient.current = null;
        tokensRef.current = null;
        setSync((cur) => ({ ...cur, state: 'idle', auth: 'signed-out', email: null }));
        /* Back to the device's own data: work recorded before anyone signed in is
           visible again, and the account's rows are gone from the screen. */
        await reloadFor(null);
    }, [endpoint, session, reloadFor, lockAccount]);

    /* Leaving an account is not a way to lose the last thing the person did. A
       pending edit is written into this account's own database before the session is
       cleared: that write needs no network, and the operation waits in this account's
       outbox until they come back. If it is refused, the sign-out does not happen.
       The notice stays on screen and the person is still the account they were in, so
       they choose to leave knowing rather than leaving believing it was saved. */
    const signOut = useCallback(async () => {
        /* No new edit from here until the account is either left or still here: an
           edit composed during the flush would be discarded by the replace, which is
           the loss this whole path exists to stop. */
        queue.seal();
        setSigningOut(true);
        try {
            /* A refusal that is already on screen is a refusal the person has not
               seen: leaving now would drop it without them ever reading it. */
            if (writeError === 'set' || writeError === 'close') {
                setSignOutBlocked(true);
                return;
            }
            const landed = await queue.flush();
            if (!landed) {
                setWriteError((cur) => (cur === 'set' || cur === 'close' ? cur : 'save'));
                setSignOutBlocked(true);
                return;
            }
            setSignOutBlocked(false);
            await leaveAccount();
        } finally {
            queue.unseal();
            setSigningOut(false);
        }
    }, [queue, leaveAccount, writeError]);

    /* The deliberate way out: told what will be lost, the person chooses to leave
       without it. The notice goes with the account it described. */
    const signOutAnyway = useCallback(async () => {
        setSignOutBlocked(false);
        setWriteError(null);
        queue.seal();
        setSigningOut(true);
        try {
            await leaveAccount();
        } finally {
            queue.unseal();
            setSigningOut(false);
        }
    }, [queue, leaveAccount]);

    const retryFailed = useCallback(async () => {
        const client = syncClient.current;
        if (!client) return;
        await client.retryFailed();
        await syncOnce(client);
    }, [syncOnce]);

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

    /* ---- the draft ---------------------------------------------------------
       One session, built from the settings and the plan day, read by every screen.
       It is derived, not written on load: the same inputs build the same draft, so a
       reload comes back to the same session without a write. What is written is a
       draft a person changed by hand (the muscle picker, the edit sheet, «قصّرها»),
       and that record carries the signature of the inputs it was made from, so a
       later equipment or time change rebuilds it instead of keeping a stale one. */
    const draftInputs = useMemo<DraftInputs>(() => {
        const s = snap ? snap.settings : DEFAULT_SETTINGS;
        return { owned: s.equipment, level: s.level, minutes: s.timeMin, activeSet: s.activeSet, planId: s.planId, planDay: s.planDay };
    }, [snap?.settings]);
    const planDraft = useMemo(() => nextDraft(draftInputs, snap?.planDraft ?? null), [draftInputs, snap?.planDraft]);

    const writeDraft = useCallback((next: PlanDraft) => {
        update((cur) => ({ ...cur, planDraft: next }));
    }, [update]);

    const composeDraft = useCallback((focus: GroupId[]) => {
        writeDraft(buildDraft(draftInputs, { seed: 'focus', focus }));
    }, [draftInputs, writeDraft]);

    const editDraft = useCallback((entries: TemplateEntry[]) => {
        const minutes = estimateMinutes(entries);
        writeDraft({
            ...planDraft, entries, minutes, fits: minutes <= planDraft.budget,
            trimmed: false, setsReduced: false, edited: true, at: Date.now(),
        });
    }, [planDraft, writeDraft]);

    const fitDraft = useCallback(() => {
        const fit = fitToMinutes(planDraft.entries, planDraft.budget);
        writeDraft({
            ...planDraft, entries: fit.entries, minutes: fit.minutes, fits: fit.fits,
            trimmed: fit.trimmed, setsReduced: fit.setsReduced, edited: true, at: Date.now(),
        });
    }, [planDraft, writeDraft]);
    /* Sync delete wiring: the tombstone is queued with the client before the session
       leaves the screen, so the other device learns about it on its next pull. */
    const deleteSession = useCallback((id: string) => {
        const client = syncClient.current;
        if (client) {
            client.deleteSession(id)
                .then(() => syncOnce(client))
                .catch((err) => setSync((cur) => ({ ...cur, state: 'error', pending: 0, error: err instanceof Error ? err.message : String(err) })));
        }
        update((cur) => ({ ...cur, sessions: cur.sessions.filter((x) => x.id !== id) }));
    }, [update, syncOnce]);
    const addTemplate = useCallback((t: Template) => update((cur) => ({ ...cur, templates: [t, ...cur.templates] })), [update]);
    const deleteTemplate = useCallback((id: string) => update((cur) => ({ ...cur, templates: cur.templates.filter((x) => x.id !== id) })), [update]);
    const addBody = useCallback((b: BodyEntry) => update((cur) => ({ ...cur, body: [...cur.body.filter((x) => x.d !== b.d), b] })), [update]);
    const addCheckin = useCallback((c: Checkin) => update((cur) => ({ ...cur, checkins: [...cur.checkins.filter((x) => x.d !== c.d), c] })), [update]);
    const addCardio = useCallback((c: CardioEntry) => update((cur) => ({ ...cur, cardio: [c, ...cur.cardio] })), [update]);
    /* Starting or discarding a session is a deliberate act, and it has to survive a
       close a moment later: a session begun from a plan and abandoned within the
       debounce was never written at all. So this one writes now instead of waiting
       for the timer, and the navigation that follows does not race it. */
    const setActive = useCallback(async (a: Active | null) => {
        /* A critical write, not a flush. A refused flush keeps its edit in the newest
           state, which for a start is a session that is on screen and not on disk:
           the next Start would continue it, and a reopen would find nothing. A refused
           commit never happened, so the person stays where they are and starts again.
           The screens see the state without it while the write runs (settled()), so
           nothing can be built on a session that may still be refused. */
        const res = await queue.commit((cur) => ({ ...(cur || emptySnapshot()), active: a }));
        publish();
        /* A start the device refused is its own notice, and the start that lands is
           what clears it. */
        setWriteError((cur) => (res.ok ? (cur === 'start' ? null : cur) : a ? 'start' : cur));
        return res.ok;
    }, [queue, publish]);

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
            /* The intent to upload is written before the state, so a crash between
               the two leaves work for the next pass rather than a session that looks
               saved and can never leave this device. */
            let step;
            try {
                step = await closeSessionStep({
                    client: syncClient.current,
                    snapshot: queue.current() || emptySnapshot(),
                    end,
                    commit: () => queue.commit((cur) => {
                const base = cur || emptySnapshot();
                const a = safeActive(base.active);
                if (!a) return base;
                const s: Session = { ...a.session, end, ...(a.shortened ? { shortened: a.shortened } : {}) };
                /* An interval session's work is in `intervalLog`, not in the entries:
                   a session with rounds run is a session that happened. */
                const hasDone = s.entries.some((e) => e.sets.some((x) => x.done)) || (s.intervalLog?.length ?? 0) > 0;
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
                    }),
                });
            } catch (err) {
                /* The intent could not be written. The session stays open, which is
                   recoverable, instead of being saved with no way to ever reach the
                   account. */
                setWriteError((cur) => (cur === 'set' ? 'set' : 'close'));
                return false;
            }
            const res = step.result;
            setSnap(queue.current() || res.state);
            if (!res.ok) {
                /* The session is still open: say so, and keep a refused set's own
                   notice, which is about the set and not about this write. */
                setWriteError((cur) => (cur === 'set' ? 'set' : 'close'));
                return false;
            }
            setWriteError((cur) => (cur === 'set' ? 'set' : null));
            /* The intent is already on the queue; the pass only has to send it. */
            if (step.intent && syncClient.current) void syncOnce(syncClient.current);
            return true;
        } finally {
            savingRef.current -= 1;
            setSaving(savingRef.current);
            if (savingRef.current === 0) setSnap(queue.current());
        }
    }, [queue, update, syncOnce]);
    const replaceAll = useCallback((data: Partial<Snapshot>) => update((cur) => normalizeSnapshot({ ...cur, ...data, updatedAt: Date.now() })), [update]);
    /* Erasing the log is two halves of one act, and the account is the half that used
       to be missing: the local snapshot was emptied and the sessions were still in the
       account's own store, so the next pull put every one of them back on the screen.
       The account's rows go first - one tombstone each, and the local copies of those
       rows with them - and then the snapshot. A person who asked for the log to be
       erased gets it erased here even when the account cannot be reached; the screen
       says which of the two happened instead of claiming both. */
    const clearTraining = useCallback(async (): Promise<ClearOutcome> => {
        const before = (queue.current() || emptySnapshot()).sessions.length;
        let queued = 0;
        let accountError: string | null = null;
        const client = syncClient.current;
        if (client) {
            try {
                queued = (await client.clearSessions()).queued;
                if (queued) void syncOnce(client);
            } catch (err) {
                accountError = err instanceof Error ? err.message : String(err);
            }
        }
        update((cur) => ({
            ...cur, sessions: [], templates: [], body: [], checkins: [], cardio: [], active: null,
            settings: { ...cur.settings, planId: null, planDay: 0, planCycle: 1 },
        }));
        return { sessions: before, queued, accountError };
    }, [queue, syncOnce, update]);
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
                /* Restore is absolute by contract, and it is only allowed onto a
                   device with nothing to lose, so there is no edit in flight for it
                   to race: the file's state is the state. */
                next = restoreSnapshot(parsed.snapshot);
            } else {
                /* A merge is composed from the newest state at the moment it is
                   written, not from the copy this call read: an edit made while the
                   file was being read, or a write still in flight, is part of the
                   device and has to survive the merge. */
                const composed = await queue.commit((newest) => {
                    const merged = mergeSnapshot(newest || emptySnapshot(), parsed.snapshot);
                    added = merged.added;
                    return merged.next;
                });
                if (!composed.ok) {
                    setWriteError('save');
                    return { ok: false, error: 'write' };
                }
                next = composed.state;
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

        if (backend === 'device') {
            try {
                /* A restore writes the whole snapshot through the queue; a merge has
                   already written its workout half the same way, so the journal here
                   carries the nutrition half and the record of what landed. */
                await commitRestore(journal, restoreIo(counts, opId, {
                    nutritionOnly, onNutritionCounts,
                    writeWorkout: mode === 'restore' ? writeRestoreSnapshot : async () => undefined,
                }));
            } catch (e) {
                if (e instanceof RestoreError && e.half === 'workout') {
                    /* The journal stays: the next open finishes the workout half,
                       so the device ends on the file's state, not a mix. */
                    setWriteError('save');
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
                    await restoreIo(counts, opId, { nutritionOnly, onNutritionCounts, writeWorkout: writeRestoreSnapshot }).writeNutrition(journal.nutritionText, mode);
                }
            } catch (e) {
                const cause = (e as { errorCode?: string; detail?: string });
                return { ok: false, error: cause?.errorCode || 'importInvalid', detail: cause?.detail };
            }
        }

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
    }, [backend, queue, writeRestoreSnapshot]);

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

    /* A transition that writes a set: the state machine decides the next state,
       commitActive puts it on disk, and the set it wrote (or the one already
       there) comes back so the screen can say what happened. A duplicate is not
       written again, but it still resolves ok: the set is on disk, which is what
       a retry needs to hear. */
    const writeSetStep = useCallback(async (step: (a: Active, now: number) => SetWrite): Promise<SetWriteResult> => {
        let written: SetLog | null = null;
        let duplicate = false;
        let refused: SetRefusal | null = null;
        const ok = await commitActive((cur) => {
            const a = safeActive(cur);
            if (!a) return cur;
            const result = step(a, Date.now());
            written = result.set;
            duplicate = result.duplicate;
            refused = result.refused;
            return result.duplicate || result.refused ? cur : result.active;
        });
        return { ok: ok && refused === null, set: written, duplicate, refused };
    }, [commitActive]);

    /* A control that writes no set must never be dropped. commitActive's gate exists
       for the set write, and a control pressed while a set was still saving returned
       false without applying anything: the person stayed in the rest with nothing on
       screen and nothing on disk. This applies the edit to the newest state, which
       already includes a set edit whose write is unresolved, and flushes it: the
       write is queued behind the one in flight, so it cannot be overtaken, and it is
       durable now rather than after the debounce. */
    const editActiveNow = useCallback((fn: (cur: Active) => Active) => {
        updateActive(fn);
        return queue.flush();
    }, [updateActive, queue]);

    const startSet = useCallback((targetSec?: number) => editActiveNow((a) => startSetState(a, Date.now(), targetSec)), [editActiveNow]);

    const finishSet = useCallback(() => editActiveNow((a) => finishSetState(a, Date.now())), [editActiveNow]);

    const confirmSet = useCallback((patch: SetPatch = {}) => writeSetStep((a, now) => confirmSetState(a, now, patch)), [writeSetStep]);
    const saveSetFast = useCallback((patch: SetPatch = {}) => writeSetStep((a, now) => logSetFastState(a, now, patch)), [writeSetStep]);
    const shiftSetStart = useCallback((deltaMs: number) => editActiveNow((a) => shiftSetStartState(a, deltaMs)), [editActiveNow]);
    const pauseSetClock = useCallback(() => editActiveNow((a) => pauseSetClockState(a, Date.now())), [editActiveNow]);
    const resumeSetClock = useCallback(() => editActiveNow((a) => resumeSetClockState(a, Date.now())), [editActiveNow]);

    const skipRest = useCallback(() => editActiveNow((a) => skipRestState(a, Date.now())), [editActiveNow]);

    /* The deadline is a number in the state; «+30» and the expiry only move it.
       Neither is a save, so neither waits for a write. */
    const extendRest = useCallback((ms = 30_000) => {
        updateActive((a) => extendRestState(a, Date.now(), ms));
    }, [updateActive]);

    /* Settle a rest whose deadline has passed, once. Called from a tick, so it
       must not arm a write on every tick: after the settle there is no deadline
       left and this returns without touching the state. */
    const settleRest = useCallback(() => {
        const current = queue.current()?.active;
        if (!current || current.session.mode === 'interval') return;
        if (current.endsAt === null || current.endsAt === undefined) return;
        if (Date.now() < current.endsAt) return;
        updateActive((a) => (a.session.mode === 'interval' ? settleInterval(a, Date.now()) : settleExpiredRest(a, Date.now())));
    }, [queue, updateActive]);

    /* ---- the interval session ---- */
    const startInterval = useCallback(async (input: { plan: IntervalRounds; name: string; exId: string }) => {
        const active = newIntervalSession({ ...input, at: Date.now() });
        return setActive(active);
    }, [setActive]);
    const intervalStart = useCallback(() => {
        /* Flush, not debounce: a skip or a finish in the last quarter second before
           the tab is closed must not be the one tap that is lost. */
        void editActiveNow((a) => startIntervalState(a, Date.now()));
    }, [editActiveNow]);
    const intervalPause = useCallback(() => {
        /* Flush, not debounce: a skip or a finish in the last quarter second before
           the tab is closed must not be the one tap that is lost. */
        void editActiveNow((a) => pauseIntervalState(a, Date.now()));
    }, [editActiveNow]);
    const intervalResume = useCallback(() => {
        /* Flush, not debounce: a skip or a finish in the last quarter second before
           the tab is closed must not be the one tap that is lost. */
        void editActiveNow((a) => resumeIntervalState(a, Date.now()));
    }, [editActiveNow]);
    const intervalSkip = useCallback((drawn?: IntervalStamp) => {
        /* Flush, not debounce: a skip or a finish in the last quarter second before
           the tab is closed must not be the one tap that is lost. */
        void editActiveNow((a) => skipInterval(a, Date.now(), drawn));
    }, [editActiveNow]);
    const intervalFinish = useCallback((drawn?: IntervalStamp) => {
        /* Flush, not debounce: a skip or a finish in the last quarter second before
           the tab is closed must not be the one tap that is lost. */
        void editActiveNow((a) => finishInterval(a, Date.now(), drawn));
    }, [editActiveNow]);
    const intervalEditPlan = useCallback((plan: Partial<IntervalRounds>) => {
        updateActive((a) => editIntervalPlan(a, plan));
    }, [updateActive]);
    const settleIntervalNow = useCallback(() => {
        const current = queue.current()?.active;
        if (!current || current.session.mode !== 'interval') return;
        updateActive((a) => settleInterval(a, Date.now()));
    }, [queue, updateActive]);

    const setDraft = useCallback((draft: SetDraft | null) => {
        updateActive((a) => ({ ...a, draft }));
    }, [updateActive]);

    /* «عدّل الراحة»: the deadline moves, the rest that was taken so far does not.
       Not a save, so it takes the same path as «+30». */
    const setRest = useCallback((seconds: number) => {
        updateActive((a) => setRestNow(a, Date.now(), seconds));
    }, [updateActive]);

    /* The plan's own operations. None of them writes a set, so all of them take
       the path a draft edit takes. The index remap lives in the operation, not
       here: a caller cannot reorder the entries without it. */
    const moveExerciseUp = useCallback((index: number) => {
        updateActive((a) => moveUpOp(a, index).active);
    }, [updateActive]);

    const swapExercise = useCallback((index: number, exId: string) => {
        updateActive((a) => swapOp(a, index, exId).active);
    }, [updateActive]);

    const skipExercise = useCallback((index: number) => {
        updateActive((a) => skipOp(a, index, Date.now()).active);
    }, [updateActive]);

    const shortenSession = useCallback((budgetMs: number) => {
        updateActive((a) => applyShorten(a, proposeShorten(a, Date.now(), budgetMs)));
    }, [updateActive]);

    /* A proposal the screen already showed. It takes the same path as every other
       plan change, so there is one write for the plan and not a second one here. */
    const applyShortening = useCallback((proposal: ShortenProposal) => {
        updateActive((a) => applyShorten(a, proposal));
    }, [updateActive]);

    const openSummary = useCallback(() => {
        updateActive((a) => openSummaryState(a, Date.now()));
    }, [updateActive]);

    const closeSummary = useCallback(() => {
        updateActive((a) => closeSummaryState(a));
    }, [updateActive]);

    const undoLastSet = useCallback(async (restore?: SetDraft | null) => {
        const current = queue.current()?.active;
        if (!current) return false;
        if (undoLastSetState(safeActive(current) as Active, restore) === current) return false;
        /* Undo takes a set back out of the log; it is not a set write either, so it
           takes the same path and cannot be swallowed by the gate. */
        return editActiveNow((a) => undoLastSetState(a, restore));
    }, [queue, editActiveNow]);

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
        startSet, finishSet, confirmSet, saveSetFast, shiftSetStart, pauseSetClock, resumeSetClock,
        skipRest, extendRest, setRest, settleRest, setDraft, undoLastSet,
        moveExerciseUp, swapExercise, skipExercise, shortenSession, applyShortening, openSummary, closeSummary,
        startInterval, intervalStart, intervalPause, intervalResume, intervalSkip, intervalFinish, intervalEditPlan, settleIntervalNow,
        patchSettings, deleteSession, addTemplate, deleteTemplate, addBody, addCheckin, addCardio,
        planDraft, composeDraft, editDraft, fitDraft,
        replaceAll, clearTraining, exportBackup, importBackup,
        sync, syncEndpoint: endpoint, session, signInState, configureSync, signIn, signInWithGoogle, signOut,
        signOutBlocked, signOutAnyway, signingOut, retryFailed,
    };
    /* Locked: the account changed under this tab. Nothing here acts until it
       reloads, and the only thing on screen is the way to reload. */
    if (accountLock) {
        const lockLang = snap?.settings.lang ?? 'en';
        return (
            <div className="ld-lock" role="alertdialog" aria-live="assertive" data-load-account-lock="1">
                <h1>{tr(lockLang, 'accountLockTitle')}</h1>
                <p>{tr(lockLang, 'accountLockBody')}</p>
                <button type="button" onClick={() => window.location.reload()}>{tr(lockLang, 'accountLockReload')}</button>
            </div>
        );
    }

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
    options: {
        nutritionOnly?: boolean;
        onNutritionCounts?: (counts: Partial<MergeSummary>) => void;
        /* The workout half is written by the caller, through the one save path;
           there is no second way to write the snapshot from in here. */
        writeWorkout: (snapshot: Snapshot) => Promise<void>;
    },
): RestoreIo {
    return {
        writeJournal: idbJournalWrite,
        clearJournal: idbJournalClear,
        writeWorkout: options.writeWorkout,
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
