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
    /** Where a set's numbers start when neither the draft nor a logged set has
     *  any: the gym's own default weight in kg and rep count. */
    defaultWeight: number;
    defaultReps: number;
    /** Optional: the set timer is off by default and the fast path is the norm. */
    measureSetTime: boolean;
    /** Optional: keep the screen awake for the whole session, on a device that
     *  supports the Wake Lock API. Absent means off. */
    keepAwake?: boolean;
    /** Optional: an alert when a rest finishes, on a device that supports
     *  notifications. Absent means off. */
    restAlert?: boolean;
    planId: string | null;
    planDay: number;
    planCycle: number;
};

/** One set in the log. The three timing fields are written by the measured path
 *  and left out by the fast path, so a set that was never measured says so
 *  instead of claiming a duration: `startedAt` and `finishedAt` are wall-clock
 *  stamps, and `restMs` is the rest actually taken after it, up to the deadline
 *  or the skip. */
export type SetLog = {
    reps: number;
    weight: number;
    rir: number;
    at: number;
    done: boolean;
    kind: 'warmup' | 'work';
    startedAt?: number;
    finishedAt?: number;
    restMs?: number;
};
export type SessionEntry = {
    exId: string;
    sets: SetLog[];
    target: [number, number];
    rest: number;
    active: number;
    /* Set when the person moved past this exercise without finishing it. The
       sets that were done before the skip stay on the entry, so the summary can
       tell a skipped exercise from one that was partly trained. */
    skippedAt?: number;
    /* The exercise this entry replaced, when it was swapped. Kept so the
       summary and the history can say what was planned and what was done. */
    swappedFrom?: string;
};

/* The interval session's counters (phase B). They live on the Session, not on a
   SetLog: an interval round writes no weight and no reps, and a SetLog is the one
   shape that does. */
export type IntervalRounds = {
    workSec: number;
    restSec: number;
    rounds: number;
    /** A named preset, when the rounds came from one. */
    template?: 'tabata';
};

/** One work round of an interval session, as it was actually run.
 *
 *  It lives on the Session and never becomes a `SetLog`: a round has no weight, no
 *  reps and no RIR, and `SetLog` is the one shape that carries them. `restMs` is
 *  the rest actually taken after this round, up to its deadline or the skip. */
export type IntervalRound = {
    n: number;
    startedAt: number;
    finishedAt: number;
    restMs?: number;
    /** The round ended before its own deadline: «تخطّي» or «إنهاء». */
    skipped?: boolean;
};

export type Session = {
    id: string;
    at: number;
    end?: number;
    name: string;
    entries: SessionEntry[];
    planId?: string;
    planDay?: number;
    /* 'weights' is the default and the only mode an older snapshot can be in.
       An interval session keeps one entry with no sets, so the snapshot rule that
       drops an open session with no entries never sees an empty session. */
    mode?: 'weights' | 'interval';
    rounds?: IntervalRounds;
    /* The rounds of an interval session, as they were run. The weights lane reads
       `entries[].sets` and this lane reads this: one session is one or the other,
       never both. */
    intervalLog?: IntervalRound[];
    /* What «اختصر الحصة» took out of the plan that had not started yet. */
    shortened?: { sets: number; entries: number };
};

export type TemplateEntry = { exId: string; sets: number; warmup: number; reps: [number, number]; weight: number; rest: number; active: number; alt?: string };
export type Template = { id: string; name: string; at: number; entries: TemplateEntry[] };

/** The one session this device is about to run.
 *
 *  اليوم, خططي and «بداية سريعة» used to build their own session from the same
 *  settings: one screen said 27 minutes, the next offered a 41-minute session for
 *  a 20-minute budget, and the shorten button stopped at the two-exercise floor.
 *  There is one draft now, built by one function (lib/plan.ts `nextDraft`), read
 *  and started by every door. The inputs it was built from are its signature: when
 *  the equipment, the level, the time, the set clock or the plan day change, the
 *  draft is rebuilt from the new inputs, and a draft a person changed by hand is
 *  kept until then. */
export type PlanDraft = {
    entries: TemplateEntry[];
    /** The muscle groups it was built from (the picker in خططي). */
    focus: GroupId[];
    /** What seeded the entries: the plan day, or the muscle picker. */
    seed: 'plan' | 'focus';
    /** The plan day it came from, so finishing it moves the plan on. */
    plan?: { id: string; day: number };
    /** The settings it was built from. A draft with another signature is stale. */
    signature: string;
    /** What the person asked for, in minutes. */
    budget: number;
    /** What it takes, from `estimateMinutes`: never a second formula. */
    minutes: number;
    /** False when the budget cannot be met without dropping a rest or a warm-up
     *  set. The screens then say the shortest possible time before the start. */
    fits: boolean;
    /** An exercise was taken out to fit the budget. */
    trimmed: boolean;
    /** A working set was taken out to fit the budget. */
    setsReduced: boolean;
    /** The equipment and the time could not fill the count the time asks for. */
    shortfall?: { requested: number; available: number };
    /** A person changed the list (the edit sheet, or «قصّرها»). */
    edited?: boolean;
    at: number;
};

