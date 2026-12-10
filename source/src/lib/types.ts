export type Lang = 'en' | 'ar';
export type ThemeMode = 'system' | 'light' | 'dark';
export type Unit = 'kg' | 'lb';
export type Place = 'gym' | 'home';

export type GroupId = 'chest' | 'back' | 'shoulders' | 'biceps' | 'triceps' | 'quads' | 'hams' | 'glutes' | 'calves' | 'forearms' | 'core' | 'cardio';
/* 'other' covers exercises whose kit is not a selectable equipment chip (a plate, a rope).
   It is not part of EQUIPMENT, so it never appears as a filter choice. */
export type EquipId = 'barbell' | 'dumbbell' | 'bench' | 'machine' | 'cable' | 'pullup-bar' | 'kettlebell' | 'band' | 'bodyweight' | 'other';
export type NeedId = 'barbell' | 'dumbbell' | 'bench' | 'incline-bench' | 'machine' | 'cable' | 'pullup-bar' | 'kettlebell' | 'band' | 'surface' | 'plate';
export type Level = 'beginner' | 'intermediate' | 'advanced';
export type Pattern = 'hpush' | 'vpush' | 'hpull' | 'vpull' | 'squat' | 'hinge' | 'lunge' | 'core' | 'arms' | 'shoulders' | 'calves' | 'other';

export type Exercise = {
    id: string;
    ek?: string;
    icon?: string;
    group: GroupId;
    eq: EquipId;
    level: Level;
    primary: string[];
    secondary: string[];
    tier: 1 | 2 | 3;
    why: { en: string; ar: string };
    reps: [number, number];
    unit: 'reps' | 'sec';
    rest: number;
    name: { en: string; ar: string };
    steps: { en: string[]; ar: string[] };
    mistakes: { en: string[]; ar: string[] };
};

/** Editorial metadata added for the LOAD launch build, kept apart from the library records. */
export type ExMeta = {
    needs: NeedId[];
    pattern: Pattern;
    /** Arabic and English search synonyms, as typed in the gym. */
    syn: string[];
    /** True when the drawing shows the closest available frame rather than this exact movement. */
    artNote?: boolean;
    perSide?: boolean;
};

export type Settings = {
    lang: Lang;
    theme: ThemeMode;
    unit: Unit;
    defaultRest: number;
    activeSet: number;
    sound: boolean;
    vibrate: boolean;
    barStep: number;
    /** What the trainee has access to. Used by the session builder. */
    equipment: EquipId[];
    place: Place;
    timeMin: number;
    level: Level;
    onboarded: boolean;
    planId: string | null;
    planDay: number;
    planCycle: number;
    nutrition: { targetKcal: number | null; showCard: boolean };
};

export type SetLog = { reps: number; weight: number; rir: number; at: number; done: boolean; kind: 'warmup' | 'work' };
export type SessionEntry = { exId: string; sets: SetLog[]; target: [number, number]; rest: number; active: number };
export type Session = { id: string; at: number; end?: number; name: string; entries: SessionEntry[]; planId?: string; planDay?: number };

export type TemplateEntry = { exId: string; sets: number; warmup: number; reps: [number, number]; weight: number; rest: number; active: number; alt?: string };
export type Template = { id: string; name: string; at: number; entries: TemplateEntry[] };

export type BodyEntry = { d: string; w?: number; bf?: number };
export type Checkin = { d: string; sleep?: number; fatigue?: number; soreness?: number };
export type CardioEntry = { id: string; at: number; kind: string; min: number; km?: number; speed?: number; incline?: number; hr?: number; rpe?: number };

export type Phase = 'work' | 'rest' | 'ready';
export type Active = {
    session: Session;
    ex: number;
    set: number;
    phase: Phase;
    endsAt: number | null;
    pausedLeft: number | null;
    startedAt: number;
};

export type ProgramDay = { id: string; name: { en: string; ar: string }; entries: TemplateEntry[] };
export type Program = {
    id: string;
    name: { en: string; ar: string };
    desc: { en: string; ar: string };
    level: Level;
    equipment: EquipId[];
    minutes: number;
    days: ProgramDay[];
};

export type Snapshot = {
    settings: Settings;
    sessions: Session[];
    templates: Template[];
    body: BodyEntry[];
    checkins: Checkin[];
    cardio: CardioEntry[];
    active: Active | null;
    updatedAt: number;
};

export const GROUPS: GroupId[] = ['chest', 'back', 'shoulders', 'biceps', 'triceps', 'quads', 'hams', 'glutes', 'calves', 'forearms', 'core', 'cardio'];
export const EQUIPMENT: EquipId[] = ['barbell', 'dumbbell', 'bench', 'machine', 'cable', 'pullup-bar', 'kettlebell', 'band', 'bodyweight'];
export const LEVELS: Level[] = ['beginner', 'intermediate', 'advanced'];
export const NEEDS: NeedId[] = ['barbell', 'dumbbell', 'bench', 'incline-bench', 'machine', 'cable', 'pullup-bar', 'kettlebell', 'band', 'surface', 'plate'];

export const MUSCLE_LABEL: Record<string, { en: string; ar: string }> = {
    pecs: { en: 'Chest', ar: 'الصدر' },
    lats: { en: 'Lats', ar: 'اللاتس' },
    midback: { en: 'Mid-back', ar: 'وسط الظهر' },
    traps: { en: 'Traps', ar: 'الترابيس' },
    erectors: { en: 'Erectors', ar: 'أسفل الظهر' },
    frontdelts: { en: 'Front delts', ar: 'الكتف الأمامي' },
    sidedelts: { en: 'Side delts', ar: 'الكتف الجانبي' },
    reardelts: { en: 'Rear delts', ar: 'الكتف الخلفي' },
    biceps: { en: 'Biceps', ar: 'البايسبس' },
    brachialis: { en: 'Brachialis', ar: 'العضدية' },
    triceps: { en: 'Triceps', ar: 'الترايسبس' },
    quads: { en: 'Quads', ar: 'الفخذ الأمامي' },
    hams: { en: 'Hamstrings', ar: 'الفخذ الخلفي' },
    glutes: { en: 'Glutes', ar: 'المؤخرة' },
    calves: { en: 'Calves', ar: 'السمانة' },
    forearms: { en: 'Forearms', ar: 'الساعد' },
    abs: { en: 'Abs', ar: 'البطن' },
    obliques: { en: 'Obliques', ar: 'الجانبية' },
    conditioning: { en: 'Conditioning', ar: 'اللياقة' },
};

/* Nutrition settings the shell owns: the optional calorie goal and whether the
   card shows on Today. Shape is the shared contract in
   features/nutrition/contracts/backup.ts, so a restore carries them. */
export type { NutritionSettings } from '../features/nutrition/contracts/backup';
export const DEFAULT_NUTRITION = { targetKcal: null as number | null, showCard: true };

export const DEFAULT_SETTINGS: Settings = {
    lang: 'en', theme: 'system', unit: 'kg', defaultRest: 120, activeSet: 40,
    sound: true, vibrate: true, barStep: 2.5,
    equipment: ['barbell', 'dumbbell', 'bench', 'machine', 'cable', 'pullup-bar', 'kettlebell', 'band', 'bodyweight'],
    place: 'gym', timeMin: 45, level: 'beginner', onboarded: false,
    planId: null, planDay: 0, planCycle: 1,
    nutrition: { ...DEFAULT_NUTRITION },
};
