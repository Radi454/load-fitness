/* Backup, restore and merge contract (plan §6 P1 and the approved M2 gate).
 *
 * The user's criterion: restore on a fresh device brings back settings, including
 * the calorie target; a merge on a device that already has history keeps that
 * device's own settings. They are two different operations with two names, and
 * this file is where the difference is written down so the storage path and the
 * UI cannot blur it.
 *
 * Rules this file exists to enforce:
 * - Restore replaces. It is the operation for an empty or deliberately reset
 *   device, and it brings back settings and the calorie target with the log.
 * - Merge adds history. It never changes the settings of the device it runs on:
 *   the person's phone keeps its own language, theme, units, goal and target.
 * - Both are previewed before they write, and both are all-or-nothing. */

export type RestoreMode = 'restore' | 'merge';

/** What the user is told the operation will do, before it runs. */
export const MODE_COPY: Record<RestoreMode, { key: string; en: string; ar: string; replacesSettings: boolean }> = {
    restore: {
        key: 'restoreBackup',
        en: 'Restore this backup',
        ar: 'استرجع النسخة دي',
        replacesSettings: true,
    },
    merge: {
        key: 'mergeBackup',
        en: 'Add this history to my log',
        ar: 'ضيف السجل ده لسجلي',
        replacesSettings: false,
    },
};

/** Nutrition settings that must survive a restore, alongside the app's own. */
export type NutritionSettings = {
    /** Optional daily calorie goal. null means no goal was set. */
    targetKcal: number | null;
    /** Whether the nutrition card shows on Today. */
    showCard: boolean;
};

export const DEFAULT_NUTRITION_SETTINGS: NutritionSettings = { targetKcal: null, showCard: true };

export type BackupEnvelope = {
    app: 'load';
    version: number;
    exportedAt: string;
    /** Everything the file carries. `settings` includes the calorie target. */
    data: {
        settings: Record<string, unknown> & { nutrition?: NutritionSettings };
        sessions: unknown[];
        templates: unknown[];
        body: unknown[];
        checkins: unknown[];
        cardio: unknown[];
        active: unknown | null;
        foodEntries?: unknown[];
        savedMeals?: unknown[];
        /** Foods the person typed in themselves, with their revisions. They are
         *  not in the catalog, so a restore has to carry them or the search stops
         *  finding food the log still refers to. */
        foods?: unknown[];
        updatedAt: number;
    };
};

/** True when the device has nothing worth keeping: no workout history and no
 *  food log. The onboarding flag is deliberately not part of this: someone who
 *  set up a new phone and then goes looking for their old data has completed
 *  setup and still has nothing to lose, and refusing them the restore is the
 *  case that matters most. `onboarded` stays in the type so callers that have it
 *  can pass it; it is ignored. */
/** A device with nothing to lose, in any of the places a person can have put
 *  something: the finished sessions, an open session, templates, cardio, body
 *  measurements, check-ins, food entries, saved meals and typed foods. `onboarded`
 *  is deliberately not consulted: a device that finished quick setup and holds no
 *  data is still a fresh device, which is the new-phone case. */
export type FreshDeviceState = {
    sessions: number;
    foodEntries: number;
    templates?: number;
    cardio?: number;
    body?: number;
    checkins?: number;
    active?: number;
    savedMeals?: number;
    typedFoods?: number;
    onboarded?: boolean;
};

export function isFreshDevice(state: FreshDeviceState): boolean {
    return (state.sessions ?? 0) === 0
        && (state.foodEntries ?? 0) === 0
        && (state.templates ?? 0) === 0
        && (state.cardio ?? 0) === 0
        && (state.body ?? 0) === 0
        && (state.checkins ?? 0) === 0
        && (state.active ?? 0) === 0
        && (state.savedMeals ?? 0) === 0
        && (state.typedFoods ?? 0) === 0;
}

/** The settings a completed operation leaves behind.
 *  Restore: the file's. Merge: the device's own, always. */
export function settingsAfter<T>(mode: RestoreMode, deviceSettings: T, fileSettings: T): T {
    return mode === 'restore' ? fileSettings : deviceSettings;
}

/** Refuses a restore over real history instead of quietly replacing it. The UI
 *  has to offer merge, or an explicit reset first. */
export function assertModeAllowed(mode: RestoreMode, state: { sessions: number; foodEntries: number; onboarded: boolean }): void {
    if (mode === 'restore' && !isFreshDevice(state)) {
        throw new Error('restore over existing history: use merge, or reset the device first');
    }
}

/** A merge reports what it added; ids it already has are skipped, so importing
 *  the same file twice leaves the log unchanged. */
export type MergeSummary = {
    sessions: number; templates: number; body: number; checkins: number; cardio: number;
    foodEntries: number; savedMeals: number;
};

export const EMPTY_MERGE: MergeSummary = {
    sessions: 0, templates: 0, body: 0, checkins: 0, cardio: 0, foodEntries: 0, savedMeals: 0,
};