export type BodyEntry = { d: string; w?: number; bf?: number };
export type Checkin = { d: string; sleep?: number; fatigue?: number; soreness?: number };
export type CardioEntry = { id: string; at: number; kind: string; min: number; km?: number; speed?: number; incline?: number; hr?: number; rpe?: number };

/* `confirm` is the step between finishing a set and recording it: the set's
   duration is fixed, the rest is already running, and the person can still
   change the weight, the reps or the rest before it is written. */
export type Phase = 'work' | 'rest' | 'ready' | 'confirm';

/** What the person has chosen for the set they are on but have not saved yet.
 *  `source` says where the numbers came from, so the screen can show «آخر مرة»
 *  or «الإعدادات» next to them and stop guessing. */
export type SetDraft = {
    weight: number;
    reps: number;
    rir: number;
    bodyweight: boolean;
    source: 'draft' | 'lastSet' | 'lastSession' | 'settings';
};

export type Active = {
    session: Session;
    ex: number;
    set: number;
    phase: Phase;
    /* The rest deadline, in wall-clock milliseconds. Null outside a rest. */
    endsAt: number | null;
    pausedLeft: number | null;
    startedAt: number;
    /* The measured set: when it started and when «خلصت المجموعة» was pressed.
       Null in the fast path, which is what makes a set «غير مقاس». */
    setStartedAt?: number | null;
    setFinishedAt?: number | null;
    /* When the set's clock was paused, if it is paused now. Stored, not kept in the
       component: a paused clock that keeps counting after a reopen is a lie about
       the set's duration. */
    setPausedAt?: number | null;
    /* When the rest that is running now began, and which set it belongs to. The
       exercise index is part of it: the rest after the last set of an exercise
       belongs to that exercise's set, not to the first set of the next one. */
    restStartedAt?: number | null;
    restingEx?: number | null;
    restingSet?: number | null;
    /* The current set's unsaved choice. Survives a lock, a reload and a move
       between screens, because it is part of the snapshot. */
    draft?: SetDraft | null;
    /* The deadline of a timed set (a hold, a carry, a time-based movement), in
       wall-clock milliseconds. Null on a rep set, which counts up from
       `setStartedAt` and has no end. */
    setEndsAt?: number | null;
    /* How long the rest that is running was prescribed for, in milliseconds. The
       deadline is what the countdown reads; this is what the ring is drawn
       against, and it follows «+30» and an edited rest. */
    restTotalMs?: number | null;
    /* Set when the person opened the summary and has not closed it or finished
       the session. The fourth stage of the session, and a fact in the state: a
       reload lands back on the summary, not on a set nobody is doing. */
    summaryAt?: number | null;
    /* The interval session's round, 1-based: the one in front of the person, or the
       one that is running. `endsAt` carries the running phase's deadline, so a
       round is never counted by a timer in a component. */
    round?: number;
    /* Set while the focus screen is open. A fact in the state, so a reload comes
       back to the screen the person was on rather than to the session screen, and
       the shell can step out of the way of a screen that owns the whole phone. */
    focusAt?: number | null;
    /* What «اختصر الحصة» removed from the sets that had not started. Carried into
       the closed Session so the history can say the plan was shortened. */
    shortened?: { sets: number; entries: number } | null;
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
    /** The session this device is about to run. Part of the snapshot, so a draft a
     *  person changed by hand is the same draft after a reload. Local to the
     *  device: it is not in a backup and it is not synced, like the open session. */
    planDraft?: PlanDraft | null;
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
export const DEFAULT_SETTINGS: Settings = {
    lang: 'en', theme: 'system', unit: 'kg', defaultRest: 120, activeSet: 40,
    sound: true, vibrate: true, barStep: 2.5,
    equipment: ['barbell', 'dumbbell', 'bench', 'machine', 'cable', 'pullup-bar', 'kettlebell', 'band', 'bodyweight'],
    place: 'gym', timeMin: 45, level: 'beginner', onboarded: false,
    defaultWeight: 20, defaultReps: 10, measureSetTime: false,
    keepAwake: false, restAlert: false,
    planId: null, planDay: 0, planCycle: 1,
};
