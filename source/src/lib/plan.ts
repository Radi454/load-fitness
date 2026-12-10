import { EXERCISES, EX_BY_ID } from '../data/exercises';
import { metaOf, missingNeeds, needsMet } from '../data/extra';
import { programDays } from '../data/programs';
import type { EquipId, Exercise, GroupId, Lang, Level, Pattern, Session, SessionEntry, TemplateEntry, Unit } from './types';
import { toDisplay } from './logic';

const LEVEL_RANK: Record<Level, number> = { beginner: 0, intermediate: 1, advanced: 2 };

export const GROUP_WORD: Record<GroupId, { en: string; ar: string }> = {
    chest: { en: 'Chest', ar: 'صدر' }, back: { en: 'Back', ar: 'ظهر' }, shoulders: { en: 'Shoulders', ar: 'كتف' },
    biceps: { en: 'Biceps', ar: 'بايسبس' }, triceps: { en: 'Triceps', ar: 'ترايسبس' }, quads: { en: 'Quads', ar: 'فخذ أمامي' },
    hams: { en: 'Hamstrings', ar: 'فخذ خلفي' }, glutes: { en: 'Glutes', ar: 'مؤخرة' }, calves: { en: 'Calves', ar: 'سمانة' },
    forearms: { en: 'Forearms', ar: 'ساعد' }, core: { en: 'Core', ar: 'بطن' }, cardio: { en: 'Cardio', ar: 'كارديو' },
};

const ORDER: Pattern[] = ['squat', 'hpush', 'hpull', 'hinge', 'vpush', 'vpull', 'lunge', 'core', 'shoulders', 'arms', 'calves'];

const PATTERN_GROUPS: Record<Pattern, GroupId[]> = {
    squat: ['quads', 'glutes'], hpush: ['chest'], hpull: ['back'], hinge: ['hams', 'glutes'], vpush: ['shoulders'],
    vpull: ['back'], lunge: ['quads', 'glutes'], core: ['core'], shoulders: ['shoulders'], arms: ['biceps', 'triceps', 'forearms'],
    calves: ['calves'], other: [],
};

/**
 * The single equipment rule. The plan card, the session start and the swap list
 * all go through here, so they can never disagree about what is doable.
 * An exercise whose movement or equipment was never reviewed (pattern 'other',
 * no explicit needs) is not offered to a bodyweight-only trainee.
 */
export function isSuitable(ex: Exercise, owned: EquipId[], level: Level): boolean {
    if (ex.group === 'cardio') return false;
    if (LEVEL_RANK[ex.level] > LEVEL_RANK[level]) return false;
    const meta = metaOf(ex);
    if (meta.pattern === 'other' && !meta.needs.length) return false;
    return needsMet(meta.needs, owned);
}

export function availableExercises(owned: EquipId[], level: Level, focus?: GroupId[]): Exercise[] {
    return EXERCISES.filter((ex) => {
        if (focus && focus.length && !focus.includes(ex.group)) return false;
        return isSuitable(ex, owned, level);
    });
}

/** Entries whose equipment is not available, so a screen can say it plainly. */
export function unsuitableEntries(entries: TemplateEntry[], owned: EquipId[], level: Level): { exId: string; missing: string[] }[] {
    return entries
        .map((e) => ({ exId: e.exId, ex: EX_BY_ID[e.exId] }))
        .filter((r) => r.ex && !isSuitable(r.ex, owned, level))
        .map((r) => ({ exId: r.exId, missing: missingNeeds(metaOf(r.ex as Exercise).needs, owned) }));
}

export function targetCount(minutes: number): number {
    if (minutes <= 20) return 3;
    if (minutes <= 30) return 4;
    if (minutes <= 45) return 5;
    if (minutes <= 60) return 6;
    return 7;
}

/** Duration includes warm-up sets and the rest after each of them, so the number
    on screen is the time the session actually takes. */
