import type { Lang } from '../../../lib/types';

const en = {
    focus: 'Focus mode', ready: 'Ready', work: 'Work', rest: 'Rest', summary: 'Summary',
    back: 'Exit focus mode', exitQuestion: 'Exit focus mode?', exitNote: 'Your logged sets stay in this session.', stay: 'Stay in focus mode', plan: 'Session list', info: 'Exercise technique', close: 'Close', moreOptions: 'Timer options',
    warmup: 'Warm-up', workSet: 'Work set', warmups: 'Warm-ups', workSets: 'Work sets',
    readyClock: 'Planned duration', workClock: 'Elapsed time', restClock: 'Time left', doneClock: 'Total time',
    start: 'Start set', log: 'Log set', saving: 'Saving…', pause: 'Pause', resume: 'Resume',
    paused: 'Paused', restOver: 'Rest complete', skipRest: 'Skip rest',
    nextSet: 'Go to next set', seeSummary: 'See summary', finalRest: 'Last set recorded',
    next: 'Up next',
    setSaved: 'Set saved', undo: 'Undo', edit: 'Edit values', restEdit: 'Edit rest',
    weight: 'Weight', reps: 'Reps', duration: 'Duration', custom: 'Custom value',
    apply: 'Apply', cancel: 'Cancel', last: 'Last time', useLast: 'Use again', defaults: 'Using your workout defaults',
    effort: 'Effort · optional', rir: 'Reps left (RIR)', clear: 'Not set', rirHelp: 'How many more reps could you have done?',
    audio: 'Sound at rest end', vibrate: 'Vibrate at rest end', awake: 'Keep screen awake',
    currentRestOnly: 'Applies to this rest only unless you set a new default.', makeDefault: 'Also save as default',
    technique: 'How to do it', mistakes: 'Common mistakes', muscles: 'Muscles worked',
    noStills: 'No approved Gym Bro stills for this exercise yet.', details: 'More details',
    planDone: 'Done', planCurrent: 'Current', planNext: 'Upcoming', planSkipped: 'Skipped',
    advance: 'Bring forward', swap: 'Swap', skip: 'Skip', chooseSwap: 'Choose a replacement',
    noSwaps: 'No replacement matches your equipment.', skipQuestion: 'Skip this exercise?',
    skipNote: 'Sets you already logged stay in your session.', shorten: 'Shorten session',
    shortenNote: 'Only sets you haven’t started can change. Anything logged stays in your session.',
    minutesLeft: 'Minutes left', review: 'Review changes', estimate: 'Estimated time left',
    applyChanges: 'Apply changes', changeTime: 'Change time', noChanges: 'No changes to apply.',
    complete: 'Session complete', exercises: 'Exercises', skipped: 'Skipped', timeSplit: 'Time breakdown',
    summaryNow: 'Session summary', backToSet: 'Back to the set',
    workTime: 'Work time', restTime: 'Rest time', logged: 'Logged sets', records: 'Personal records',
    noRecords: 'No personal records for this session.', noSets: 'No sets were logged.', finish: 'Done',
    kg: 'kg', lb: 'lb', sec: 'sec', min: 'min', body: 'Bodyweight',
};

