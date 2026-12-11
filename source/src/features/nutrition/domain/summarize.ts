/* Day totals for the nutrition domain (plan §4 and §5, path B).
 *
 * `summarizeDay(entries)` sums what was actually eaten on one local calendar
 * day. It reads each entry's frozen snapshot, never the catalog: a catalog
 * update cannot change a day that was already logged.
 *
 * Rules this file exists to enforce:
 * - Only one day. Entries from two dates are refused unless the caller names the
 *   date, so a UTC slice can never quietly merge two local days.
 * - Every nutrient keeps its own total and its own count of entries that had no
 *   value for it, so the UI can write "7.5 مجم، ناقص في 2 من 5 أطعمة".
 * - Missing is not zero: a null adds nothing to the total and increments the
 *   gap count; a measured zero adds zero and counts as known.
 * - `nutrients.energy_kcal` is the sum of the sources' kcal only.
 *   `energy.kcal` is the day's energy: source kcal where the source has it, the
 *   4/4/9 estimate where it does not, and null when an entry has neither. The
 *   two are separate so an estimate is never presented as a label value.
 * - The macro share is computed from unrounded day totals and rounded once, and
 *   hidden when a macro is missing anywhere in the day or the total is zero.
 */
import { KCAL_PER_GRAM, NUTRIENT_IDS, isKnown, scaleNutrients } from '../contracts/nutrients';
import type { NutrientAmounts, NutrientId } from '../contracts/nutrients';
import { basisUnit } from '../contracts/foods';
import { isValidDateKey } from '../contracts/log';
import type { DayTotals, FoodLogEntry, NutrientTotal } from '../contracts/log';
import { roundShare } from './calculate';

export class DaySummaryError extends Error {
    readonly code: 'mixed_dates' | 'no_date' | 'bad_date' | 'bad_entry';

    constructor(code: DaySummaryError['code'], message: string) {
        super(message);
        this.name = 'DaySummaryError';
        this.code = code;
    }
}

/** How many entries the day's energy number is made of. */
export type EnergyBreakdown = {
    /** Entries whose source carried a kcal value. */
    fromSource: number;
    /** Entries with no source kcal, filled in from 4/4/9. */
    fromMacros: number;
    /** Entries with neither, so the day's energy cannot be known. */
    unknown: number;
};

export type DaySummary = DayTotals & {
    energyBreakdown: EnergyBreakdown;
};

export type SummarizeOptions = {
    /** The day to total. Required when the entries carry more than one date. */
    date?: string;
};

function nutrientsOf(entry: FoodLogEntry): ReturnType<typeof scaleNutrients> {
    const snapshot = entry.snapshot;
    if (!snapshot || !snapshot.nutrients || typeof snapshot.nutrients !== 'object') {
        throw new DaySummaryError('bad_entry', `entry ${entry.id} has no frozen nutrients`);
    }
    const expected = basisUnit(snapshot.basis);
    if (entry.resolved.unit !== expected) {
        throw new DaySummaryError(
            'bad_entry',
            `entry ${entry.id} resolved in ${entry.resolved.unit} but its snapshot is per 100 ${expected}`,
        );
    }
    if (!Number.isFinite(entry.resolved.amount) || entry.resolved.amount <= 0) {
        throw new DaySummaryError('bad_entry', `entry ${entry.id} has no usable amount`);
    }
    return scaleNutrients(snapshot.nutrients, 100, entry.resolved.amount);
}

function emptyTotals(entries: number): Record<NutrientId, NutrientTotal> {
    const out = {} as Record<NutrientId, NutrientTotal>;
    for (const id of NUTRIENT_IDS) out[id] = { total: 0, missingEntries: entries, knownEntries: 0 };
    return out;
}