export function estimateMinutes(entries: TemplateEntry[]): number {
    const work = entries.reduce((sum, e) => {
        const active = e.active || 40;
        const sets = Math.max(1, e.sets) + Math.max(0, e.warmup || 0);
        return sum + (sets * (active + Math.max(0, e.rest))) / 60;
    }, 0);
    return Math.round(work + 5);
}

export function sessionName(groups: GroupId[], lang: Lang): string {
    const uniq = groups.filter((g, i) => groups.indexOf(g) === i);
    if (uniq.length >= 4) return lang === 'ar' ? 'جسم كامل' : 'Full body';
    if (!uniq.length) return lang === 'ar' ? 'حصة' : 'Workout';
    const words = uniq.map((g) => GROUP_WORD[g][lang]);
    return words.join(lang === 'ar' ? ' و' : ' & ');
}

export type PlanResult = {
    entries: TemplateEntry[];
    minutes: number;
    groups: GroupId[];
    name: string;
    /** Filled when the equipment and time could not produce the requested number of exercises. */
    shortfall?: { requested: number; available: number };
    relaxed?: string;
};

/**
 * Builds a session from what the trainee actually has: equipment, minutes and level.
 * One exercise per movement pattern keeps the session varied, and the estimated
 * duration is computed from the sets, work time and rest.
 */
export function buildSession(opts: { owned: EquipId[]; minutes: number; level: Level; focus?: GroupId[]; activeSet?: number }): PlanResult {
    const { owned, minutes, level, focus } = opts;
    const activeSet = opts.activeSet || 40;
    const pool = availableExercises(owned, level, focus);
    const target = targetCount(minutes);
    const patterns = focus && focus.length
        ? ORDER.filter((p) => focus.some((g) => PATTERN_GROUPS[p].includes(g)))
        : ORDER;
    const chosen: Exercise[] = [];
    const groupCount: Record<string, number> = {};

    const take = (candidates: Exercise[]) => {
        const scored = [...candidates].sort((a, b) => {
            const ga = groupCount[a.group] || 0;
            const gb = groupCount[b.group] || 0;
            if (ga !== gb) return ga - gb;
            if (a.tier !== b.tier) return a.tier - b.tier;
            return a.name.en.localeCompare(b.name.en);
        });
        const pick = scored[0];
        if (!pick) return false;
        chosen.push(pick);
        groupCount[pick.group] = (groupCount[pick.group] || 0) + 1;
        return true;
    };

    for (const p of patterns) {
        if (chosen.length >= target) break;
        const cands = pool.filter((e) => !chosen.includes(e) && metaOf(e).pattern === p);
        if (cands.length) take(cands);
    }
    if (chosen.length < target) {
        for (const ex of [...pool].sort((a, b) => a.tier - b.tier)) {
            if (chosen.length >= target) break;
            if (!chosen.includes(ex)) take([ex]);
        }
    }

    const entries: TemplateEntry[] = chosen.map((ex) => {
        const compound = ex.tier === 1 && ex.group !== 'core' && ex.group !== 'calves' && ex.unit === 'reps';
        return {
            exId: ex.id,
            sets: ex.group === 'core' || ex.group === 'calves' ? 3 : 3,
            warmup: compound ? 1 : 0,
            reps: ex.reps,
            weight: 0,
            rest: ex.rest,
            active: activeSet,
        };
    });

    const groups = chosen.map((e) => e.group);
    const result: PlanResult = {
        entries,
        minutes: estimateMinutes(entries),
        groups,
        name: sessionName(groups, 'en'),
    };
    if (chosen.length < target) {
        result.shortfall = { requested: target, available: chosen.length };
        result.relaxed = pool.length ? 'equipment' : 'none';
    }
    return result;
}

/** Alternatives with the same movement pattern and the equipment the trainee has. */
export function swapOptions(exId: string, owned: EquipId[], level: Level): Exercise[] {
    const ex = EX_BY_ID[exId];
    if (!ex) return [];
    const pattern = metaOf(ex).pattern;
    return availableExercises(owned, level)
        .filter((c) => c.id !== exId && metaOf(c).pattern === pattern)
        .sort((a, b) => a.tier - b.tier || a.name.en.localeCompare(b.name.en));
}

