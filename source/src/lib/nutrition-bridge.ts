/* The shell's read of a day's food log.

   The Today card asks for numbers here and nothing else, so the nutrition paths
   replace this one body when the log lands. Until then nothing is recorded: a
   day has no entries and no calories, which is the truth rather than a zero
   standing in for a measurement. */

export type DayTotals = {
    /* Known calories for the day. Null only when the log itself is unavailable. */
    kcal: number | null;
    /* How many food entries the day holds. */
    entries: number;
};

/* Local calendar day, YYYY-MM-DD, never UTC: a meal at 11pm belongs to today. */
export function todayKey(now: Date = new Date()): string {
    const p = (n: number) => String(n).padStart(2, '0');
    return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

export function dayTotals(_date: string): DayTotals {
    return { kcal: 0, entries: 0 };
}
