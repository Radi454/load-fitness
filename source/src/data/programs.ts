import type { Program, TemplateEntry } from '../lib/types';

export type ProgramEntry = TemplateEntry & { alt?: string };

export type ProgramDayFull = { id: string; name: { en: string; ar: string }; entries: ProgramEntry[] };

function e(exId: string, sets: number, lo: number, hi: number, rest: number, alt?: string): ProgramEntry {
    return { exId, sets, warmup: 1, reps: [lo, hi], weight: 0, rest, active: 40, alt };
}

export const PROGRAMS: Program[] = [
    {
        id: 'full-body-3',
        name: { en: 'Full body · 3 days', ar: 'جسم كامل · ٣ أيام' },
        desc: {
            en: 'Three full-body sessions a week (A, B, C) for anyone training three days. Every session covers a squat, a push, a pull and the trunk, so a missed day costs less than in a split.',
            ar: 'ثلاث حصص جسم كامل أسبوعياً (A، B، C) لمن يتدرب ثلاثة أيام. كل حصة فيها سكوات ودفع وسحب وجذع، فتفويت يوم أقل تأثيراً من التقسيم.',
        },
        level: 'beginner',
        equipment: ['dumbbell', 'bench'],
        minutes: 45,
        days: [
            {
                id: 'A', name: { en: 'Full body A', ar: 'جسم كامل A' },
                entries: [
                    e('goblet-squat', 3, 8, 12, 105, 'bodyweight-squat'),
                    e('incline-dumbbell-press', 3, 8, 12, 150, 'push-up'),
                    e('one-arm-dumbbell-row', 3, 8, 12, 120, 'reverse-grip-row'),
                    e('lateral-raise', 2, 12, 15, 75),
                    e('forearm-plank', 3, 30, 45, 60),
                ],
            },
            {
                id: 'B', name: { en: 'Full body B', ar: 'جسم كامل B' },
                entries: [
                    e('romanian-deadlift', 3, 8, 10, 150, 'glute-bridge'),
                    e('lat-pulldown-overhand', 3, 10, 12, 120, 'pull-up'),
                    e('dumbbell-shoulder-press', 3, 8, 12, 120, 'incline-push-up'),
                    e('dumbbell-curl', 2, 10, 12, 75),
                    e('crunch', 3, 12, 15, 60),
                ],
            },
            {
                id: 'C', name: { en: 'Full body C', ar: 'جسم كامل C' },
                entries: [
                    e('bulgarian-split-squat', 3, 8, 10, 120, 'dumbbell-lunge'),
                    e('dumbbell-bench', 3, 8, 12, 150, 'push-up'),
                    e('seated-cable-row', 3, 10, 12, 120, 'one-arm-dumbbell-row'),
                    e('triceps-pushdown', 2, 10, 15, 75, 'bench-dip'),
                    e('standing-calf-raise', 3, 12, 15, 60),
                ],
            },
        ],
    },
    {
        id: 'upper-lower-4',
        name: { en: 'Upper / lower · 4 days', ar: 'علوي/سفلي · ٤ أيام' },
        desc: {
            en: 'Four days split into upper and lower sessions (upper A, lower A, upper B, lower B). Each muscle is trained twice a week with one heavy and one moderate session.',
            ar: 'أربعة أيام مقسمة إلى حصص علوي وسفلي (علوي A، سفلي A، علوي B، سفلي B). كل عضلة تُدرَّب مرتين أسبوعياً، مرة ثقيلة ومرة متوسطة.',
        },
        level: 'intermediate',
        equipment: ['barbell', 'dumbbell', 'bench', 'machine', 'cable'],
        minutes: 60,
        days: [
            {
                id: 'UA', name: { en: 'Upper A', ar: 'علوي A' },
                entries: [
                    e('bench-press', 4, 5, 8, 180, 'dumbbell-bench'),
                    e('one-arm-dumbbell-row', 4, 8, 10, 120, 'seated-cable-row'),
                    e('dumbbell-shoulder-press', 3, 8, 10, 120, 'barbell-shoulder-press'),
                    e('lat-pulldown-overhand', 3, 10, 12, 105, 'pull-up'),
                    e('barbell-curl', 2, 10, 12, 75, 'dumbbell-curl'),
                    e('rope-pushdown', 2, 10, 12, 75, 'triceps-pushdown'),
                ],
            },
            {
                id: 'LA', name: { en: 'Lower A', ar: 'سفلي A' },
                entries: [
                    e('barbell-squat', 4, 5, 8, 180, 'leg-press'),
                    e('romanian-deadlift', 3, 8, 10, 150, 'glute-bridge'),
                    e('leg-press', 3, 10, 12, 120, 'bulgarian-split-squat'),
                    e('seated-leg-curl', 3, 10, 12, 90, 'lying-leg-curl'),
                    e('standing-calf-raise', 4, 10, 15, 60),
                    e('forearm-plank', 3, 40, 60, 60),
                ],
            },
            {
                id: 'UB', name: { en: 'Upper B', ar: 'علوي B' },
                entries: [
                    e('incline-dumbbell-press', 4, 8, 10, 150, 'incline-barbell-press'),
                    e('pull-up', 4, 6, 10, 150, 'v-bar-pulldown'),
                    e('pec-deck', 3, 12, 15, 90, 'dumbbell-fly'),
                    e('seated-cable-row', 3, 10, 12, 105, 't-bar-row'),
                    e('lateral-raise', 3, 12, 15, 75),
                    e('hammer-curl', 2, 10, 12, 75),
                ],
            },
            {
                id: 'LB', name: { en: 'Lower B', ar: 'سفلي B' },
                entries: [
                    e('barbell-hip-thrust', 4, 8, 12, 150, 'glute-bridge'),
                    e('bulgarian-split-squat', 3, 8, 10, 120, 'dumbbell-lunge'),
                    e('lying-leg-curl', 3, 10, 12, 90, 'seated-leg-curl'),
                    e('leg-extension', 3, 12, 15, 90),
                    e('seated-calf-raise', 4, 12, 15, 60),
                    e('cable-crunch', 3, 12, 15, 75, 'crunch'),
                ],
            },
        ],
    },
];

export const PROGRAM_BY_ID: Record<string, Program> = PROGRAMS.reduce<Record<string, Program>>((acc, p) => { acc[p.id] = p; return acc; }, {});

export function programDays(programId: string | null): ProgramDayFull[] {
    const p = programId ? PROGRAM_BY_ID[programId] : null;
    return p ? (p.days as ProgramDayFull[]) : [];
}
