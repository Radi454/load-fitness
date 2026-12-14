import { DEFAULT_SETTINGS } from './types';
import { DB_SUFFIX } from './features';
import type { Active, BodyEntry, CardioEntry, Checkin, GroupId, PlanDraft, Session, Settings, Snapshot, Template, TemplateEntry } from './types';

export const BACKUP_APP = 'load';
export const BACKUP_VERSION = 2;
/* The device's own data belongs to whoever is signed in on it. A device with no
 * session keeps its work in the anonymous database; an account keeps its own work in
 * a database named for it. That is what stops a second account on the same browser
 * from being shown the first account's rows, and stops a signed-in account from being
 * shown work recorded before anyone signed in. The sync outbox is scoped the same
 * way, separately, in sync/local.ts. */
/* The module carries the account id, not a name built from it: deviceDbName is the
 * one place an account turns into a database name, and openDb is the one caller, so
 * a test of the rule is a test of what the app opens. */
let deviceScope: string | null = null;

export function deviceDbName(accountId: string | null): string {
    return 'load-db' + DB_SUFFIX + (accountId ? `-${accountId}` : '');
}

/** Point the device's own data at an account, or at nobody. True when it changed. */
export function setDeviceScope(accountId: string | null): boolean {
    if (accountId === deviceScope) return false;
    deviceScope = accountId;
    return true;
}
const DB_STORE = 'state';
const DB_KEY = 'snapshot';
const DB_JOURNAL = 'restore-journal';

export function emptySnapshot(): Snapshot {
    return {
        settings: { ...DEFAULT_SETTINGS },
        sessions: [], templates: [], body: [], checkins: [], cardio: [], active: null, planDraft: null,
        updatedAt: 0,
    };
}

/** The draft a snapshot carries, read field by field. A record this build cannot
 *  read is no draft at all: the screens then build a fresh one from the settings,
 *  which is what a device that never had one does. */
function normalizeDraft(raw: unknown): PlanDraft | null {
    if (!raw || typeof raw !== 'object') return null;
    const d = raw as Partial<PlanDraft>;
    if (!Array.isArray(d.entries) || typeof d.signature !== 'string') return null;
    if (typeof d.budget !== 'number' || typeof d.minutes !== 'number') return null;
    if (d.seed !== 'plan' && d.seed !== 'focus') return null;
    const entries = d.entries.filter((e): e is TemplateEntry => !!e && typeof e.exId === 'string' && typeof e.sets === 'number');
    if (!entries.length) return null;
    const plan = d.plan && typeof d.plan === 'object' && typeof d.plan.id === 'string' && typeof d.plan.day === 'number'
        ? { id: d.plan.id, day: d.plan.day } : undefined;
    return {
        entries: entries.map((e) => ({
            exId: e.exId,
            sets: Math.max(1, Math.round(e.sets)),
            warmup: Math.max(0, Math.round(typeof e.warmup === 'number' ? e.warmup : 0)),
            reps: Array.isArray(e.reps) && e.reps.length === 2 ? [e.reps[0], e.reps[1]] as [number, number] : [8, 12],
            weight: typeof e.weight === 'number' ? e.weight : 0,
            rest: Math.max(0, Math.round(typeof e.rest === 'number' ? e.rest : 0)),
            active: typeof e.active === 'number' ? e.active : 40,
            ...(typeof e.alt === 'string' ? { alt: e.alt } : {}),
        })),
        focus: Array.isArray(d.focus) ? d.focus.filter((g): g is GroupId => typeof g === 'string') : [],
        seed: d.seed,
        ...(plan ? { plan } : {}),
        signature: d.signature,
        budget: d.budget,
        minutes: d.minutes,
        fits: d.fits === true,
        trimmed: d.trimmed === true,
        setsReduced: d.setsReduced === true,
        ...(d.shortfall && typeof d.shortfall.requested === 'number' && typeof d.shortfall.available === 'number'
            ? { shortfall: { requested: d.shortfall.requested, available: d.shortfall.available } } : {}),
        ...(d.edited === true ? { edited: true } : {}),
        at: typeof d.at === 'number' ? d.at : 0,
    };
}

