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
 *
 * Where the account comes from: the store builds the config once, from the
 * session, and publishes it (sync/config.ts). This module never reads storage for
 * it. That is the fix for a defect worth naming: it used to read a legacy key that
 * only the tests wrote, so in a real signed-in session it built no client and the
 * food outbox had no drain. A device with no session has no config here, so food
 * sync does not run - and a meal logged on such a device is written alone, under
 * no owner, exactly as it was before any of this existed.
 */
import type { SyncConfig } from './sync/app';
import { currentSyncConfig, onSyncConfig } from './sync/config';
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
/* Which account's turn it is. A pass that started under the previous one is dropped
   when it answers, so a meal pulled for one account cannot land on the next. */
let generation = 0;
let last: FoodOutcome | null = null;
/* The config the store handed over. Null until it does, and null again if it
   takes it away: no config is a real state, not something to fall back from. */
let config: SyncConfig | null = null;

/** The account this device is signed in as, or null when it is not set up to sync. */
export function foodSyncOwner(): string | null {
    return config?.userId ?? null;
}

/** What the last pass did, for the screens that want to say something about it. */
export function lastFoodSync(): FoodOutcome | null {
    return last;
}

/**
 * The retry a screen offers after a refusal: every operation the server refused
 * goes back in the queue with its own op id, and a pass runs at once. Safe to
 * press twice - an operation the server did take answers `duplicate`.
 */
export function retryFoodSync(): void {
    const food = clientFor();
    if (!food) return;
    void food
        .retryFailed()
        .then(() => kickFoodSync())
        .catch((err) => {
            /* The pass that follows says what the server answered; nothing to add here. */
            if (typeof console !== 'undefined') console.warn('[food sync] the retry did not run:', err);
        });
}

function sameAccount(a: SyncConfig, b: SyncConfig): boolean {
    return a.url === b.url && a.token === b.token && a.userId === b.userId;
}

function clientFor(): FoodSync | null {
    const cfg = config;
    if (!cfg) return null;
    if (!client || !sameAccount(client.config, cfg)) {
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
    const mine = generation;
    running = true;
    food.syncNow()
        .then((out) => {
            if (mine !== generation) return;
            last = out;
            if (out.entries || out.removed || out.targets || out.targetChanged) notify();
        })
        .catch((err) => {
            /* A pass for an account that is no longer signed in says nothing: the
               outbox it could not reach belongs to someone else now. */
            if (mine !== generation) return;
            /* Nothing to say here: the operation stays in the outbox with the
               reason, and the next pass tries again. */
            last = {
                pushed: 0, pending: 0, failed: 0, unreachable: true,
                auth: 'ok', transient: true,
                error: err instanceof Error ? err.message : String(err),
                entries: 0, removed: 0, targets: 0, refused: [], targetChanged: false, skipped: null,
            };
        })
        .finally(() => {
            running = false;
            /* The pass that just ended belonged to the previous account, and its
               own kick was dropped while it ran: start the new account's pass now. */
            if (mine !== generation && config) kickFoodSync();
        });
}

/** Take the config the store built. Another account or another server is another
 *  queue, so the client is dropped and built again on the next pass rather than
 *  carrying one account's outbox into another's. */
function adopt(next: SyncConfig | null): void {
    if (config && next && sameAccount(config, next)) {
        config = next;
        return;
    }
    config = next;
    const previous = client;
    client = null;
    last = null;
    generation += 1;
    if (previous) void previous.close();
    if (next) kickFoodSync();
}

/** Starts the loop once, when the nutrition feature is on screen. It waits for
 *  the store's config if that has not arrived yet, and starts the moment it does. */
export function startFoodSync(): void {
    if (typeof window === 'undefined' || started) return;
    started = true;
    onSyncConfig(adopt);
    adopt(currentSyncConfig());
    window.addEventListener('online', () => kickFoodSync());
    window.setInterval(() => {
        if (document.visibilityState === 'visible') kickFoodSync();
    }, POLL_MS);
}