/** Totals one day of entries. */
export function summarizeDay(entries: FoodLogEntry[], options: SummarizeOptions = {}): DaySummary {
    if (!Array.isArray(entries)) throw new DaySummaryError('bad_entry', 'entries must be an array');

    let date = options.date;
    if (date !== undefined && !isValidDateKey(date)) {
        throw new DaySummaryError('bad_date', `not a calendar day: ${JSON.stringify(date)}`);
    }

    for (const entry of entries) {
        if (!entry || typeof entry !== 'object') throw new DaySummaryError('bad_entry', 'entry is not an object');
        if (!isValidDateKey(entry.date)) throw new DaySummaryError('bad_date', `entry ${entry.id} has date ${entry.date}`);
        if (date === undefined) date = entry.date;
        else if (entry.date !== date) {
            throw new DaySummaryError(
                'mixed_dates',
                `entries from ${date} and ${entry.date}: summarize one day at a time`,
            );
        }
    }

    if (date === undefined) {
        /* An empty list cannot name its own day. */
        throw new DaySummaryError('no_date', 'summarizeDay needs a date when there are no entries');
    }

    const nutrients = emptyTotals(0);
    for (const id of NUTRIENT_IDS) nutrients[id].missingEntries = entries.length;

    const breakdown: EnergyBreakdown = { fromSource: 0, fromMacros: 0, unknown: 0 };
    let energyKcal = 0;
    let energyKnown = true;

    for (const entry of entries) {
        const scaled = nutrientsOf(entry);

        for (const id of NUTRIENT_IDS) {
            const value = scaled[id];
            const total = nutrients[id];
            if (isKnown(value)) {
                total.total += value;
                total.knownEntries += 1;
                total.missingEntries -= 1;
            }
        }

        const sourceKcal = scaled.energy_kcal;
        const protein = scaled.protein_g;
        const carb = scaled.carb_g;
        const fat = scaled.fat_g;
        if (isKnown(sourceKcal)) {
            energyKcal += sourceKcal;
            breakdown.fromSource += 1;
        } else if (isKnown(protein) && isKnown(carb) && isKnown(fat)) {
            energyKcal += protein * KCAL_PER_GRAM.protein_g + carb * KCAL_PER_GRAM.carb_g + fat * KCAL_PER_GRAM.fat_g;
            breakdown.fromMacros += 1;
        } else {
            breakdown.unknown += 1;
            energyKnown = false;
        }
    }

    const macroKcal = {
        protein: (nutrients.protein_g.knownEntries === entries.length ? nutrients.protein_g.total : NaN) * KCAL_PER_GRAM.protein_g,
        carb: (nutrients.carb_g.knownEntries === entries.length ? nutrients.carb_g.total : NaN) * KCAL_PER_GRAM.carb_g,
        fat: (nutrients.fat_g.knownEntries === entries.length ? nutrients.fat_g.total : NaN) * KCAL_PER_GRAM.fat_g,
    };
    const macroTotal = macroKcal.protein + macroKcal.carb + macroKcal.fat;
    const macroEnergyShare =
        Number.isFinite(macroTotal) && macroTotal > 0
            ? {
                protein: roundShare((macroKcal.protein / macroTotal) * 100),
                carb: roundShare((macroKcal.carb / macroTotal) * 100),
                fat: roundShare((macroKcal.fat / macroTotal) * 100),
            }
            : null;

    return {
        date,
        entries: entries.length,
        nutrients,
        macroEnergyShare,
        energy: {
            kcal: entries.length === 0 ? 0 : energyKnown ? energyKcal : null,
            estimatedFromMacros: entries.length > 0 && energyKnown && breakdown.fromMacros > 0,
        },
        energyBreakdown: breakdown,
    };
}

/** A running total over what is about to be logged: the meal as it stands plus
 *  the items staged in the add sheet.
 *
 *  Same rule as a day: a nutrient is a number only when every item knows it, and
 *  a null item makes the total null instead of quietly leaving it out. The add
 *  sheet shows this while the person is still choosing, so an unknown protein in
 *  one item must not read as a smaller protein total for the meal. */
export type PortionTotals = {
    count: number;
    /** Energy of the staged items, or null when one of them has no energy value. */
    kcal: number | null;
    protein: number | null;
    carb: number | null;
    fat: number | null;
    /** Items with no energy value, so the UI can say the total is incomplete. */
    unknownEnergy: number;
};

export type PortionLike = { nutrients: NutrientAmounts; energy: { kcal: number | null } };

const EMPTY_TOTALS: PortionTotals = {
    count: 0, kcal: 0, protein: 0, carb: 0, fat: 0, unknownEnergy: 0,
};

function sumOrNull(values: (number | null | undefined)[]): number | null {
    let total = 0;
    for (const value of values) {
        if (!isKnown(value)) return null;
        total += value;
    }
    return total;
}

export function summarizePortions(items: PortionLike[]): PortionTotals {
    if (!Array.isArray(items)) throw new DaySummaryError('bad_entry', 'items must be an array');
    if (items.length === 0) return { ...EMPTY_TOTALS };
    const known = (pick: (item: PortionLike) => number | null | undefined) => items.map(pick);
    return {
        count: items.length,
        kcal: sumOrNull(known((item) => item.energy.kcal)),
        protein: sumOrNull(known((item) => item.nutrients.protein_g)),
        carb: sumOrNull(known((item) => item.nutrients.carb_g)),
        fat: sumOrNull(known((item) => item.nutrients.fat_g)),
        unknownEnergy: items.filter((item) => !isKnown(item.energy.kcal)).length,
    };
}