export function withDefaults(s: Partial<Settings> | null | undefined): Settings {
    /* The calorie target and the card switch are not here: they live in the
       nutrition database and are read through lib/nutrition-bridge.ts. An older
       snapshot that still carries a `nutrition` key simply keeps it as an
       unknown extra field, which normalizeSnapshot ignores. */
    const merged = { ...DEFAULT_SETTINGS, ...(s && typeof s === 'object' ? s : {}) };
    return merged;
}

/** Repairs a stored snapshot so a half-written or older record cannot crash the app. */
export function normalizeSnapshot(raw: unknown): Snapshot {
    const base = emptySnapshot();
    if (!raw || typeof raw !== 'object') return base;
    const s = raw as Partial<Snapshot>;
    const sessions = Array.isArray(s.sessions)
        ? s.sessions.filter((x): x is Session => !!x && typeof x === 'object' && Array.isArray((x as Session).entries)).map((x) => ({
            ...x,
            entries: x.entries.filter((e) => !!e && typeof e.exId === 'string' && Array.isArray(e.sets)).map((e) => ({
                ...e,
                sets: e.sets.map((set) => ({ ...set, kind: set.kind === 'warmup' ? 'warmup' as const : 'work' as const })),
            })),
        }))
        : [];
    const active = s.active && typeof s.active === 'object' && s.active.session && Array.isArray(s.active.session.entries) && s.active.session.entries.length
        ? (s.active as Active) : null;
    return {
        settings: withDefaults(s.settings),
        sessions: sessions.sort((a, b) => b.at - a.at),
        templates: Array.isArray(s.templates) ? s.templates.filter((t): t is Template => !!t && Array.isArray(t.entries)) : [],
        body: Array.isArray(s.body) ? s.body.filter((b): b is BodyEntry => !!b && typeof b.d === 'string') : [],
        checkins: Array.isArray(s.checkins) ? s.checkins.filter((c): c is Checkin => !!c && typeof c.d === 'string') : [],
        cardio: Array.isArray(s.cardio) ? s.cardio.filter((c): c is CardioEntry => !!c && typeof c.id === 'string') : [],
        active,
        planDraft: normalizeDraft(s.planDraft),
        updatedAt: typeof s.updatedAt === 'number' ? s.updatedAt : 0,
    };
}

/* ---------------- IndexedDB ---------------- */

function openDb(name = deviceDbName(deviceScope)): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
        const w = window as unknown as { indexedDB?: IDBFactory };
        if (!w.indexedDB) { reject(new Error('no-indexeddb')); return; }
        const req = w.indexedDB.open(name, 1);
        req.onupgradeneeded = () => {
            const db = req.result;
            if (!db.objectStoreNames.contains(DB_STORE)) db.createObjectStore(DB_STORE);
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error || new Error('open-failed'));
        req.onblocked = () => reject(new Error('blocked'));
    });
}

export async function idbLoad(): Promise<Snapshot | null> {
    return readSnapshotFrom(await openDb());
}

/** The same read from the database of a named account, or from the signed-out one
 *  when the id is null, without changing which scope the device is on. A switch reads
 *  its data before it flips, so nothing can be written into the new scope's database
 *  in between. */
export async function idbLoadFor(accountId: string | null): Promise<Snapshot | null> {
    return readSnapshotFrom(await openDb(deviceDbName(accountId)));
}

function readSnapshotFrom(db: IDBDatabase): Promise<Snapshot | null> {
    return new Promise((resolve, reject) => {
        const tx = db.transaction(DB_STORE, 'readonly');
        const req = tx.objectStore(DB_STORE).get(DB_KEY);
        req.onsuccess = () => {
            db.close();
            resolve(req.result ? normalizeSnapshot(req.result) : null);
        };
        req.onerror = () => { db.close(); reject(req.error || new Error('read-failed')); };
    });
}

export async function idbSave(snapshot: Snapshot): Promise<void> {
    const db = await openDb();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(DB_STORE, 'readwrite');
        tx.objectStore(DB_STORE).put(snapshot, DB_KEY);
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onerror = () => { db.close(); reject(tx.error || new Error('write-failed')); };
        tx.onabort = () => { db.close(); reject(tx.error || new Error('write-aborted')); };
    });
}

export async function idbClear(): Promise<void> {
    const db = await openDb();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(DB_STORE, 'readwrite');
        tx.objectStore(DB_STORE).delete(DB_KEY);
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onerror = () => { db.close(); reject(tx.error || new Error('clear-failed')); };
    });
}


