/* The numbers the gym screen offers, and the words it puts around them.
 *
 * Everything here is pure: no store, no React, no clock. Seeding a set (draft,
 * then last set today, then settings) is the state lane's rule and lives there;
 * the screen only displays the draft it is given and says where it came from. */
import { fmtLoad } from '../../../lib/plan';
import type { Lang, Unit } from '../../../lib/types';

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
