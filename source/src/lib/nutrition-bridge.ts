/* The shell's single door to nutrition.

   The calorie target and the card switch live in the nutrition database, not in
   the load-db snapshot. That is what gives the behaviour the user approved for
   M2 for free: a restore brings the target back with the log, and a merge leaves
   the device's own target alone, because the file and the device settings meet
   inside one import that owns both.

   The shell reads and writes both the settings and the day's totals here, so
   there is one home for each and no second source of numbers. */
import { useEffect, useState } from 'react';
import { createNutritionStore, type NutritionStore } from '../features/nutrition/storage';
import { setNutritionDbName } from '../features/nutrition/storage/db';
import { DB_SUFFIX } from './features';
import { foodSyncOwner, kickFoodSync, startFoodSync, FOOD_SYNC_EVENT } from './food-sync';
import { summarizeDay } from '../features/nutrition/domain';
import { DEFAULT_NUTRITION_SETTINGS, type NutritionSettings } from '../features/nutrition/contracts/backup';

export type DayTotals = {
    /* Known calories for the day. Null when some entry has no energy value, so
       the card never shows a total that quietly leaves food out. */
    kcal: number | null;
    /* How many food entries the day holds. */
    entries: number;
};

/* Fired when the account behind food storage changes, so open screens re-read the
   account's own log instead of the one that was there a moment ago. */
export const NUTRITION_SCOPE_EVENT = 'load:nutrition-scope';

let shared: NutritionStore | null = null;
/* The account whose food storage is open, and whether anything has set it yet. */
let scope: string | null = null;
let scopeSet = false;

/* One name rule for both halves of the device's data: the build's suffix, then the
   account, and the signed-out scope is its own database rather than the first
   account's. Production keeps the name real users' data lives under; the preview
   build opens a database of its own on the same origin. */
function nameFor(accountId: string | null): string {
    return 'load-nutrition' + DB_SUFFIX + (accountId ? `-${accountId}` : '');
}

/** Point food storage at the account the device is signed in as, or at nobody.
 *
 *  Called from the one place the app publishes its sync settings, from the same
 *  session, so the workout database and the food database cannot disagree about
 *  whose device this is. Without this, a meal from one account stays on screen for
 *  the next one. */
export function setNutritionScope(accountId: string | null): void {
    if (scopeSet && scope === accountId) return;
    scope = accountId;
    scopeSet = true;
    setNutritionDbName(nameFor(accountId));
    /* Drop the store instance: the next read opens the new scope's database, and
       openNutritionDb closes the previous connection because the name is part of what
       it caches. Closing it from here instead raced with the sync client holding it. */
    shared = null;
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(NUTRITION_SCOPE_EVENT));
}

export function nutritionStore(): NutritionStore {
    if (!shared) {
        if (!scopeSet) {
            scopeSet = true;
            setNutritionDbName(nameFor(null));
        }
        /* A meal logged here is written together with the operation that uploads
           it, under the account this device is signed in as. A device that is not
           signed in to sync writes the meal alone, in the signed-out scope, and
           that meal never uploads on its own. */
        shared = createNutritionStore({ sync: { owner: foodSyncOwner, queued: kickFoodSync } });
        startFoodSync();
    }
    return shared;
}

/** Re-reads what the nutrition screens show when a sync pass changed it, or when
 *  the account behind the storage changed. */
export function useNutritionSyncTick(): number {
    const [tick, setTick] = useState(0);
    useEffect(() => {
        const bump = () => setTick((n) => n + 1);
        window.addEventListener(FOOD_SYNC_EVENT, bump);
        window.addEventListener(NUTRITION_SCOPE_EVENT, bump);
        return () => {
            window.removeEventListener(FOOD_SYNC_EVENT, bump);
            window.removeEventListener(NUTRITION_SCOPE_EVENT, bump);
        };
    }, []);
    return tick;
}

/* Local calendar day, YYYY-MM-DD, never UTC: a meal at 11pm belongs to today. */
export function todayKey(now: Date = new Date()): string {
    const p = (n: number) => String(n).padStart(2, '0');
    return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

export async function dayTotals(date: string): Promise<DayTotals> {
    try {
        const entries = await nutritionStore().listByDate(date);
        const day = summarizeDay(entries, { date });
        return { kcal: day.energy.kcal, entries: day.entries };
    } catch {
        /* Storage unavailable, or a record the domain refuses: the card says it
           has no total instead of showing a zero it cannot stand behind. */
        return { kcal: null, entries: 0 };
    }
}

export async function readNutritionSettings(): Promise<NutritionSettings> {
    try {
        return await nutritionStore().getSettings();
    } catch {
        return DEFAULT_NUTRITION_SETTINGS;
    }
}

export async function saveNutritionSettings(next: NutritionSettings): Promise<NutritionSettings> {
    return nutritionStore().saveSettings(next);
}

export function useNutritionSettings() {
    const [settings, setSettings] = useState<NutritionSettings>(DEFAULT_NUTRITION_SETTINGS);
    const [ready, setReady] = useState(false);
    const [failed, setFailed] = useState(false);
    const tick = useNutritionSyncTick();
    useEffect(() => {
        let live = true;
        setReady(false);
        readNutritionSettings().then((s) => { if (live) { setSettings(s); setReady(true); } });
        return () => { live = false; };
    }, [tick]);
    const save = async (next: NutritionSettings) => {
        try {
            const clean = await saveNutritionSettings(next);
            setSettings(clean);
            setFailed(false);
            return clean;
        } catch {
            setFailed(true);
            return settings;
        }
    };
    return { settings, ready, failed, save };
}

export function useDayTotals(date: string) {
    const [totals, setTotals] = useState<DayTotals>({ kcal: null, entries: 0 });
    const [ready, setReady] = useState(false);
    const tick = useNutritionSyncTick();
    useEffect(() => {
        let live = true;
        setReady(false);
        dayTotals(date).then((d) => { if (live) { setTotals(d); setReady(true); } });
        return () => { live = false; };
    }, [date, tick]);
    return { totals, ready };
}