/* ---------------- two-phase restore ----------------

   The workout half lives in this database and the nutrition half in another, so
   a restore cannot be one transaction. It is instead a journaled write:

   1. the end state is written to the journal, in this database, before either
      half is touched;
   2. the nutrition half is applied (its own transaction);
   3. the workout snapshot is written (its own transaction);
   4. the journal is cleared.

   A page killed anywhere in that sequence leaves either no journal, meaning
   nothing had started and the device is wholly on the old state, or a journal,
   which the next open finishes. Running it twice converges, because step 3
   writes an absolute snapshot and step 2 replaces or skips by stable id. */

export type RestoreJournal = {
    /** The operation id, written into the nutrition database in the same
     *  transaction as its data, so a resume knows the half already landed. */
    opId: string;
    id: string;
    mode: 'restore' | 'merge';
    startedAt: number;
    /** The whole end state of the workout half, absolute, not a delta. */
    snapshot: Snapshot;
    /** The backup file, or null when this build has no nutrition. */
    nutritionText: string | null;
    /** True when the file carried only the nutrition half. A resume decides the
     *  nutrition guard from this, the operation's own recorded scope, and never
     *  from the target snapshot's workout counters. */
    nutritionOnly?: boolean;
};

export class RestoreError extends Error {
    readonly half: 'nutrition' | 'workout';
    constructor(half: 'nutrition' | 'workout', cause: unknown) {
        super(half === 'nutrition' ? 'the nutrition half failed' : 'the workout half failed');
        this.name = 'RestoreError';
        this.half = half;
        if (cause !== undefined) (this as { cause?: unknown }).cause = cause;
    }
}

export type RestoreIo = {
    writeJournal(journal: RestoreJournal): Promise<void>;
    clearJournal(): Promise<void>;
    writeNutrition(text: string, mode: 'restore' | 'merge'): Promise<void>;
    writeWorkout(snapshot: Snapshot): Promise<void>;
};

/** Runs a journaled restore. On a nutrition failure nothing has been written, so
 *  the journal is cleared and the device stays wholly on the old state; on a
 *  workout failure the journal stays behind, and the next open finishes it. */
export async function commitRestore(journal: RestoreJournal, io: RestoreIo): Promise<void> {
    await io.writeJournal(journal);
    if (journal.nutritionText !== null) {
        try {
            await io.writeNutrition(journal.nutritionText, journal.mode);
        } catch (error) {
            await io.clearJournal().catch(() => undefined);
            throw new RestoreError('nutrition', error);
        }
    }
    try {
        await io.writeWorkout(journal.snapshot);
    } catch (error) {
        throw new RestoreError('workout', error);
    }
    await io.clearJournal();
}

/** A file that carries only the nutrition half: what the nutrition screen's own
 *  export produces. It has no workout keys, so the shell's workout parser refuses
 *  it, and the nutrition store reads it as a slice. */
export function isNutritionOnlyFile(text: string): boolean {
    let raw: unknown;
    try { raw = JSON.parse(text); } catch { return false; }
    if (!raw || typeof raw !== 'object') return false;
    const data = ((raw as Record<string, unknown>).data && typeof (raw as Record<string, unknown>).data === 'object'
        ? (raw as Record<string, unknown>).data
        : raw) as Record<string, unknown>;
    const workoutKeys = ['sessions', 'templates', 'body', 'checkins', 'cardio', 'active'];
    if (workoutKeys.some((key) => key in data)) return false;
    return ['foodEntries', 'savedMeals', 'foods', 'settings'].some((key) => key in data);
}

/** Finishes a journal an interrupted restore left behind. Same steps, so it ends
 *  in the state the journal names rather than doubling anything. */
export async function finishRestore(journal: RestoreJournal, io: RestoreIo): Promise<void> {
    await commitRestore(journal, io);
}


export async function idbJournalWrite(journal: RestoreJournal): Promise<void> {
    const db = await openDb();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(DB_STORE, 'readwrite');
        tx.objectStore(DB_STORE).put(journal, DB_JOURNAL);
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onerror = () => { db.close(); reject(tx.error || new Error('journal-write-failed')); };
        tx.onabort = () => { db.close(); reject(tx.error || new Error('journal-write-aborted')); };
    });
}

