import type { CardioEntry, Checkin, GroupId, Lang, Session, Unit } from './types';
import { EXERCISES } from '../data/exercises';

export const DAY = 86400000;

export function startOfDay(t: number): number {
    const d = new Date(t);
    d.setHours(0, 0, 0, 0);
    return d.getTime();
}

export function weekStart(t: number): number {
    const s = startOfDay(t);
    const dow = new Date(s).getDay();
    const shift = (dow + 6) % 7;
    return s - shift * DAY;
}

/** Dates follow the app's numerals: Latin digits, Arabic month name. */
export function fmtDate(t: number, lang: Lang): string {
    return new Date(t).toLocaleDateString(lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB', { day: 'numeric', month: 'short' });
}

export function fmtDuration(ms: number): string {
    const total = Math.max(0, Math.round(ms / 1000));
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    return `${m}:${String(s).padStart(2, '0')}`;
}

export function fmtClock(sec: number): string {
    const s = Math.max(0, Math.ceil(sec));
    const m = Math.floor(s / 60);
    return `${m}:${String(s % 60).padStart(2, '0')}`;
}

export function toDisplay(kg: number, unit: Unit): number {
    return unit === 'lb' ? Math.round(kg * 2.2046226218 * 10) / 10 : Math.round(kg * 10) / 10;
}

export function toKg(v: number, unit: Unit): number {
    return unit === 'lb' ? v / 2.2046226218 : v;
}

export function e1rm(weight: number, reps: number): number {
    if (weight <= 0 || reps <= 0) return 0;
    return Math.round(weight * (1 + reps / 30) * 10) / 10;
}

export type SessionStats = {
    exercisesDone: number;
    workSets: number;
    warmupSets: number;
    workVolume: number;
    warmupVolume: number;
};

/** One counting rule for every screen: only sets that were actually logged count,
    warm-ups are kept apart, and work volume ignores them. */
export function sessionStats(s: Session): SessionStats {
    let workSets = 0, warmupSets = 0, workVolume = 0, warmupVolume = 0, exercisesDone = 0;
    s.entries.forEach((e) => {
        let any = false;
        e.sets.forEach((x) => {
            if (!x.done) return;
            any = true;
            const v = x.reps * x.weight;
            if (x.kind === 'warmup') { warmupSets += 1; warmupVolume += v; } else { workSets += 1; workVolume += v; }
        });
        if (any) exercisesDone += 1;
    });
    return { exercisesDone, workSets, warmupSets, workVolume: Math.round(workVolume), warmupVolume: Math.round(warmupVolume) };
}

export function sessionVolume(s: Session): number {
    return sessionStats(s).workVolume;
}

export function sessionSets(s: Session): number {
    return sessionStats(s).workSets;
}

/** The rounds an interval session actually ran, from its own log. A weights session
 *  has none: its history row is about sets. */
export function sessionRounds(s: Session): number {
    return s.intervalLog?.length ?? 0;
}

/** The work an interval session actually did, from the rounds' own stamps: a round
 *  that was cut short counts only the time it ran. */
export function sessionWorkMs(s: Session): number {
    return (s.intervalLog ?? []).reduce((sum, r) => sum + Math.max(0, r.finishedAt - r.startedAt), 0);
}

export function groupOf(exId: string): GroupId | null {
    const ex = EXERCISES.find((e) => e.id === exId);
    return ex ? ex.group : null;
}

export function setsByGroup(sessions: Session[], since: number): Record<string, number> {
    const out: Record<string, number> = {};
    sessions.forEach((s) => {
        if (s.at < since) return;
        s.entries.forEach((e) => {
            const g = groupOf(e.exId);
            if (!g) return;
            const n = e.sets.filter((x) => x.done && x.kind !== 'warmup').length;
            out[g] = (out[g] || 0) + n;
        });
    });
    return out;
}

export function weeklySets(sessions: Session[], weeks: number): { label: string; at: number; total: number; byGroup: Record<string, number> }[] {
    const now = Date.now();
    const cur = weekStart(now);
    const rows: { label: string; at: number; total: number; byGroup: Record<string, number> }[] = [];
    for (let i = weeks - 1; i >= 0; i -= 1) {
        const start = cur - i * 7 * DAY;
        const end = start + 7 * DAY;
        const inWeek = sessions.filter((s) => s.at >= start && s.at < end);
        const byGroup = setsByGroup(inWeek, start);
        const total = Object.keys(byGroup).reduce((a, k) => a + byGroup[k], 0);
        rows.push({ label: fmtDate(start, 'en'), at: start, total, byGroup });
    }
    return rows;
}

/** Sessions finished in each of the last `weeks` weeks, oldest first, bucketed
 *  the same way weeklySets and weeklyVolume are so the three charts line up. */
export function weeklySessions(sessions: Session[], weeks: number): { at: number; n: number }[] {
    const cur = weekStart(Date.now());
    const rows: { at: number; n: number }[] = [];
    for (let i = weeks - 1; i >= 0; i -= 1) {
        const start = cur - i * 7 * DAY;
        const end = start + 7 * DAY;
        rows.push({ at: start, n: sessions.filter((s) => s.at >= start && s.at < end).length });
    }
    return rows;
}

export function streakDays(sessions: Session[]): number {
    if (!sessions.length) return 0;
    const days = new Set(sessions.map((s) => startOfDay(s.at)));
    let streak = 0;
    let cursor = startOfDay(Date.now());
    if (!days.has(cursor)) cursor -= DAY;
    while (days.has(cursor)) {
        streak += 1;
        cursor -= DAY;
    }
    return streak;
}

export function sessionsThisWeek(sessions: Session[]): number {
    const start = weekStart(Date.now());
    return sessions.filter((s) => s.at >= start).length;
}

export type ExPoint = { at: number; best: number; top: number; volume: number };
export function exerciseHistory(sessions: Session[], exId: string): ExPoint[] {
    const pts: ExPoint[] = [];
    [...sessions].sort((a, b) => a.at - b.at).forEach((s) => {
        const e = s.entries.find((x) => x.exId === exId);
        if (!e) return;
        const done = e.sets.filter((x) => x.done);
        if (!done.length) return;
        const best = Math.max(...done.map((x) => e1rm(x.weight, x.reps)));
        const top = Math.max(...done.map((x) => x.weight));
        const volume = done.reduce((a, x) => a + x.reps * x.weight, 0);
        pts.push({ at: s.at, best, top, volume: Math.round(volume) });
    });
    return pts;
}

export type PR = { exId: string; weight: number; reps: number; e1: number; at: number };
export function personalRecords(sessions: Session[]): PR[] {
    const map: Record<string, PR> = {};
    sessions.forEach((s) => s.entries.forEach((e) => e.sets.forEach((x) => {
        if (!x.done || x.weight <= 0) return;
        const est = e1rm(x.weight, x.reps);
        const cur = map[e.exId];
        if (!cur || est > cur.e1) map[e.exId] = { exId: e.exId, weight: x.weight, reps: x.reps, e1: est, at: s.at };
    })));
    return Object.values(map).sort((a, b) => b.e1 - a.e1);
}

export function weeklyVolume(sessions: Session[], weeks: number): { at: number; v: number }[] {
    const cur = weekStart(Date.now());
    const rows: { at: number; v: number }[] = [];
    for (let i = weeks - 1; i >= 0; i -= 1) {
        const start = cur - i * 7 * DAY;
        const end = start + 7 * DAY;
        const v = sessions.filter((s) => s.at >= start && s.at < end).reduce((a, s) => a + sessionVolume(s), 0);
        rows.push({ at: start, v });
    }
    return rows;
}

export function cardioWeek(entries: CardioEntry[], weeks: number): { at: number; min: number; km: number; sessions: number }[] {
    const cur = weekStart(Date.now());
    const rows: { at: number; min: number; km: number; sessions: number }[] = [];
    for (let i = weeks - 1; i >= 0; i -= 1) {
        const start = cur - i * 7 * DAY;
        const end = start + 7 * DAY;
        const list = entries.filter((e) => e.at >= start && e.at < end);
        rows.push({ at: start, min: list.reduce((a, e) => a + e.min, 0), km: Math.round(list.reduce((a, e) => a + (e.km || 0), 0) * 10) / 10, sessions: list.length });
    }
    return rows;
}

export function lastOf<T extends { at?: number; d?: string }>(list: T[]): T | null {
    if (!list.length) return null;
    const sorted = [...list].sort((a, b) => {
        const av = a.at ?? Date.parse(String(a.d));
        const bv = b.at ?? Date.parse(String(b.d));
        return bv - av;
    });
    return sorted[0];
}

export function checkinTrend(list: Checkin[], days: number): { at: number; v: number | null }[] {
    const out: { at: number; v: number | null }[] = [];
    const byDay: Record<string, Checkin> = {};
    list.forEach((c) => { byDay[c.d] = c; });
    const today = startOfDay(Date.now());
    for (let i = days - 1; i >= 0; i -= 1) {
        const at = today - i * DAY;
        const key = new Date(at).toISOString().slice(0, 10);
        const c = byDay[key];
        out.push({ at, v: c && typeof c.sleep === 'number' ? c.sleep : null });
    }
    return out;
}

let audioCtx: AudioContext | null = null;
export function beep(kind: 'rest' | 'set', on: boolean) {
    if (!on) return;
    try {
        const w = window as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext };
        const Ctor = w.AudioContext || w.webkitAudioContext;
        if (!Ctor) return;
        if (!audioCtx) audioCtx = new Ctor();
        const ctx = audioCtx;
        const notes = kind === 'rest' ? [880, 1180, 1480] : [660];
        notes.forEach((f, i) => {
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.type = 'sine';
            osc.frequency.value = f;
            const t0 = ctx.currentTime + i * 0.14;
            gain.gain.setValueAtTime(0.0001, t0);
            gain.gain.exponentialRampToValueAtTime(0.22, t0 + 0.02);
            gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.16);
            osc.connect(gain).connect(ctx.destination);
            osc.start(t0);
            osc.stop(t0 + 0.18);
        });
    } catch {
        /* audio unavailable */
    }
}

export function buzz(on: boolean, pattern: number | number[] = 60) {
    if (!on) return;
    try {
        const nav = navigator as Navigator & { vibrate?: (p: number | number[]) => boolean };
        if (nav.vibrate) nav.vibrate(pattern);
    } catch {
        /* vibration unavailable */
    }
}

export function uid(prefix: string): string {
    return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export function clamp(n: number, lo: number, hi: number): number {
    return Math.min(hi, Math.max(lo, n));
}

export function r1(n: number): number {
    return Math.round(n * 10) / 10;
}

/** Readable units in both languages: 150 s reads as «150 ث» in Arabic, never «150s». */
export function fmtRest(sec: number, lang: Lang): string {
    return lang === 'ar' ? `${sec} ث` : `${sec}s`;
}

export function fmtMinutes(min: number, lang: Lang): string {
    if (lang === 'ar') return min === 1 ? 'دقيقة' : min === 2 ? 'دقيقتان' : `${min} دقيقة`;
    return min === 1 ? '1 min' : `${min} min`;
}
