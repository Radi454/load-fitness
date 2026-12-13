/* The app's sync settings, in one place.
 *
 * There is exactly one thing that knows which account this device is signed in
 * as, and that is the session the store holds. The store builds the config from
 * it once and publishes it here; the workout loop and the food loop both take it
 * from here. Nothing else reads storage for it.
 *
 * This module exists because of a real defect: the food path went and read a
 * legacy key that only the tests wrote, so in a signed-in session it found no
 * config at all, built no client, and left the food outbox with no drain. Two
 * answers to "which account is this device" is how that happens, and one holder
 * is how it stops happening.
 */
import type { SyncConfig } from './app';

let current: SyncConfig | null = null;
const listeners = new Set<(config: SyncConfig | null) => void>();

function same(a: SyncConfig | null, b: SyncConfig | null): boolean {
    if (!a || !b) return a === b;
    return a.url === b.url && a.token === b.token && a.userId === b.userId
        && a.anonKey === b.anonKey && a.env === b.env && a.tokens === b.tokens;
}

/** Called by the one place that builds the config, and nowhere else. */
export function setSyncConfig(config: SyncConfig | null): void {
    if (same(current, config)) return;
    current = config;
    for (const listener of [...listeners]) listener(current);
}

/** What this device is signed in as, or null when it is not set up to sync. */
export function currentSyncConfig(): SyncConfig | null {
    return current;
}

/** Told when the config appears, changes or goes away. A new subscriber is not
 *  called: it reads currentSyncConfig() itself, so the first value it sees and
 *  the first value it is told about can never disagree. */
export function onSyncConfig(listener: (config: SyncConfig | null) => void): () => void {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
}