const ar: Record<keyof typeof en, string> = {
    focus: 'وضع التركيز', ready: 'جاهز', work: 'شغل', rest: 'راحة', summary: 'ملخص',
    back: 'اخرج من وضع التركيز', exitQuestion: 'تخرج من وضع التركيز؟', exitNote: 'المجموعات اللي اتسجّلت هتفضل في الحصة دي.', stay: 'كمّل في وضع التركيز', plan: 'قائمة الحصة', info: 'شرح التكنيك', close: 'إغلاق', moreOptions: 'خيارات المؤقت',
    warmup: 'إحماء', workSet: 'مجموعة أساسية', warmups: 'مجموعات الإحماء', workSets: 'مجموعات أساسية',
    readyClock: 'المدة المخططة', workClock: 'وقت الشغل', restClock: 'الوقت المتبقي', doneClock: 'الوقت الإجمالي',
    start: 'ابدأ المجموعة', log: 'سجّل المجموعة', saving: 'جاري الحفظ…', pause: 'وقّف مؤقتًا', resume: 'كمّل',
    paused: 'متوقف مؤقتًا', restOver: 'الراحة خلصت', skipRest: 'تخطّى الراحة',
    nextSet: 'روح للمجموعة الجاية', seeSummary: 'شوف الملخص', finalRest: 'آخر مجموعة اتسجلت',
    next: 'اللي جاي',
    setSaved: 'اتسجلت', undo: 'تراجع', edit: 'عدّل القيم', restEdit: 'عدّل الراحة',
    weight: 'الوزن', reps: 'العدّات', duration: 'المدة', custom: 'رقم مخصص',
    apply: 'طبّق', cancel: 'إلغاء', last: 'آخر مرة', useLast: 'استخدم آخر مرة', defaults: 'من إعدادات التمرين',
    effort: 'المجهود · اختياري', rir: 'العدّات اللي كانت فاضلة (RIR)', clear: 'من غير تحديد', rirHelp: 'كان ممكن تعمل كام عدّة كمان؟',
    audio: 'صوت عند نهاية الراحة', vibrate: 'اهتزاز عند نهاية الراحة', awake: 'خلّي الشاشة منوّرة',
    currentRestOnly: 'التعديل للراحة دي بس، إلا لو حفظته كافتراضي.', makeDefault: 'احفظه كافتراضي كمان',
    technique: 'طريقة التمرين', mistakes: 'أخطاء شائعة', muscles: 'العضلات المستهدفة',
    noStills: 'مفيش صور Gym Bro معتمدة للتمرين ده لسه.', details: 'تفاصيل أكتر',
    planDone: 'خلص', planCurrent: 'دلوقتي', planNext: 'جاي', planSkipped: 'اتخطّى',
    advance: 'قدّم', swap: 'بدّل', skip: 'تخطّى', chooseSwap: 'اختار تمرين بديل',
    noSwaps: 'مفيش تمرين بديل يناسب معداتك.', skipQuestion: 'تتخطّى التمرين ده؟',
    skipNote: 'المجموعات اللي اتسجلت هتفضل في الحصة.', shorten: 'اختصر الحصة',
    shortenNote: 'التغيير للمجموعات اللي لسه ما بدأتش. اللي اتسجل هيفضل في الحصة.',
    minutesLeft: 'الوقت الباقي بالدقايق', review: 'راجع التغييرات', estimate: 'الوقت المتبقي المتوقع',
    applyChanges: 'طبّق التغييرات', changeTime: 'غيّر الوقت', noChanges: 'مفيش تغييرات تتطبّق.',
    complete: 'الحصة خلصت', exercises: 'تمارين', skipped: 'تمارين اتخطّت', timeSplit: 'تقسيم الوقت',
    summaryNow: 'ملخص الحصة', backToSet: 'رجوع للمجموعة',
    workTime: 'وقت الشغل', restTime: 'وقت الراحة', logged: 'المجموعات المسجّلة', records: 'الأرقام القياسية',
    noRecords: 'مفيش أرقام قياسية في الحصة دي.', noSets: 'مفيش مجموعات اتسجّلت.', finish: 'تم',
    kg: 'كجم', lb: 'رطل', sec: 'ث', min: 'دقيقة', body: 'وزن الجسم',
};

export type FocusCopy = Record<keyof typeof en, string>;
export const focusCopy = (lang: Lang): FocusCopy => lang === 'ar' ? ar : en;
export const setLabel = (lang: Lang, index: number, total: number) =>
    lang === 'ar' ? `مجموعة ${index} من ${total}` : `Set ${index} of ${total}`;
type CountKind = 'exercises' | 'workSets' | 'warmupSets' | 'skipped' | 'sets';
const arCounts: Record<CountKind, [string, string, string, string, string]> = {
    exercises: ['مفيش تمارين', 'تمرين واحد', 'تمرينين', 'تمارين', 'تمرين'],
    workSets: ['مفيش مجموعات أساسية', 'مجموعة أساسية واحدة', 'مجموعتين أساسيتين', 'مجموعات أساسية', 'مجموعة أساسية'],
    warmupSets: ['مفيش إحماء', 'مجموعة إحماء واحدة', 'مجموعتين إحماء', 'مجموعات إحماء', 'مجموعة إحماء'],
    skipped: ['مفيش تخطّي', 'تمرين واحد اتخطّى', 'تمرينين اتخطّوا', 'تمارين اتخطّت', 'تمرين اتخطّى'],
    sets: ['مفيش مجموعات', 'مجموعة واحدة', 'مجموعتين', 'مجموعات', 'مجموعة'],
};
export function arCount(kind: CountKind, count: number): { numeral?: number; text: string } {
    const forms = arCounts[kind];
    if (count === 0 || count === 1 || count === 2) return { text: forms[count] };
    const withinHundred = count % 100;
    return { numeral: count, text: forms[withinHundred >= 3 && withinHundred <= 10 ? 3 : 4] };
}
export function progressLabel(lang: Lang, done: number, total: number): string {
    if (lang === 'en') return `${done} of ${total} ${total === 1 ? 'set' : 'sets'} logged`;
    if (total === 2) return `${done} من ${total} مجموعتين مسجلتين`;
    const withinHundred = total % 100;
    const noun = total === 0 || (withinHundred >= 3 && withinHundred <= 10) ? 'مجموعات مسجلة' : 'مجموعة مسجلة';
    return `${done} من ${total} ${noun}`;
}
export function clockText(seconds: number): string {
    const s = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
    const pair = (n: number) => String(n).padStart(2, '0');
    /* One clock, one shape, on both session screens and in every total: m:ss with
       both fields two digits wide (0:15 and 00:15 were two spellings of the same
       fifteen seconds, and the acceptance run read the wrong one). */
    const tail = `${pair(Math.floor(s / 60) % 60)}:${pair(s % 60)}`;
    return s < 3600 ? tail : `${Math.floor(s / 3600)}:${tail}`;
}