export async function idbJournalRead(): Promise<RestoreJournal | null> {
    const db = await openDb();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(DB_STORE, 'readonly');
        const req = tx.objectStore(DB_STORE).get(DB_JOURNAL);
        req.onsuccess = () => {
            db.close();
            const raw = req.result as RestoreJournal | undefined;
            if (!raw || typeof raw !== 'object' || !raw.snapshot) { resolve(null); return; }
            resolve({ ...raw, snapshot: normalizeSnapshot(raw.snapshot) });
        };
        req.onerror = () => { db.close(); reject(req.error || new Error('journal-read-failed')); };
    });
}

export async function idbJournalClear(): Promise<void> {
    const db = await openDb();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(DB_STORE, 'readwrite');
        tx.objectStore(DB_STORE).delete(DB_JOURNAL);
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onerror = () => { db.close(); reject(tx.error || new Error('journal-clear-failed')); };
    });
}

export async function idbAvailable(): Promise<boolean> {
    try {
        const db = await openDb();
        db.close();
        return true;
    } catch {
        return false;
    }
}

/* ---------------- backup file ---------------- */

export type BackupCounts = { sessions: number; templates: number; body: number; checkins: number; cardio: number };

export function countOf(s: Snapshot): BackupCounts {
    return { sessions: s.sessions.length, templates: s.templates.length, body: s.body.length, checkins: s.checkins.length, cardio: s.cardio.length };
}

/* The nutrition slice is passed in rather than read here: the shell owns the
   envelope, the nutrition store owns its rows. */
export type BackupNutritionSlice = {
    foodEntries?: unknown[];
    savedMeals?: unknown[];
    foods?: unknown[];
    /** The nutrition settings block as the nutrition store exports it. It rides
     *  inside `settings` because that is where the importer reads it from, and
     *  the workout fields next to it are passed through untouched. */
    settings?: Record<string, unknown>;
};

export function makeBackup(s: Snapshot, nutrition: BackupNutritionSlice = {}): string {
    return JSON.stringify({
        app: BACKUP_APP,
        version: BACKUP_VERSION,
        exportedAt: new Date().toISOString(),
        data: {
            /* The nutrition slice carries its own `{ nutrition: ... }` block and
               is spread in beside the workout fields, never over them: the two
               stores own different keys. */
            settings: nutrition.settings ? { ...s.settings, ...nutrition.settings } : s.settings,
            sessions: s.sessions, templates: s.templates,
            body: s.body, checkins: s.checkins, cardio: s.cardio, active: s.active,
            foodEntries: nutrition.foodEntries ?? [], savedMeals: nutrition.savedMeals ?? [], foods: nutrition.foods ?? [],
        },
    }, null, 1);
}

export type WorkoutRefusal = { path: string; reason: string };

/** One record the workout half will not store, and why. The nutrition half has
 *  refused records field by field since the P1 finding; this brings the workout
 *  half to the same standard instead of silently dropping what it cannot read. */
export type ParseResult =
    | { ok: true; snapshot: Snapshot; version: number }
    | { ok: false; error: string; detail?: string; refusals?: WorkoutRefusal[] };

function isRecordValue(v: unknown): v is Record<string, unknown> {
    return !!v && typeof v === 'object' && !Array.isArray(v);
}

/** Field-by-field check of the workout payload. Anything this build cannot read
 *  refuses the whole file, so a restore never half-lands. */
