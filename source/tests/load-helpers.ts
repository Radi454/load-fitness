import type { Page } from '@playwright/test';
import { DB_SUFFIX as FEATURES_DB_SUFFIX } from '../src/lib/features';

/* Shared helpers for the LOAD review tests.
 *
 * The app keeps one snapshot in IndexedDB: database `load-db` (plus the build's
 * storage suffix), object store `state`, key `snapshot` (source/src/lib/storage.ts). The tests seed that record directly so
 * they never depend on the app's own development hooks (the thing under test) and
 * never depend on the UI language stored in the profile.
 *
 * THE RULE FOR EVERY SPEC THAT WRITES. After a tap that writes, wait on the value
 * that changes, never on the tap returning and never on a different signal that
 * happens to move first. Two reds in one night came from breaking this: a day
 * total read at the instant of the save instead of polled until it reached 700,
 * and a stored count read immediately after a reload while the device write was
 * still debounced, so the assertion raced the write. Use expect.poll on the real
 * readout, and if a wait feels necessary, ask what value is actually being written
 * and wait on that one.
 */

/* The names the build under test actually uses. Production leaves them alone;
   the preview build carries a suffix from its own build step (`npm run
   build:preview`), and the suite is told which flavour it is pointed at through
   LOAD_DB_SUFFIX, the same value that step put in the bundle. Neither comes from
   an edited tree: the source always says what production says. */
export const DB_SUFFIX = process.env.LOAD_DB_SUFFIX ?? FEATURES_DB_SUFFIX;
export const DB_NAME = 'load-db' + DB_SUFFIX;
export const NUTRITION_DB_NAME = 'load-nutrition' + DB_SUFFIX;
export const DB_STORE = 'state';

/** The workout database the build under test actually uses.
 *
 *  The name is looked up in the page, longest name first, so the suite follows
 *  whichever build it is pointed at instead of pinning the name of the tree it
 *  was built from. A fresh profile has no database yet, so it falls back to the
 *  name this source tree builds. */
export async function resolveDbName(page: Page, prefix = 'load-db', fallback = DB_NAME): Promise<string> {
  return page.evaluate(
    async ({ prefix, fallback }) => {
      const list = indexedDB.databases ? await indexedDB.databases() : [];
      const names = list.map((d) => d.name || '').filter((n) => n.indexOf(prefix) === 0);
      /* The name this run asked for wins when it is there. Choosing the longest
         match instead meant a preview and the live site on one origin (both under
         radi454.github.io) resolved to the preview database even while the live
         page was being judged: the live half of the isolation test then read the
         preview's own data and could not fail for the reason it exists. */
      if (names.includes(fallback)) return fallback;
      return names[0] || fallback;
    },
    { prefix, fallback },
  );
}
export const DB_KEY = 'snapshot';

export const DEFAULT_SETTINGS = {
  lang: 'en',
  theme: 'system',
  unit: 'kg',
  defaultRest: 120,
  activeSet: 40,
  sound: false, // keep headless runs silent
  vibrate: false,
  barStep: 2.5,
  equipment: ['barbell', 'dumbbell', 'bench', 'machine', 'cable', 'pullup-bar', 'kettlebell', 'band', 'bodyweight'],
  place: 'gym',
  timeMin: 45,
  level: 'beginner',
  onboarded: true,
  planId: null as string | null,
  planDay: 0,
  planCycle: 1,
};

type Settings = typeof DEFAULT_SETTINGS;

export type SetLog = { reps: number; weight: number; rir: number; at: number; done: boolean; kind: 'warmup' | 'work' };
export type SessionEntry = { exId: string; sets: SetLog[]; target: [number, number]; rest: number; active: number };
export type Session = { id: string; at: number; end?: number; name: string; entries: SessionEntry[]; planId?: string; planDay?: number };
export type Active = {
  session: Session;
  ex: number;
  set: number;
  phase: 'work' | 'rest' | 'ready';
  endsAt: number | null;
  pausedLeft: number | null;
  startedAt: number;
};

export type Snapshot = {
  settings: Settings;
  sessions: Session[];
  templates: unknown[];
  body: unknown[];
  checkins: unknown[];
  cardio: unknown[];
  active: Active | null;
  updatedAt: number;
};

export function emptySnapshot(overrides: Partial<Snapshot> = {}): Snapshot {
  return {
    settings: { ...DEFAULT_SETTINGS },
    sessions: [],
    templates: [],
    body: [],
    checkins: [],
    cardio: [],
    active: null,
    updatedAt: Date.now(),
    ...overrides,
  };
}

const workSet = (reps: number, weight: number, done = true): SetLog => ({
  reps,
  weight,
  rir: 2,
  at: done ? Date.now() - 3600_000 : 0,
  done,
  kind: 'work',
});

