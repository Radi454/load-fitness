/* Dev-only helpers (marker: load-devtools).

   Nothing in this file ships. Every call site is wrapped in `if (__DEV__)`,
   which the bundler replaces with `false` for the production build, and
   scripts/build.mjs fails the build if this marker reaches assets/app.*.js.

   Why it lives in its own module: the production build must not contain a code
   path that wipes or rewrites the user's log from a URL parameter. Keeping the
   whole thing behind one compile-time flag means the code is gone from the
   bundle, not merely unreachable. */
import { EXERCISES, EX_BY_ID } from '../data/exercises';
import { metaOf, needsMet } from '../data/extra';
import { buildDraft, estimateMinutes, fitToMinutes, nextDraft, prepareDay } from './plan';
import { sampleData } from './sample';
import type { DB } from './store';
import type { Lang, Settings, ThemeMode } from './types';

/* A string that exists only while this module is in the bundle. scripts/build.mjs
   and the e2e bundle check look for it: if it is there, dev-only code shipped. */
export const DEV_CANARY = 'load-devtools';

/* ?lang=ar|en, ?theme=dark|light|system, ?dev=1&onboarded=1,
   ?dev=1&fresh=1 (erase training), ?dev=1&seed=1 (sample history).
   Local development and the automated UI tests only. */
export function applyDevParams(db: DB): void {
    const q = new URLSearchParams(window.location.search);
    const l = q.get('lang');
    const th = q.get('theme');
    const dev = q.get('dev') === '1';
    const patch: Partial<Settings> = {};
    if (l === 'ar' || l === 'en') patch.lang = l as Lang;
    if (th === 'dark' || th === 'light' || th === 'system') patch.theme = th as ThemeMode;
    if (dev && q.get('onboarded') === '1' && !db.settings.onboarded) patch.onboarded = true;
    if (Object.keys(patch).length) db.patchSettings(patch);
    if (!dev) return;
    if (q.get('fresh') === '1') {
        db.clearTraining();
        db.patchSettings({ onboarded: false });
        return;
    }
    if (q.get('seed') === '1' && !db.sessions.length) {
        const s = sampleData();
        db.replaceAll({ sessions: s.sessions, body: s.body, checkins: s.checkins, cardio: s.cardio });
    }
}

/* ?dev=1&onboarded=1 keeps the setup sheet closed in tests. */
export function devSkipsOnboarding(): boolean {
    const q = new URLSearchParams(window.location.search);
    return q.get('dev') === '1' && q.get('onboarded') === '1';
}

/* window.__load: the hooks the automated UI test reads equipment needs and time
   estimates through, so the test checks the same code the screens use. */
export function installDevHooks(): void {
    (window as unknown as { __load: unknown }).__load = {
        canary: DEV_CANARY,
        needs: (id: string) => {
            const ex = EX_BY_ID[id];
            return ex ? metaOf(ex).needs : null;
        },
        ok: (id: string, owned: string[]) => {
            const ex = EX_BY_ID[id];
            return ex ? needsMet(metaOf(ex).needs, owned as never) : false;
        },
        ids: () => EXERCISES.map((e) => e.id),
        names: () => EXERCISES.map((e) => [e.id, e.name.ar, e.name.en]),
        estimate: estimateMinutes,
        prepareDay,
        fitToMinutes,
        buildDraft,
        nextDraft,
    };
}
