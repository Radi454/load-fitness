import type { Page } from '@playwright/test';
import { DB_NAME } from './load-helpers';

/* Watches the device writes from inside the page, so a test can wait for real
 * quiescence instead of sleeping, and can catch one write in flight.
 *
 *   opens   IndexedDB opens of the app database still in flight
 *   puts    snapshot puts still in flight
 *   started puts issued so far
 *   settled puts that finished, successful or not
 *   failed  puts that failed
 *   failNext the next N puts are refused, to exercise the write-failure path
 *   failWhen the next put whose snapshot matches this predicate is refused, so a
 *            test refuses the write it means and not whichever put comes first
 *   holdNext the next database open is held, which catches the next write in flight
 *   held    opens still held, waiting to be released or failed
 */

export type WriteProbe = {
  opens: number;
  puts: number;
  started: number;
  settled: number;
  failed: number;
  failNext: number;
  maxConcurrent: number;
  holdNext: number;
  held: number;
  failWhen: ((snapshot: unknown) => boolean) | null;
  /* Keeps failWhen armed after it matches, so every write that carries the state is
     refused rather than only the first one. */
  failWhenSticky: boolean;
  /* Additive, for diagnosis: the phase each put carried, in the order the puts were
     issued, and whether a hold was armed at that moment. Reading it answers "which write
     did my hold catch, and what did the last one carry" without guessing. */
  phases: { phase: string | null; set: number | null; done: number | null; holdNext: number }[];
  /* How many puts were offered to failWhen, and how many it matched. A refusal that never
     fires is either a predicate that never matched or a put that never happened, and this
     tells the two apart. */
  failWhenChecks: number;
  failWhenHits: number;
};

const PROBE = '__loadWriteProbe';
const HELD = '__loadWriteProbeHeld';

/* The default is the name the build under test uses, taken from the same place
 * the rest of the suite takes it: the preview build carries a storage suffix, so
 * a probe pinned to production's name watches a database the app never opens and
 * the write it was meant to stop goes through. */
export async function installWriteProbe(page: Page, dbName = DB_NAME, store = 'state'): Promise<void> {
  await page.addInitScript(({ dbName: name, store: storeName, key, heldKey }) => {
    const probe = {
      opens: 0, puts: 0, started: 0, settled: 0, failed: 0, failNext: 0, maxConcurrent: 0, holdNext: 0, held: 0,
      failWhen: null as ((snapshot: unknown) => boolean) | null,
      failWhenSticky: false,
      phases: [] as { phase: string | null; set: number | null; done: number | null; holdNext: number }[],
      failWhenChecks: 0,
      failWhenHits: 0,
    };
    type Slot = { shim: { result: unknown; onsuccess: (() => void) | null; onerror: (() => void) | null }; real: IDBOpenDBRequest };
    const held: Slot[] = [];
    (window as unknown as Record<string, unknown>)[key] = probe;
    (window as unknown as Record<string, unknown>)[heldKey] = held;

    const open = IDBFactory.prototype.open;
    IDBFactory.prototype.open = function (this: IDBFactory, db: string, version?: number) {
      if (db === name && probe.holdNext > 0) {
        /* Hold this open, so the caller's write is caught between asking for the
           database and writing. The test then releases it or fails it. */
        probe.holdNext -= 1;
        const real = version === undefined ? open.call(this, db) : open.call(this, db, version);
        const shim = { result: null as unknown, onsuccess: null as (() => void) | null, onerror: null as (() => void) | null };
        const slot: any = { shim, real, released: false };
        held.push(slot as any);
        probe.held += 1;
        real.addEventListener('success', () => { shim.result = real.result; if (slot.released) shim.onsuccess?.(); }, { once: true });
        return shim as unknown as IDBOpenDBRequest;
      }
      const req = version === undefined ? open.call(this, db) : open.call(this, db, version);
      if (db === name) {
        probe.opens += 1;
        const done = () => { probe.opens -= 1; };
        req.addEventListener('success', done, { once: true });
        req.addEventListener('error', done, { once: true });
      }
      return req;
    };

    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (this: IDBObjectStore, ...args: unknown[]) {
      if (this.name !== storeName || this.transaction.db.name !== name) {
        return (put as (...a: unknown[]) => IDBRequest).apply(this, args);
      }
      probe.started += 1;
      probe.puts += 1;
      probe.maxConcurrent = Math.max(probe.maxConcurrent, probe.puts);
      let counted = false;
      const settle = (ok: boolean) => {
        if (counted) return;
        counted = true;
        probe.puts -= 1;
        probe.settled += 1;
        if (!ok) probe.failed += 1;
      };
      const tx = this.transaction;
      tx.addEventListener('complete', () => settle(true), { once: true });
      tx.addEventListener('abort', () => settle(false), { once: true });
      tx.addEventListener('error', () => settle(false), { once: true });
      const snap = args[0] as { active?: { phase?: string; set?: number; session?: { entries?: { sets?: { done?: boolean }[] }[] } } } | null;
      if (probe.phases.length < 40) {
        const sets = snap?.active?.session?.entries?.[0]?.sets ?? [];
        probe.phases.push({
          phase: snap?.active?.phase ?? null,
          set: typeof snap?.active?.set === 'number' ? snap.active.set : null,
          done: sets.filter((x) => x.done).length,
          holdNext: probe.holdNext,
        });
      }
      let matches = false;
      if (probe.failWhen) {
        probe.failWhenChecks += 1;
        matches = probe.failWhen(args[0]);
        if (matches) probe.failWhenHits += 1;
      }
      if (probe.failNext > 0 || matches) {
        if (probe.failNext > 0) probe.failNext -= 1;
        else if (!probe.failWhenSticky) probe.failWhen = null;
        tx.abort();
        throw new DOMException('forced write failure', 'InvalidStateError');
      }
      return (put as (...a: unknown[]) => IDBRequest).apply(this, args);
    };
  }, { dbName, store, key: PROBE, heldKey: HELD });
}

