/* The page's side of the offline cache.
 *
 * Three jobs, all of them about never letting the screen lie about what it is:
 *   - register the worker that keeps the app shell and the catalog on the device
 *     (src/sw/service-worker.ts does the keeping; this file only starts it);
 *   - say out loud when the page is a saved copy, because the network was slow or
 *     the host answered with an error, and keep asking the network until the real
 *     build is in hand (the worker marks such a page with `data-load-shell="cache"`);
 *   - land a new build without stranding anyone: a new worker installs and takes
 *     over at once, this file notices the page is now running older code than the
 *     cache holds, and offers one tap to reload into it.
 *
 * Nothing here is required for the app to work. A browser with no service worker
 * support, a private window that refuses one, a hosted preview inside a frame:
 * each of those skips the worker and runs the app exactly as before.
 */

import { useEffect, useState } from 'react';
import { buildIdOf, parseShellAssets } from './policy';

/* 'idle': the page is what the network served. 'stale': it came from the cache.
   'ready': a newer build is stored and waiting for a tap. */
export type UpdateState = 'idle' | 'stale' | 'ready';

const SW_PATH = 'sw.js';

/* A page can stay open for a whole training week. When it comes back to the
   front, look for a new build at most this often. */
const UPDATE_CHECK_MS = 30 * 60 * 1000;

/* How long a refresh may take before the page asks again. The worker's own fetch
   has no deadline: this is the page giving up on that attempt, not on the app. */
const REFRESH_TIMEOUT_MS = 20000;
const REFRESH_RETRY_MS = 5000;
const REFRESH_ATTEMPTS = 12;

const listeners = new Set<(next: UpdateState) => void>();
let state: UpdateState = servedFromCache() ? 'stale' : 'idle';
let lastCheck = 0;

function servedFromCache(): boolean {
    try {
        return document.documentElement.dataset.loadShell === 'cache';
    } catch {
        return false;
    }
}

function publish(next: UpdateState) {
    if (state === next) return;
    state = next;
    for (const listener of listeners) listener(next);
}

export function offlineUpdateState(): UpdateState {
    return state;
}

export function subscribeOfflineUpdate(listener: (next: UpdateState) => void): () => void {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
}

/** 'stale' for a saved copy, 'ready' once a new build waits for a tap. */
export function useOfflineUpdate(): UpdateState {
    const [value, setValue] = useState<UpdateState>(state);
    useEffect(() => subscribeOfflineUpdate(setValue), []);
    return value;
}

function ask(message: unknown, timeoutMs: number): Promise<{ changed?: boolean; error?: string } | null> {
    const controller = typeof navigator !== 'undefined' && navigator.serviceWorker
        ? navigator.serviceWorker.controller
        : null;
    if (!controller) return Promise.resolve(null);
    return new Promise((resolve) => {
        const channel = new MessageChannel();
        const timer = setTimeout(() => resolve(null), timeoutMs);
        channel.port1.onmessage = (event) => {
            clearTimeout(timer);
            resolve(event.data && typeof event.data === 'object' ? event.data : null);
        };
        controller.postMessage(message, [channel.port2]);
    });
}

/** A saved copy of the page: ask the worker to look at the network now, and
 *  reload into what is deployed as soon as it is in hand. If the saved copy turns
 *  out to be the build that is deployed, there is nothing stale and the notice
 *  goes away. */
export function retryStaleShell(): void {
    let attempts = 0;
    const attempt = async () => {
        attempts += 1;
        const answer = await ask({ type: 'LOAD_REFRESH_SHELL' }, REFRESH_TIMEOUT_MS);
        if (answer && answer.changed) {
            window.location.reload();
            return;
        }
        if (answer && !answer.error) {
            publish('idle');
            return;
        }
        if (attempts < REFRESH_ATTEMPTS) setTimeout(attempt, REFRESH_RETRY_MS);
    };
    setTimeout(attempt, 1500);
}

/** Which build this window is running, read from the document it loaded rather
 *  than from the worker. The worker asks before it deletes an older build's
 *  caches, so that a page still on that build is not left asking for files that
 *  were just removed. */
function answerWhichBuild(): void {
    navigator.serviceWorker.addEventListener('message', (event) => {
        const data = event.data as { type?: unknown } | null;
        const port = event.ports && event.ports[0];
        if (!port || !data || data.type !== 'LOAD_WHICH_BUILD') return;
        port.postMessage({
            type: 'LOAD_WHICH_BUILD',
            buildId: buildIdOf(parseShellAssets(document.documentElement.outerHTML)),
        });
    });
}

function watch(reg: ServiceWorkerRegistration) {
    /* A page that arrives with no controller is the first install: the worker
       that takes over then is not an update, and nothing is offered. */
    const hadController = !!navigator.serviceWorker.controller;

    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState !== 'visible') return;
        const now = Date.now();
        if (now - lastCheck < UPDATE_CHECK_MS) return;
        lastCheck = now;
        reg.update().catch(() => { /* offline: try again next time */ });
    });

    navigator.serviceWorker.addEventListener('controllerchange', () => {
        /* A different worker took over. This page is still running the code it
           loaded, so the cache now holds a newer build than the screen shows. */
        if (hadController && state !== 'stale') publish('ready');
    });
}

/** Reload into the build the worker has already stored. */
export function applyOfflineUpdate(): void {
    window.location.reload();
}

/** Start the worker, if this browser and this page may have one. */
export function registerOffline(): void {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    /* The hosted File preview runs the app inside a frame on another site. A
       worker there would belong to that site, not to LOAD. */
    if (window.self !== window.top) return;
    const host = window.location.hostname;
    const secure = window.location.protocol === 'https:'
        || host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
    if (!secure) return;

    lastCheck = Date.now();
    answerWhichBuild();
    /* Ask the worker which build this page is, once, on every start. The answer is
       not needed here: the question is what lets a worker whose install had to defer
       its cleanup (a window was still on the older build) finish the job now that
       this page is the only one, and it is the only trigger a quiet release has. */
    ask({ type: 'LOAD_BUILD' }, REFRESH_TIMEOUT_MS).catch(() => null);
    navigator.serviceWorker.register(new URL(SW_PATH, document.baseURI).href, { scope: './' })
        .then(watch)
        .catch(() => { /* the app runs without offline support; never block it */ });

    /* This page was served from the cache: look for the real one now. */
    if (state === 'stale') retryStaleShell();
}
