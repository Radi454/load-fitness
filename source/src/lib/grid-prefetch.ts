/* Warm the Info-sheet art for the exercises the plan is about to show.
 *
 * The per-exercise grids are real files, one per panel, about 120 KB each: three
 * per exercise. They are not precached at install - that would put 14 MB of art
 * on every user's first visit to open one sheet - and they are kept from the
 * moment they are fetched, by the worker's cache-first rule for assets. The gap
 * that leaves is the one this file closes: a person standing in a basement gym,
 * opening a planned workout for the first time, with no network.
 *
 * So the exercises on the screen the app opens on are warmed when that screen is
 * shown, not when a sheet is opened: a plan day is eight to ten movements, about
 * a megabyte, and from then on they are offline for good. Everything else in the
 * library stays on demand.
 *
 * Three deliberate properties:
 *   - it never blocks a render: fire and forget, no state, no await in the path;
 *   - it asks the worker first. A fetch made before the worker controls the page
 *     is answered by the browser cache and never reaches the worker's cache, so
 *     it would warm nothing and look like it worked. When there is no worker
 *     (the hosted File preview, an unsupported browser) there is nothing to warm
 *     for offline, so it does nothing at all;
 *   - it reads the list of exercises that have art from the map the grid build
 *     writes, so a tree without grid art (or with art for different exercises)
 *     costs one request and stops, instead of a burst of 404s.
 */

/** Where the grid build puts the panels and the map that names them. */
const PANEL_DIR = './assets/media/grids/panels';
const PANEL_MAP = './assets/media/grids/panels.json';

/** Reading order, as the sheet draws it. */
const STAGES = ['start', 'mid', 'end'] as const;

/** A plan day is eight to ten movements; a session that names more than this is
 *  not a plan and does not deserve a megabyte of warm-up. */
const LIMIT = 14;

type MapState = { ids: Set<string> | null; loading: Promise<Set<string> | null> | null };
const map: MapState = { ids: null, loading: null };

/** The exercises that have an approved grid, asked once per page. */
function exercisesWithArt(): Promise<Set<string> | null> {
    if (map.ids) return Promise.resolve(map.ids);
    if (map.loading) return map.loading;
    map.loading = fetch(PANEL_MAP, { credentials: 'same-origin' })
        .then(async (res) => {
            if (!res.ok) return null;
            const json = await res.json() as { sources?: unknown };
            const sources = json && typeof json === 'object' ? json.sources : null;
            if (!sources || typeof sources !== 'object') return null;
            map.ids = new Set(Object.keys(sources as Record<string, unknown>));
            return map.ids;
        })
        .catch(() => null)
        .finally(() => { map.loading = null; });
    return map.loading;
}

/** The ids this page has already warmed, so a re-render does not re-fetch. */
const warmed = new Set<string>();

/** Resolves true when a service worker is controlling this page. */
async function controlled(): Promise<boolean> {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return false;
    if (navigator.serviceWorker.controller) return true;
    /* The first visit has no controller until the worker installs and claims the
       page. `ready` resolves then; a worker that never installs leaves the
       promise pending, so it is raced against a timeout rather than awaited. */
    const ready = navigator.serviceWorker.ready.then(() => !!navigator.serviceWorker.controller);
    const timeout = new Promise<boolean>((done) => { setTimeout(() => done(false), 10000); });
    return Promise.race([ready, timeout]).catch(() => false);
}

/** Start something after the page has finished loading, and never before: the
 *  warm-up must not share the first screen's connection. The delay is deliberate
 *  rather than a microtask, because a megabyte of art started in the same tick as
 *  the first render shows up in the measurement. */
function afterLoad(work: () => void): void {
    const start = () => { setTimeout(work, 800); };
    if (typeof document === 'undefined') return;
    if (document.readyState === 'complete') start();
    else window.addEventListener('load', start, { once: true });
}

/** Warm the panels for these exercises, if they have art. Safe to call often. */
export function prefetchGridPanels(exIds: string[]): void {
    if (!exIds.length) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    afterLoad(() => { void warm(exIds); });
}

async function warm(exIds: string[]): Promise<void> {
    {
        if (!(await controlled())) return;
        const ids = await exercisesWithArt();
        if (!ids) return;
        const targets = exIds.slice(0, LIMIT).filter((id) => ids.has(id) && !warmed.has(id));
        for (const id of targets) {
            warmed.add(id);
            for (const stage of STAGES) {
                /* The response is not read: the worker stores it before it answers,
                   and the sheet asks for the same URL later. The body is released so
                   a warmed panel does not sit in memory until the tab closes. */
                fetch(`${PANEL_DIR}/${id}-${stage}.png`, { credentials: 'same-origin' })
                    .then((res) => { res.body?.cancel().catch(() => {}); })
                    .catch(() => {});
            }
        }
    }
}