export async function readProbe(page: Page): Promise<WriteProbe> {
  return page.evaluate((key) => (window as unknown as Record<string, WriteProbe>)[key], PROBE);
}

/** Lets every queued microtask and already-scheduled task run, without sleeping. */
async function nextTask(page: Page): Promise<void> {
  await page.evaluate(() => new Promise<void>((resolve) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => resolve();
    channel.port2.postMessage(null);
  }));
}

/** Waits until no device write is in flight. Bounded retries, no time constant. */
export async function writesSettled(page: Page): Promise<WriteProbe> {
  for (let attempt = 0; attempt < 400; attempt += 1) {
    await nextTask(page);
    const probe = await readProbe(page);
    if (probe.opens === 0 && probe.puts === 0 && probe.held === 0) return probe;
  }
  throw new Error('device writes never settled');
}

/** Catches the next database open, which holds the next write in flight. */
export async function holdNextWrite(page: Page): Promise<void> {
  await page.evaluate((key) => {
    (window as unknown as Record<string, { holdNext: number }>)[key].holdNext += 1;
  }, PROBE);
}

/** Lets a held write go through. */
export async function releaseHeldWrite(page: Page): Promise<void> {
  await page.evaluate(({ key, heldKey }) => {
    const probe = (window as unknown as Record<string, { held: number }>)[key];
    const held = (window as unknown as Record<string, { shim: { onsuccess: (() => void) | null } }[]>)[heldKey];
    const slot = held.shift();
    if (!slot) throw new Error('nothing is held');
    probe.held -= 1;
    (slot as any).released = true;
    if ((slot as any).shim.result) (slot as any).shim.onsuccess?.();
  }, { key: PROBE, heldKey: HELD });
}

export async function refuseNextWrite(page: Page, count = 1): Promise<void> {
  await page.evaluate(({ key, count: n }) => {
    (window as unknown as Record<string, { failNext: number }>)[key].failNext = n;
  }, { key: PROBE, count });
}

/** Refuses the next write whose snapshot matches, whatever else the queue does. */
export async function refuseWriteCarrying(page: Page, carries: (snapshot: never) => boolean, sticky = false): Promise<void> {
  await page.evaluate(({ key, src, keep }) => {
    const probe = (window as unknown as Record<string, { failWhen: ((s: unknown) => boolean) | null; failWhenSticky: boolean }>)[key];
    /* eslint-disable-next-line no-new-func */
    probe.failWhen = new Function('snap', `return (${src})(snap);`) as (s: unknown) => boolean;
    probe.failWhenSticky = keep;
  }, { key: PROBE, src: carries.toString(), keep: sticky });
}

/** Stops refusing writes. */
export async function clearRefusals(page: Page): Promise<void> {
  await page.evaluate((key) => {
    const probe = (window as unknown as Record<string, { failNext: number; failWhen: ((s: unknown) => boolean) | null; failWhenSticky: boolean }>)[key];
    probe.failNext = 0;
    probe.failWhen = null;
    probe.failWhenSticky = false;
  }, PROBE);
}