/** Why an exercise is not offered, so the screen can say it plainly. */
export function blockedReason(exId: string, owned: EquipId[]): string[] {
    const ex = EX_BY_ID[exId];
    if (!ex) return [];
    return missingNeeds(metaOf(ex).needs, owned);
}

/** Resolves a program day against the trainee's equipment, using the compatible alternate. */
export function resolveDay(programId: string, dayIndex: number, owned: EquipId[]): { entries: TemplateEntry[]; usedAlt: string[] } {
    const days = programDays(programId);
    const day = days[dayIndex % Math.max(1, days.length)];
    if (!day) return { entries: [], usedAlt: [] };
    const usedAlt: string[] = [];
    const entries = day.entries.map((entry) => {
        const base: TemplateEntry = { exId: entry.exId, sets: entry.sets, warmup: entry.warmup, reps: entry.reps, weight: entry.weight, rest: entry.rest, active: entry.active };
        const meta = EX_BY_ID[entry.exId] ? metaOf(EX_BY_ID[entry.exId]) : null;
        if (meta && !needsMet(meta.needs, owned) && entry.alt) {
            usedAlt.push(entry.alt);
            return { ...base, exId: entry.alt };
        }
        return base;
    });
    return { entries, usedAlt };
}

export type PreparedDay = {
    entries: TemplateEntry[];
    /** Exercises replaced because the trainee does not have their equipment. */
    replaced: { from: string; to: string }[];
    /** Exercises removed because nothing in the library fits the equipment. */
    dropped: string[];
    minutes: number;
    trimmed: boolean;
};

/**
 * Resolves a program day against the equipment the trainee actually has, then fits it
 * to the time they asked for: unavailable movements are replaced by the closest
 * movement with the same pattern, and the day is shortened when it runs long.
 */
export function prepareDay(opts: { programId: string; dayIndex: number; owned: EquipId[]; level: Level; minutes?: number }): PreparedDay {
    const { programId, dayIndex, owned, level, minutes } = opts;
    const days = programDays(programId);
    const day = days[dayIndex % Math.max(1, days.length)];
    if (!day) return { entries: [], replaced: [], dropped: [], minutes: 0, trimmed: false };
    const replaced: { from: string; to: string }[] = [];
    const dropped: string[] = [];
    let entries: TemplateEntry[] = [];
    day.entries.forEach((entry) => {
        const base: TemplateEntry = { exId: entry.exId, sets: entry.sets, warmup: entry.warmup, reps: entry.reps, weight: entry.weight, rest: entry.rest, active: entry.active };
        const ex = EX_BY_ID[entry.exId];
        const meta = ex ? metaOf(ex) : null;
        if (meta && needsMet(meta.needs, owned)) { entries.push(base); return; }
        // Never let two different exercises fall back to the same stand-in.
        const used = new Set(entries.map((e) => e.exId));
        const alts = swapOptions(entry.exId, owned, level).filter((a) => !used.has(a.id));
        if (alts.length) {
            replaced.push({ from: entry.exId, to: alts[0].id });
            entries.push({ ...base, exId: alts[0].id, reps: alts[0].reps, rest: alts[0].rest });
            return;
        }
        dropped.push(entry.exId);
    });
    let trimmed = false;
    if (minutes && minutes > 0) {
        while (entries.length > 2 && estimateMinutes(entries) > minutes) {
            entries = entries.slice(0, -1);
            trimmed = true;
        }
    }
    return { entries, replaced, dropped, minutes: estimateMinutes(entries), trimmed };
}

/** Drop the last exercises until the session fits the time the user picked. */
export function trimToMinutes(entries: TemplateEntry[], minutes: number): TemplateEntry[] {
    let list = entries.slice();
    while (list.length > 2 && estimateMinutes(list) > minutes) list = list.slice(0, -1);
    return list;
}

export type LastPerf = { weight: number; reps: number; at: number; fromTarget: boolean };

/**
 * The last completed performance for the same exercise, set type and set number,
 * used as the editable suggestion on the set screen.
 */
