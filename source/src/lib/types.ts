export type Lang = 'en' | 'ar';
export type ThemeMode = 'system' | 'light' | 'dark';
export type Unit = 'kg' | 'lb';

export type GroupId = 'chest' | 'back' | 'shoulders' | 'biceps' | 'triceps' | 'quads' | 'hams' | 'glutes' | 'calves' | 'forearms' | 'core' | 'cardio';
export type EquipId = 'barbell' | 'dumbbell' | 'machine' | 'cable' | 'bodyweight' | 'band' | 'kettlebell' | 'other';
export type Level = 'beginner' | 'intermediate' | 'advanced';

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

export type Settings = {
    lang: Lang;
    theme: ThemeMode;
    unit: Unit;
    defaultRest: number;
    activeSet: number;
    sound: boolean;
    vibrate: boolean;
    barStep: number;
};

export type SetLog = { reps: number; weight: number; rir: number; at: number; done: boolean };
export type SessionEntry = { exId: string; sets: SetLog[]; target: [number, number]; rest: number; active: number };
export type Session = { id: string; at: number; end?: number; name: string; entries: SessionEntry[] };

export type TemplateEntry = { exId: string; sets: number; warmup: number; reps: [number, number]; weight: number; rest: number; active: number };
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

export const GROUPS: GroupId[] = ['chest', 'back', 'shoulders', 'biceps', 'triceps', 'quads', 'hams', 'glutes', 'calves', 'forearms', 'core', 'cardio'];
export const EQUIPMENT: EquipId[] = ['barbell', 'dumbbell', 'machine', 'cable', 'bodyweight', 'band', 'kettlebell', 'other'];
export const LEVELS: Level[] = ['beginner', 'intermediate', 'advanced'];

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

export const DEFAULT_SETTINGS: Settings = {
    lang: 'en', theme: 'system', unit: 'kg', defaultRest: 120, activeSet: 40,
    sound: true, vibrate: true, barStep: 2.5,
};
