import { EXERCISES } from '../data/exercises';
import { DAY, uid } from './logic';
import type { BodyEntry, CardioEntry, Checkin, GroupId, Session } from './types';

export function sampleData() {
    const now = Date.now();
    const names = ['Push A', 'Pull A', 'Legs A', 'Push B', 'Pull B', 'Legs B'];
    const groups: GroupId[][] = [['chest', 'triceps', 'shoulders'], ['back', 'biceps'], ['quads', 'hams', 'glutes', 'calves'], ['chest', 'shoulders', 'triceps'], ['back', 'biceps', 'core'], ['quads', 'hams', 'core']];
    const sessions: Session[] = [];
    for (let i = 0; i < 18; i += 1) {
        const at = now - i * 2.4 * DAY - (i % 3) * 3600000;
        const gs = groups[i % groups.length];
        const entries = gs.flatMap((g) => EXERCISES.filter((e) => e.group === g).sort((a, b) => a.tier - b.tier).slice(0, 2).map((e) => ({
            exId: e.id, target: e.reps, rest: e.rest, active: 40,
            sets: (() => {
                const base = 12 + (EXERCISES.findIndex((x) => x.id === e.id) % 9) * 5;
                return Array.from({ length: 3 }, (_, k) => ({ reps: e.reps[0] + (k % 3), weight: Math.round((base + (17 - i) * 1.5 + k * 2.5) * 10) / 10, rir: 2, at, done: true, kind: 'work' as const }));
            })(),
        })));
        sessions.push({ id: uid('s'), at, end: at + 3600000, name: names[i % names.length], entries });
    }
    const body: BodyEntry[] = Array.from({ length: 8 }, (_, k) => ({ d: new Date(now - k * 7 * DAY).toISOString().slice(0, 10), w: Math.round((84 - k * 0.4) * 10) / 10, bf: Math.round((19 - k * 0.2) * 10) / 10 }));
    const checkins: Checkin[] = Array.from({ length: 14 }, (_, k) => ({ d: new Date(now - k * DAY).toISOString().slice(0, 10), sleep: 6 + ((k * 7) % 3), fatigue: 2 + (k % 3), soreness: 1 + (k % 3) }));
    const cardio: CardioEntry[] = Array.from({ length: 8 }, (_, k) => ({ id: uid('cd'), at: now - k * 3 * DAY, kind: 'cardio-walk', min: 30 + (k % 4) * 10, km: 3 + (k % 3), hr: 118 + (k % 5), rpe: 5 }));
    return { sessions, body, checkins, cardio };
}