export function validateWorkoutData(data: Record<string, unknown>): WorkoutRefusal[] {
    const refusals: WorkoutRefusal[] = [];
    const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v);
    const text = (v: unknown) => typeof v === 'string' && v.length > 0;
    const day = (v: unknown) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
    const rows = (key: string): unknown[] => {
        const v = data[key];
        if (v === undefined) return [];
        if (!Array.isArray(v)) { refusals.push({ path: key, reason: 'expected a list' }); return []; }
        return v;
    };

    if (data.settings !== undefined && !isRecordValue(data.settings)) {
        refusals.push({ path: 'settings', reason: 'expected an object' });
    }
    if (isRecordValue(data.settings)) {
        const s = data.settings;
        if (s.lang !== undefined && s.lang !== 'ar' && s.lang !== 'en') refusals.push({ path: 'settings.lang', reason: 'not a language this app reads' });
        if (s.unit !== undefined && s.unit !== 'kg' && s.unit !== 'lb') refusals.push({ path: 'settings.unit', reason: 'not a unit this app reads' });
        if (s.theme !== undefined && !['system', 'light', 'dark'].includes(String(s.theme))) refusals.push({ path: 'settings.theme', reason: 'not a theme this app reads' });
        for (const key of ['defaultRest', 'activeSet', 'barStep', 'timeMin', 'defaultWeight', 'defaultReps'] as const) {
            if (s[key] !== undefined && !num(s[key])) refusals.push({ path: `settings.${key}`, reason: 'expected a number' });
        }
        if (s.measureSetTime !== undefined && typeof s.measureSetTime !== 'boolean') {
            refusals.push({ path: 'settings.measureSetTime', reason: 'expected true or false' });
        }
        if (s.onboarded !== undefined && typeof s.onboarded !== 'boolean') refusals.push({ path: 'settings.onboarded', reason: 'expected true or false' });
        if (s.equipment !== undefined && !Array.isArray(s.equipment)) refusals.push({ path: 'settings.equipment', reason: 'expected a list' });
    }

    rows('sessions').forEach((raw, i) => {
        if (!isRecordValue(raw)) { refusals.push({ path: `sessions[${i}]`, reason: 'expected an object' }); return; }
        if (!text(raw.id)) refusals.push({ path: `sessions[${i}].id`, reason: 'missing id' });
        if (!num(raw.at)) refusals.push({ path: `sessions[${i}].at`, reason: 'missing the time it was trained' });
        if (!Array.isArray(raw.entries)) { refusals.push({ path: `sessions[${i}].entries`, reason: 'expected a list' }); return; }
        raw.entries.forEach((entry, j) => {
            if (!isRecordValue(entry) || !text(entry.exId) || !Array.isArray(entry.sets)) {
                refusals.push({ path: `sessions[${i}].entries[${j}]`, reason: 'expected an exercise with sets' });
                return;
            }
            entry.sets.forEach((set, k) => {
                /* SetLog: reps and weight are the two numbers every set carries. */
                if (!isRecordValue(set) || !num(set.reps) || !num(set.weight)) {
                    refusals.push({ path: `sessions[${i}].entries[${j}].sets[${k}]`, reason: 'expected a weight and reps' });
                }
            });
        });
    });

    rows('templates').forEach((raw, i) => {
        if (!isRecordValue(raw) || !text(raw.id) || !Array.isArray(raw.entries)) {
            refusals.push({ path: `templates[${i}]`, reason: 'expected a template with entries' });
        }
    });

    rows('cardio').forEach((raw, i) => {
        if (!isRecordValue(raw) || !text(raw.id)) refusals.push({ path: `cardio[${i}]`, reason: 'expected a cardio entry with an id' });
    });

    rows('body').forEach((raw, i) => {
        if (!isRecordValue(raw) || !day(raw.d)) refusals.push({ path: `body[${i}]`, reason: 'expected a measurement with a date' });
    });

    rows('checkins').forEach((raw, i) => {
        if (!isRecordValue(raw) || !day(raw.d)) refusals.push({ path: `checkins[${i}]`, reason: 'expected a check-in with a date' });
    });

    if (data.active !== undefined && data.active !== null) {
        if (!isRecordValue(data.active) || !isRecordValue(data.active.session) || !Array.isArray((data.active.session as Record<string, unknown>).entries)) {
            refusals.push({ path: 'active', reason: 'expected an open session with entries' });
        }
    }

    return refusals;
}

/** Validates a backup before anything is written. Accepts this app's file and the older flat export. */
export function parseBackup(text: string): ParseResult {
    let raw: unknown;
    try {
        raw = JSON.parse(text);
    } catch {
        return { ok: false, error: 'json' };
    }
    if (!raw || typeof raw !== 'object') return { ok: false, error: 'shape' };
    const obj = raw as Record<string, unknown>;
    const version = typeof obj.version === 'number' ? obj.version : 1;
    const data = (obj.data && typeof obj.data === 'object' ? obj.data : obj) as Record<string, unknown>;
    const hasAny = ['sessions', 'templates', 'body', 'checkins', 'cardio', 'settings'].some((k) => k in data);
    if (!hasAny) return { ok: false, error: 'shape' };
    if ('sessions' in data && !Array.isArray(data.sessions)) return { ok: false, error: 'sessions' };
    if (version > BACKUP_VERSION) return { ok: false, error: 'newer' };
    /* Both payload versions are checked before either half is written: the
       nutrition version is read by the nutrition store before it writes anything,
       and this is the workout half's own check. */
    const refusals = validateWorkoutData(data);
    if (refusals.length) {
        return {
            ok: false,
            error: 'invalid',
            detail: `${refusals[0].path}: ${refusals[0].reason}`,
            refusals,
        };
    }
    const snapshot = normalizeSnapshot({
        settings: data.settings, sessions: data.sessions, templates: data.templates,
        body: data.body, checkins: data.checkins, cardio: data.cardio, active: data.active,
        updatedAt: Date.now(),
    });
    return { ok: true, snapshot, version };
}