export function lastPerformance(sessions: Session[], exId: string, kind: 'warmup' | 'work', index: number): LastPerf | null {
    const ordered = [...sessions].sort((a, b) => b.at - a.at);
    for (const s of ordered) {
        const entry = s.entries.find((e) => e.exId === exId);
        if (!entry) continue;
        const done = entry.sets.filter((x) => x.done && x.kind === kind);
        if (!done.length) continue;
        const pick = done[Math.min(index, done.length - 1)];
        return { weight: pick.weight, reps: pick.reps, at: s.at, fromTarget: false };
    }
    return null;
}

export type Comparison = {
    exId: string;
    kind: 'reps' | 'weight' | 'both' | 'volume' | 'down' | 'same';
    from: { weight: number; reps: number };
    to: { weight: number; reps: number };
    at: number;
    seconds: boolean;
};

function bestSet(entry: SessionEntry) {
    const work = entry.sets.filter((s) => s.done && s.kind === 'work');
    if (!work.length) return null;
    return work.reduce((best, s) => (s.weight > best.weight || (s.weight === best.weight && s.reps > best.reps) ? s : best), work[0]);
}

/**
 * Compares the last two sessions that trained the same exercise, using working
 * sets only. It reports the change it can actually see and stays quiet when the
 * two performances are not comparable.
 */
export function compareExercise(sessions: Session[], exId: string, seconds: boolean): Comparison | null {
    const rows = [...sessions]
        .sort((a, b) => b.at - a.at)
        .map((s) => ({ at: s.at, entry: s.entries.find((e) => e.exId === exId) }))
        .filter((r): r is { at: number; entry: SessionEntry } => !!r.entry && !!bestSet(r.entry));
    if (rows.length < 2) return null;
    const now = bestSet(rows[0].entry)!;
    const prev = bestSet(rows[1].entry)!;
    const from = { weight: prev.weight, reps: prev.reps };
    const to = { weight: now.weight, reps: now.reps };
    if (now.weight === prev.weight && now.reps === prev.reps) return { exId, kind: 'same', from, to, at: rows[0].at, seconds };
    if (now.weight === prev.weight && now.reps > prev.reps) return { exId, kind: 'reps', from, to, at: rows[0].at, seconds };
    if (now.weight > prev.weight && now.reps >= prev.reps) return { exId, kind: now.reps > prev.reps ? 'both' : 'weight', from, to, at: rows[0].at, seconds };
    if (now.weight < prev.weight && now.reps <= prev.reps) return { exId, kind: 'down', from, to, at: rows[0].at, seconds };
    // Weight and reps moved in opposite directions: compare the load per set instead.
    const vNow = now.weight * now.reps;
    const vPrev = prev.weight * prev.reps;
    if (vNow > vPrev) return { exId, kind: 'volume', from, to, at: rows[0].at, seconds };
    return { exId, kind: 'down', from, to, at: rows[0].at, seconds };
}

export function comparableExercises(sessions: Session[]): string[] {
    const seen: Record<string, number> = {};
    sessions.forEach((s) => s.entries.forEach((e) => {
        if (bestSet(e)) seen[e.exId] = (seen[e.exId] || 0) + 1;
    }));
    return Object.keys(seen).filter((id) => seen[id] >= 2);
}

export const UNIT_WORD: Record<Unit, { en: string; ar: string }> = {
    kg: { en: 'kg', ar: 'كجم' }, lb: { en: 'lb', ar: 'رطل' },
};

export function fmtLoad(weight: number, reps: number, unit: Unit, seconds: boolean, lang: Lang = 'en'): string {
    const word = UNIT_WORD[unit] ? UNIT_WORD[unit][lang] : unit;
    if (seconds) return lang === 'ar' ? `${reps} ث` : `${reps}s`;
    const w = toDisplay(weight, unit);
    if (!weight) return `${reps} ${lang === 'ar' ? 'عدة' : 'reps'}`;
    return `${w} ${word} × ${reps}`;
}
