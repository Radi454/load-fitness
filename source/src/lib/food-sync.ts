/* Keeping the food log in step with the account, from the app's side.
 *
 * The nutrition store writes the operation; this module is what sends it. It
 * runs on the same three triggers the workout sync uses - the app starting, the
 * device coming back online, and a visible tab checking every few seconds - plus
 * one of its own: a food write kicks it immediately, so a meal logged with a
 * connection goes up without waiting for the next tick.
 *
 * One pass at a time: a kick that arrives while a pass is running is dropped, not
 * queued, because the running pass reads the outbox again at its end anyway.
 */
import { readSyncConfig } from './sync/app';
import type { SyncConfig } from './sync/app';
import { FoodSync } from './sync/food';
import type { FoodOutcome } from './sync/food';

/** Fired when a pass changed what is on this device, so open screens re-read. */
export const FOOD_SYNC_EVENT = 'load:food-synced';

/* A placeholder, like the workout loop's: the screens lane owns the real policy
   (backoff, what the person is told, a manual retry). */
const POLL_MS = 5000;

let client: FoodSync | null = null;
let running = false;
let started = false;
let last: FoodOutcome | null = null;

function config(): SyncConfig | null {
    try {
        return readSyncConfig(typeof window === 'undefined' ? null : window.localStorage);
    } catch {
        return null;
    }
}

/** The account this device is signed in as, or null when it is not set up to sync. */
export function foodSyncOwner(): string | null {
    return config()?.userId ?? null;
}

/** What the last pass did, for the screens that want to say something about it. */
export function lastFoodSync(): FoodOutcome | null {
    return last;
}

function clientFor(): FoodSync | null {
    const cfg = config();
    if (!cfg) return null;
    if (
        !client ||
        client.config.userId !== cfg.userId ||
        client.config.url !== cfg.url ||
        client.config.token !== cfg.token
    ) {
        client = new FoodSync(cfg, { indexedDB: window.indexedDB, keyRange: window.IDBKeyRange });
    }
    return client;
}

function notify(): void {
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(FOOD_SYNC_EVENT));
}

/** Send what is waiting and take what is new. Fire and forget: the write that
 *  queued the operation already resolved, and it is on the device either way. */
export function kickFoodSync(): void {
    const food = clientFor();
    if (!food || running) return;
    running = true;
    food.syncNow()
        .then((out) => {
            last = out;
            if (out.entries || out.removed || out.targets || out.targetChanged) notify();
        })
        .catch((err) => {
            /* Nothing to say here: the operation stays in the outbox with the
               reason, and the next pass tries again. */
            last = {
                pushed: 0, pending: 0, unreachable: true,
                error: err instanceof Error ? err.message : String(err),
                entries: 0, removed: 0, targets: 0, refused: [], targetChanged: false, skipped: null,
            };
        })
        .finally(() => { running = false; });
}

/** Starts the loop once, when the nutrition feature is on screen. */
export function startFoodSync(): void {
    if (started || typeof window === 'undefined') return;
    started = true;
    kickFoodSync();
    window.addEventListener('online', () => kickFoodSync());
    window.setInterval(() => {
        if (document.visibilityState === 'visible') kickFoodSync();
    }, POLL_MS);
}
