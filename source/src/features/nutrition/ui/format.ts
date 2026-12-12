/* Number, date and quantity text for the nutrition UI.
 *
 * The plan asks for Latin digits 0-9 with Arabic units, and for numbers next to
 * Arabic text to keep their direction. Two rules follow from that:
 * - Every number goes through `latin()`, which formats with the en-US locale so
 *   the digits are always ASCII. Nothing here uses the user's locale digits.
 * - A number is rendered inside an isolated bidi span (see <Amount> in parts.tsx)
 *   so "1,450 سعرة" cannot be reordered by the surrounding Arabic.
 *
 * Dates are local calendar keys ('YYYY-MM-DD'), never a UTC slice: a meal logged
 * at 23:40 stays on its own day. */
import type { Lang } from '../../../lib/types';
import type { MeasureUnit, MealSlot, NutrientUnit, Portion, Preparation, Quantity, ValueStatus } from '../contracts';
import { nt } from './i18n';

const AR_MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
const EN_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const AR_WEEKDAYS = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
const EN_WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** Latin digits only. `decimals` caps the fraction without padding zeros.
 *
 * A positive value never prints as 0: 0.15 mg of thiamin asked for at 0
 * decimals would round to "0" and claim there was none. When the requested
 * precision would swallow the number, it gets enough digits for its first
 * significant figure instead. A true zero still prints "0". */
export function latin(value: number, decimals = 0): string {
    if (!Number.isFinite(value)) return '—';
    let digits = decimals;
    const abs = Math.abs(value);
    if (value !== 0 && abs < 10 ** -digits) digits = Math.min(6, Math.ceil(-Math.log10(abs)) + 1);
    return value.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: digits });
}

/** A whole number with Latin digits and no grouping: years, days of the month. */
export function digits(value: number): string {
    return String(Math.trunc(value));
}

/** A date key parsed as a local calendar date, at local midnight. */
export function parseKey(key: string): Date {
    const [y, m, d] = key.split('-').map(Number);
    return new Date(y, m - 1, d);
}

/** Local calendar key. Never `toISOString().slice(0, 10)`. */
export function keyOf(at: Date): string {
    const y = at.getFullYear();
    const m = String(at.getMonth() + 1).padStart(2, '0');
    const d = String(at.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
}

export function addDays(key: string, days: number): string {
    const d = parseKey(key);
    d.setDate(d.getDate() + days);
    return keyOf(d);
}

/** «الخميس 10 ديسمبر 2026» / «Thu, 10 Dec 2026». */
export function dateLong(lang: Lang, key: string): string {
    const d = parseKey(key);
    const wd = lang === 'ar' ? AR_WEEKDAYS[d.getDay()] : EN_WEEKDAYS[d.getDay()];
    const month = lang === 'ar' ? AR_MONTHS[d.getMonth()] : EN_MONTHS[d.getMonth()];
    return lang === 'ar'
        ? `${wd} ${digits(d.getDate())} ${month} ${digits(d.getFullYear())}`
        : `${wd}, ${digits(d.getDate())} ${month} ${digits(d.getFullYear())}`;
}

/** «10 ديسمبر» / «10 Dec». */
export function dateShort(lang: Lang, key: string): string {
    const d = parseKey(key);
    const month = lang === 'ar' ? AR_MONTHS[d.getMonth()] : EN_MONTHS[d.getMonth()];
    return `${digits(d.getDate())} ${month}`;
}

/** Today / yesterday / tomorrow when the day is one of those, else null. */
export function relativeDay(lang: Lang, key: string, todayKey: string): string | null {
    if (key === todayKey) return nt(lang, 'today');
    if (key === addDays(todayKey, -1)) return nt(lang, 'yesterday');
    if (key === addDays(todayKey, 1)) return nt(lang, 'tomorrow');
    return null;
}

/** The label a day button carries: the relative word, then the date. */
export function dayLabel(lang: Lang, key: string, todayKey: string): string {
    const rel = relativeDay(lang, key, todayKey);
    return rel ? `${rel} · ${dateShort(lang, key)}` : dateLong(lang, key);
}

export function unitLabel(lang: Lang, unit: NutrientUnit | MeasureUnit): string {
    switch (unit) {
        case 'g': return nt(lang, 'g');
        case 'mg': return nt(lang, 'mg');
        case 'µg': return nt(lang, 'ug');
        case 'ml': return nt(lang, 'ml');
        case 'kcal': return nt(lang, 'kcalShort');
        default: return unit;
    }
}

export function prepLabel(lang: Lang, prep: Preparation): string {
    if (prep === 'raw') return nt(lang, 'prepRaw');
    if (prep === 'cooked') return nt(lang, 'prepCooked');
    return nt(lang, 'prepUnspecified');
}

export function statusLabel(lang: Lang, status: ValueStatus): string {
    switch (status) {
        case 'analyzed': return nt(lang, 'statusAnalyzed');
        case 'label': return nt(lang, 'statusLabel');
        case 'recipe_estimate': return nt(lang, 'statusRecipe');
        default: return nt(lang, 'statusManual');
    }
}

/** A food's name in the current language, falling back to the other one. */
export function foodName(lang: Lang, name: { en: string; ar: string | null }): string {
    if (lang === 'ar') return name.ar || name.en;
    return name.en || name.ar || '';
}

/** «150 جم», «كوب», «كوبان», «2.5 كوب». The unit is kept as it was entered. */
export function quantityLabel(lang: Lang, quantity: Quantity, portions: Portion[] = []): string {
    if (quantity.unit === 'portion') {
        const portion = portions.find((p) => p.id === quantity.portionId);
        const name = portion ? (lang === 'ar' ? portion.label.ar || portion.label.en : portion.label.en) : '';
        /* One portion reads as its own label; anything else carries the count in
           front of it, because an Arabic dual of an arbitrary label cannot be
           built by rule. */
        if (quantity.amount === 1) return name;
        return `${latin(quantity.amount, 2)} × ${name}`;
    }
    return `${latin(quantity.amount, 2)} ${unitLabel(lang, quantity.unit)}`;
}

/** The four meals, in the order the log shows them. */
export const MEALS: MealSlot[] = ['breakfast', 'lunch', 'dinner', 'snack'];

export function mealLabel(lang: Lang, meal: MealSlot): string {
    switch (meal) {
        case 'breakfast': return nt(lang, 'mealBreakfast');
        case 'lunch': return nt(lang, 'mealLunch');
        case 'dinner': return nt(lang, 'mealDinner');
        default: return nt(lang, 'mealSnack');
    }
}

/** The nearest meal to a clock time, used as the default for a new entry. */
export function nearestMeal(at: Date): 'breakfast' | 'lunch' | 'dinner' | 'snack' {
    const h = at.getHours();
    if (h >= 4 && h < 11) return 'breakfast';
    if (h >= 11 && h < 16) return 'lunch';
    if (h >= 16 && h < 22) return 'dinner';
    return 'snack';
}

/** True for a well-formed, real calendar date key. Mirrors the contract rule. */
export function isDateKey(key: string): boolean {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return false;
    const d = parseKey(key);
    return keyOf(d) === key;
}
