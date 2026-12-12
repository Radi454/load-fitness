/* Gym-mode session strings.
 *
 * Kept in this folder, the same way the nutrition UI keeps its own, so the
 * workout screen can be reviewed and merged on its own branch without editing
 * the app's shared i18n.ts.
 *
 * Rules this file keeps:
 * - Latin digits 0-9 everywhere, Arabic words around them.
 * - Arabic is Egyptian, the register the rest of LOAD uses.
 * - The English names for the two set actions stay exactly 'Start set',
 *   'Log set', 'Pause' and 'Skip rest': the existing specs drive them by name. */
import type { Lang } from '../../../lib/types';

type Row = [string, string];

const T: Record<string, Row> = {
    /* ---- the top of the screen ---- */
    sessionTime: ['Session time', 'وقت الحصة'],
    setsDone: ['done', 'خلصت'],

    /* ---- the set ---- */
    setOf: ['Set {i} of {n}', 'مجموعة {i} من {n}'],
    workingSet: ['Working set', 'مجموعة عمل'],
    warmupSet: ['Warm-up', 'إحماء'],
    weight: ['Weight', 'الوزن'],
    reps: ['Reps', 'العدّات'],
    seconds: ['Seconds', 'ثواني'],
    pickWeight: ['Pick the weight', 'اختار الوزن'],
    pickReps: ['Pick the reps', 'اختار العدّات'],
    common: ['Common numbers', 'أرقام شائعة'],
    customWeight: ['Custom weight', 'وزن مخصص'],
    customReps: ['Custom reps', 'عدد مخصص'],
    bodyweight: ['Bodyweight', 'وزن الجسم'],
    bodyweightHint: ['No added weight', 'من غير وزن زيادة'],
    weightUnit: ['kg', 'كجم'],
    repsWord: ['reps', 'عدّة'],
    repsUnit: ['reps', 'عدّات'],
    secWord: ['sec', 'ث'],

    /* ---- where the numbers came from, and last time ---- */
    fromDraft: ['Your choice for this set', 'اختيارك للمجموعة دي'],
    fromSession: ['From your last set today', 'من آخر مجموعة النهارده'],
    fromLast: ['From last time', 'من آخر مرة'],
    fromSettings: ['From your settings', 'من الإعدادات'],
    fromTarget: ['From the exercise target', 'من هدف التمرين'],
    lastTime: ['Last time', 'آخر مرة'],
    useLast: ['Use last time', 'استخدم آخر مرة'],
    firstTime: ['First time for this exercise', 'أول مرة للتمرين ده'],

    /* ---- the one action ---- */
    startSet: ['Start set', 'ابدأ المجموعة'],
    confirmSet: ['Confirm', 'تأكيد'],
    confirmHint: ['Rest is running. Change the numbers if you need to.', 'الراحة شغالة. عدّل الأرقام لو محتاج.'],
    finishSet: ['Finish set', 'خلصت المجموعة'],
    logSet: ['Log set', 'سجّل المجموعة'],
    saving: ['Saving…', 'بيتحفظ…'],
    saved: ['Set saved.', 'تم حفظ المجموعة.'],
    savedTemp: ['Set kept in this tab only.', 'المجموعة محفوظة في التاب ده بس.'],
    pause: ['Pause', 'وقّف المؤقت'],
    resume: ['Resume', 'كمّل المؤقت'],
    setTimer: ['Set time', 'وقت المجموعة'],
    notMeasured: ['Not measured', 'غير مقاس'],

    /* ---- rest ---- */
    resting: ['Rest', 'راحة'],
    restTitle: ['Rest time', 'وقت الراحة'],
    restOver: ['Rest over', 'الراحة خلصت'],
    add30: ['+30', '+30'],
    skipRest: ['Skip rest', 'تخطَّ الراحة'],
    startNext: ['Start the next set', 'ابدأ المجموعة التالية'],
    nextUp: ['Next: {name}', 'اللي جاي: {name}'],
    finishSession: ['Finish session', 'إنهاء الحصة'],
    summaryShort: ['Session summary', 'ملخص الحصة'],

    /* ---- the set screen, Glacier Blue ---- */
    more: ['More', 'المزيد'],
    setOptions: ['Set options', 'خيارات المجموعة'],
    next: ['Next', 'التالي'],
    undo: ['Undo', 'تراجع'],
    record: ['Record', 'رقم قياسي'],
    noRecord: ['No record in this session', 'مفيش رقم قياسي في الحصة دي'],
    history: ['Details in history', 'التفاصيل في السجل'],
    openHistory: ['Open history', 'افتح السجل'],
    keepAwake: ['Keep the screen awake', 'خلّي الشاشة صاحية'],
    keepAwakeHint: ['The screen stays on while a session is running. This device supports it.', 'الشاشة تفضل صاحية طول الحصة. الجهاز ده بيدعمها.'],
    restAlert: ['Rest finished alert', 'تنبيه آخر الراحة'],
    restAlertHint: ['A notification when the rest is over, so you can look away.', 'إشعار لما الراحة تخلص، تقدر تبعد عن الشاشة.'],
    restAlertOff: ['This device does not support notifications.', 'الجهاز ده مش بيدعم الإشعارات.'],
    mediaCredit: ['Exercise art: Everkinetic, CC BY-SA 4.0', 'رسوم التمرين: Everkinetic، رخصة CC BY-SA 4.0'],
    draftBadge: ['Draft', 'مسودة'],
    draftMediaCredit: ['Draft art: Gym Bro Batch 01 prototype. Not production-approved.', 'رسم مسودة: نموذج Gym Bro Batch 01 المبدئي. غير معتمد للإنتاج.'],
    motionPending: ['Motion clip: waiting for approved footage.', 'مقطع الحركة: مستني تصوير معتمد.'],

    /* ---- the coach's five reactions (Batch 01 samples) ---- */
    coachHello: ['Ready when you are.', 'مستني إشارتك.'],
    coachRest: ['Rest. Breathe.', 'راحة. خد نفسك.'],
    coachSetSaved: ['Set logged.', 'المجموعة اتسجلت.'],
    coachRecord: ['Best set yet on this exercise.', 'أفضل مجموعة ليك في التمرين ده.'],
    coachComplete: ['Session done. Strong work.', 'خلصت الحصة. عاش.'],
    muscles: ['Muscles', 'العضلات'],
    steps: ['How to do it', 'خطوات الأداء'],
    mistakes: ['Common mistakes', 'أخطاء شائعة'],

    /* ---- the other controls ---- */
    undoLast: ['Undo last set', 'رجّع آخر مجموعة'],
    swap: ['Swap exercise', 'بدّل التمرين'],
    howTo: ['How to do it', 'طريقة الأداء'],
    skipExercise: ['Skip exercise', 'تخطّي التمرين'],
    sessionPlan: ['This session', 'الحصة دي'],

    /* ---- summary ---- */
    summary: ['Session summary', 'ملخص الحصة'],
    totalTime: ['Session time', 'وقت الحصة'],
    measuredSets: ['Measured sets', 'أزمنة المجموعات المقاسة'],
    restTime: ['Rest time', 'وقت الراحة'],
    workSets: ['Work sets', 'مجموعات العمل'],
    warmupSets: ['Warm-up sets', 'مجموعات الإحماء'],
    volume: ['Volume', 'الحجم'],
    exercises: ['Exercises', 'التمارين'],
    close: ['Close', 'قفل'],
    discard: ['Discard the session', 'اترك الحصة'],
    measuredNote: ['Sets logged without the clock show as not measured, never as zero.', 'المجموعات اللي اتسجلت من غير المؤقت بتظهر «غير مقاس»، مش صفر.'],

    /* ---- settings: workout defaults ---- */
    defaultsTitle: ['Weight and reps you start from', 'الوزن والعدّات اللي تبدأ بيهم'],
    defaultWeight: ['Default weight', 'الوزن الافتراضي'],
    defaultReps: ['Default reps', 'العدّات الافتراضية'],
    timerHint: ['Optional. Off means the fast path: log the set in one tap.', 'اختياري. مقفول يعني المسار السريع: تسجّل المجموعة بضغطة.'],
    defaultsHint: ['A set starts from your last set today. These are only the starting point.', 'المجموعة بتبدأ من آخر مجموعة النهارده. دي نقطة البداية بس.'],
    timerOn: ['Measure set time', 'قياس وقت المجموعة'],

    /* ---- pickers ---- */
    done: ['Done', 'تم'],
    badNumber: ['Enter a valid number', 'اكتب رقم صحيح'],
    wholeReps: ['Reps are whole numbers', 'العدّات أعداد صحيحة'],

    /* ---- errors ---- */
    setNotSaved: ['The set was not saved. Try again.', 'المجموعة ماتحفظتش. جرّب تاني.'],
};

export function gt(lang: Lang, key: string): string {
    const row = T[key];
    if (!row) return key;
    return lang === 'ar' ? row[1] : row[0];
}

export function gtFill(lang: Lang, key: string, values: Record<string, string | number>): string {
    let out = gt(lang, key);
    for (const [k, v] of Object.entries(values)) out = out.split(`{${k}}`).join(String(v));
    return out;
}

export const GYM_KEYS = Object.keys(T);
