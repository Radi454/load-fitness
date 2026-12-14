/* The numbers the gym screen offers, and the words it puts around them.
 *
 * Everything here is pure: no store, no React, no clock. Seeding a set (draft,
 * then last set today, then settings) is the state lane's rule and lives there;
 * the screen only displays the draft it is given and says where it came from. */
import { toDisplay } from '../../../lib/logic';
import { fmtLoad } from '../../../lib/plan';
import { EX_BY_ID } from '../../../data/exercises';
import type { Lang, Session, Unit } from '../../../lib/types';
import type { GymRecord } from './types';

/** Weights offered in the picker, in the unit on screen. A custom value is always allowed. */
export function commonWeights(unit: Unit): number[] {
    if (unit === 'lb') {
        return [5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 60, 70, 80, 90, 100, 110, 120, 130, 140, 150, 160, 180, 200, 220];
    }
    const out: number[] = [];
    for (let w = 2.5; w <= 30; w += 2.5) out.push(w);
    for (let w = 35; w <= 60; w += 5) out.push(w);
    out.push(70, 80, 90, 100, 120);
    return out;
}

/** Reps offered in the picker. The exercise's own target range is always included. */
export function commonReps(target: [number, number]): number[] {
    const out: number[] = [];
    for (let r = 1; r <= 12; r += 1) out.push(r);
    out.push(15, 20);
    [target[0], target[1]].forEach((r) => {
        if (Number.isFinite(r) && r > 0 && !out.includes(r)) out.push(r);
    });
    return out.sort((a, b) => a - b);
}

/** 2.5 kg / 5 lb steps: the plates that exist. A typed weight may still be 17.5. */
export function weightStep(unit: Unit): number {
    return unit === 'kg' ? 2.5 : 5;
}

export function roundWeight(v: number): number {
    return Math.round(v * 100) / 100;
}

export function roundReps(v: number): number {
    return Math.round(v);
}

/** A weight is a positive fraction; zero is not a weight, it is bodyweight. */
export function validWeight(v: number): number | null {
    if (!Number.isFinite(v)) return null;
    if (v <= 0 || v > 600) return null;
    return roundWeight(v);
}

/** A rep count is a whole number above zero. */
export function validReps(v: number): number | null {
    if (!Number.isFinite(v)) return null;
    const r = Math.round(v);
    if (r <= 0 || r > 600) return null;
    return r;
}

export function trimNum(n: number): string {
    return String(Math.round(n * 100) / 100);
}

/** «25 كجم × 8», «وزن الجسم × 8», or «45 ث» for a hold.
 *
 * A loaded set goes through the app's own fmtLoad, so a set reads the same on
 * this screen, in the log and in the history. Bodyweight is the one case it does
 * not cover, and a hold has its own unit. */
export function setText(
    v: { weight: number | null; reps: number | null; bodyweight: boolean },
    unit: Unit,
    seconds: boolean,
    lang: Lang,
    words: { bw: string; sec: string },
): string {
    const reps = v.reps === null ? 0 : v.reps;
    if (seconds) return `${reps} ${words.sec}`;
    if (v.bodyweight || v.weight === null || v.weight <= 0) return `${words.bw} × ${reps}`;
    return fmtLoad(v.weight, reps, unit, false, lang);
}

export function clamp(v: number, lo: number, hi: number): number {
    return Math.min(hi, Math.max(lo, v));
}

/** The heaviest work set this exercise has in the sessions before this one, in
 *  kilograms, which is the unit the log keeps. Null when there is no history. */
export function bestBefore(history: Session[], exId: string): { weight: number; reps: number } | null {
    let best: { weight: number; reps: number } | null = null;
    for (const session of history) {
        for (const entry of session.entries) {
            if (entry.exId !== exId) continue;
            for (const set of entry.sets) {
                if (!set.done || set.kind === 'warmup') continue;
                if (!best || set.weight > best.weight || (set.weight === best.weight && set.reps > best.reps)) {
                    best = { weight: set.weight, reps: set.reps };
                }
            }
        }
    }
    return best;
}

/** «رقم قياسي»: the sets in this session that beat everything before them.
 *
 *  A first session for an exercise is a first time, not a record: with no earlier
 *  session there is nothing to beat, so nothing is claimed. */
export function recordsIn(
    session: Session,
    history: Session[],
    lang: Lang,
    unit: Unit,
    words: { bw: string; sec: string },
): GymRecord[] {
    const out: GymRecord[] = [];
    for (const entry of session.entries) {
        const ex = EX_BY_ID[entry.exId];
        const before = bestBefore(history, entry.exId);
        if (!before) continue;
        let top: { weight: number; reps: number } | null = null;
        for (const set of entry.sets) {
            if (!set.done || set.kind === 'warmup') continue;
            if (set.weight > before.weight && (!top || set.weight > top.weight)) top = { weight: set.weight, reps: set.reps };
        }
        if (!top) continue;
        out.push({
            name: ex ? ex.name[lang] : entry.exId,
            text: setText({ weight: toDisplay(top.weight, unit), reps: top.reps, bodyweight: top.weight <= 0 },
                unit, ex ? ex.unit === 'sec' : false, lang, words),
        });
    }
    return out;
}