export function finishedSession(id = 'fixture-finished'): Session {
  return {
    id,
    at: Date.now() - 86_400_000,
    end: Date.now() - 86_400_000 + 2_700_000,
    name: 'Fixture session',
    entries: [
      { exId: 'bench-press', target: [8, 10], rest: 120, active: 40, sets: [workSet(8, 60), workSet(8, 60), workSet(8, 62.5)] },
      { exId: 'barbell-row', target: [8, 10], rest: 120, active: 40, sets: [workSet(10, 50), workSet(10, 50)] },
    ],
  };
}

/** A session in progress: first set logged, the app sits on the second set. */
export function runningSession(id = 'fixture-running'): Active {
  const session: Session = {
    id,
    at: Date.now() - 600_000,
    name: 'Fixture running',
    entries: [
      { exId: 'bench-press', target: [8, 10], rest: 120, active: 40, sets: [workSet(8, 60), workSet(8, 0, false), workSet(8, 0, false)] },
      { exId: 'barbell-row', target: [8, 10], rest: 120, active: 40, sets: [workSet(10, 0, false), workSet(10, 0, false)] },
    ],
  };
  return { session, ex: 0, set: 1, phase: 'ready', endsAt: null, pausedLeft: null, startedAt: Date.now() - 600_000 };
}

/** Waits until the app has hydrated its store (the boot screen is gone). */
export async function appReady(page: Page): Promise<void> {
  await page.waitForFunction(
    () => !!document.querySelector('.ld-app') && !document.querySelector('.ld-boot'),
    undefined,
    { timeout: 30_000 },
  );
}

export async function writeSnapshot(page: Page, snap: Snapshot, dbName = DB_NAME): Promise<void> {
  await page.evaluate(
    async ({ dbName, store, key, snapshot }) => {
      const db: IDBDatabase = await new Promise((resolve, reject) => {
        const req = indexedDB.open(dbName, 1);
        req.onupgradeneeded = () => {
          const d = req.result;
          if (!d.objectStoreNames.contains(store)) d.createObjectStore(store);
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(store, 'readwrite');
        tx.objectStore(store).put(snapshot, key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      });
      db.close();
    },
    { dbName: await resolveDbName(page, 'load-db', dbName), store: DB_STORE, key: DB_KEY, snapshot: snap },
  );
}

export async function readSnapshot(page: Page, dbName = DB_NAME): Promise<Snapshot | null> {
  return page.evaluate(
    async ({ dbName, store, key }) => {
      const db: IDBDatabase = await new Promise((resolve, reject) => {
        const req = indexedDB.open(dbName, 1);
        req.onupgradeneeded = () => {
          const d = req.result;
          if (!d.objectStoreNames.contains(store)) d.createObjectStore(store);
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      const value = await new Promise<unknown>((resolve, reject) => {
        const tx = db.transaction(store, 'readonly');
        const req = tx.objectStore(store).get(key);
        req.onsuccess = () => resolve(req.result ?? null);
        req.onerror = () => reject(req.error);
      });
      db.close();
      return value as Snapshot | null;
    },
    { dbName: await resolveDbName(page, 'load-db', dbName), store: DB_STORE, key: DB_KEY },
  );
}

/** Loads the app once, writes the fixture into device storage, then reloads onto it. */
export async function seed(page: Page, snap: Snapshot, dbName = DB_NAME): Promise<void> {
  await page.goto('./');
  await appReady(page);
  /* The app debounces its own device writes by 250 ms after boot. Let that
     write land first, or it can land after the fixture and replace it. */
  await page.waitForTimeout(800);
  await writeSnapshot(page, snap, dbName);
  await page.reload();
  await appReady(page);
}

/** A comparable view of the parts of the snapshot a URL must never change. */
export function digest(snap: Snapshot | null) {
  if (!snap) return null;
  return {
    sessions: snap.sessions.map((s) => s.id).sort(),
    active: snap.active ? { id: snap.active.session.id, ex: snap.active.ex, set: snap.active.set } : null,
    onboarded: snap.settings.onboarded,
    lang: snap.settings.lang,
    theme: snap.settings.theme,
    unit: snap.settings.unit,
    planId: snap.settings.planId,
    planDay: snap.settings.planDay,
  };
}

/** The app debounces device writes by 250 ms; give a URL-triggered write time to land. */
export async function settle(page: Page): Promise<void> {
  await page.waitForTimeout(1_500);
}

/* Screenshots, where the runner can actually write them.
 *
 * A path under /downloads is a path on one machine: on CI it does not exist, and a
 * spec that writes there fails with ENOENT even when the screen is right. Playwright
 * gives every run a writable output directory, so the shots go there, and
 * LOAD_SHOTS_DIR overrides it when a person wants them somewhere they can open. */
export async function shot(page: Page, name: string): Promise<void> {
  const { mkdir } = await import('node:fs/promises');
  const path = await import('node:path');
  const dir = process.env.LOAD_SHOTS_DIR || path.join('test-results', 'shots');
  await mkdir(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `${name}.png`) });
}