/* What a merge added. The nutrition counts come from the nutrition store's own
   import, which runs in the same operation, so the user sees one summary. */
export type MergeSummary = {
    sessions: number; templates: number; body: number; checkins: number; cardio: number;
    foodEntries: number; savedMeals: number; typedFoods: number;
    skippedEntries: number; skippedMeals: number; skippedFoods: number;
};

/* Restore and merge are two different operations (see features/nutrition/contracts/backup.ts):
   restore replaces the log, the settings (including the calorie target) and the open
   session, and is only allowed on a device with nothing to lose. Merge adds history
   and always keeps the settings of the device it runs on. */
export type ImportMode = 'restore' | 'merge';

export function restoreSnapshot(incoming: Snapshot): Snapshot {
    return normalizeSnapshot({ ...incoming, updatedAt: Date.now() });
}

/** Union by stable id (sessions, templates, cardio) or by date (body, checkins). Never replaces. */
export function mergeSnapshot(current: Snapshot, incoming: Snapshot): { next: Snapshot; added: MergeSummary } {
    const sessionIds = new Set(current.sessions.map((s) => s.id));
    const templateIds = new Set(current.templates.map((t) => t.id));
    const cardioIds = new Set(current.cardio.map((c) => c.id));
    const bodyDates = new Set(current.body.map((b) => b.d));
    const checkDates = new Set(current.checkins.map((c) => c.d));
    const newSessions = incoming.sessions.filter((s) => !sessionIds.has(s.id));
    const newTemplates = incoming.templates.filter((t) => !templateIds.has(t.id));
    const newCardio = incoming.cardio.filter((c) => !cardioIds.has(c.id));
    const newBody = incoming.body.filter((b) => !bodyDates.has(b.d));
    const newCheckins = incoming.checkins.filter((c) => !checkDates.has(c.d));
    const next: Snapshot = {
        settings: { ...current.settings },
        sessions: [...current.sessions, ...newSessions].sort((a, b) => b.at - a.at),
        templates: [...current.templates, ...newTemplates],
        body: [...current.body, ...newBody].sort((a, b) => b.d.localeCompare(a.d)),
        checkins: [...current.checkins, ...newCheckins].sort((a, b) => b.d.localeCompare(a.d)),
        cardio: [...current.cardio, ...newCardio].sort((a, b) => b.at - a.at),
        active: current.active,
        updatedAt: Date.now(),
    };
    return {
        next,
        added: {
            sessions: newSessions.length, templates: newTemplates.length, body: newBody.length,
            checkins: newCheckins.length, cardio: newCardio.length,
            foodEntries: 0, savedMeals: 0, typedFoods: 0,
            skippedEntries: 0, skippedMeals: 0, skippedFoods: 0,
        },
    };
}

/** One-time read of the previous build's mirrored localStorage keys. */
export function migrateLegacy(): Snapshot | null {
    try {
        const w = window as unknown as { localStorage?: Storage };
        const ls = w.localStorage;
        if (!ls) return null;
        const get = (k: string) => {
            const raw = ls.getItem(k);
            if (!raw) return null;
            try { return JSON.parse(raw); } catch { return null; }
        };
        const chunks = [0, 1, 2, 3].map((i) => get(`load.v1.s${i}`)).filter(Array.isArray) as Session[][];
        const sessions = chunks.flat();
        const settings = get('load.v1.settings');
        const templates = get('load.v1.templates');
        const body = get('load.v1.body');
        const checkins = get('load.v1.checkins');
        const cardio = get('load.v1.cardio');
        const active = get('load.v1.active');
        if (!sessions.length && !settings) return null;
        return normalizeSnapshot({ settings, sessions, templates, body, checkins, cardio, active, updatedAt: Date.now() });
    } catch {
        return null;
    }
}
