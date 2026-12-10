import type { Page } from '@playwright/test';

/* Watches the device writes from inside the page, so a test can wait for real
 * quiescence instead of sleeping. Nothing here uses a fixed delay: the test
 * advances Playwright's fake clock to release the app's debounce, then waits
 * until no IndexedDB open or put is in flight.
 *
 *   opens   IndexedDB opens of the app database still in flight
 *   puts    snapshot puts still in flight
 *   started puts issued so far
 *   settled puts that finished, successful or not
 *   failed  puts that failed
 *   failNext the next N puts are refused, to exercise the write-failure path
 */

export type WriteProbe = {
  opens: number;
  puts: number;
  started: number;
  settled: number;
  failed: number;
  failNext: number;
  maxConcurrent: number;
};

const PROBE = '__loadWriteProbe';

export async function installWriteProbe(page: Page, dbName = 'load-db', store = 'state'): Promise<void> {
  await page.addInitScript(({ dbName: name, store: storeName, key }) => {
    const probe = { opens: 0, puts: 0, started: 0, settled: 0, failed: 0, failNext: 0, maxConcurrent: 0 };
    (window as unknown as Record<string, unknown>)[key] = probe;

    const open = IDBFactory.prototype.open;
    IDBFactory.prototype.open = function (this: IDBFactory, db: string, version?: number) {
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
      if (probe.failNext > 0) {
        probe.failNext -= 1;
        tx.abort();
        throw new DOMException('forced write failure', 'InvalidStateError');
      }
      return (put as (...a: unknown[]) => IDBRequest).apply(this, args);
    };
  }, { dbName, store, key: PROBE });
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
    if (probe.opens === 0 && probe.puts === 0) return probe;
  }
  throw new Error('device writes never settled');
}

export async function refuseNextWrite(page: Page, count = 1): Promise<void> {
  await page.evaluate(({ key, count: n }) => {
    (window as unknown as Record<string, { failNext: number }>)[key].failNext = n;
  }, { key: PROBE, count });
}
