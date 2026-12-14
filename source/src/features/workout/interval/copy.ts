import type { Lang } from '../../../lib/types';

const en = {
    mode: 'Interval timer', ready: 'Ready', work: 'Work', rest: 'Rest', summary: 'Summary',
    back: 'Exit interval timer', paused: 'Paused',
    plan: 'Intervals', workField: 'Work', restField: 'Rest', roundsField: 'Rounds',
    tabata: 'Tabata', tabataPlan: '20 / 10 × 8', totalTime: 'Total',
    start: 'Start', pause: 'Pause', resume: 'Resume', skipRound: 'Skip round', skipRest: 'Skip rest',
    workClock: 'Work time left', restClock: 'Rest time left', next: 'Up next', lastRound: 'Last round',
    roundsDone: 'Rounds', total: 'Total time', workTime: 'Work time', restTime: 'Rest time',
    skipped: 'Skipped', perRound: 'Round by round', finish: 'Done', sec: 'sec',
    nothingRecorded: 'Nothing was recorded in this session.',
};

const ar: Record<keyof typeof en, string> = {
    mode: 'مؤقت الفترات', ready: 'جاهز', work: 'شغل', rest: 'راحة', summary: 'ملخص',
    back: 'اخرج من مؤقت الفترات', paused: 'متوقف مؤقتًا',
    plan: 'الفترات', workField: 'الشغل', restField: 'الراحة', roundsField: 'الجولات',
    tabata: 'تاباتا', tabataPlan: '20 / 10 × 8', totalTime: 'الإجمالي',
    start: 'ابدأ', pause: 'وقّف مؤقتًا', resume: 'كمّل', skipRound: 'تخطّى الجولة', skipRest: 'تخطّى الراحة',
    workClock: 'وقت الشغل الباقي', restClock: 'وقت الراحة الباقي', next: 'اللي جاي', lastRound: 'آخر جولة',
    roundsDone: 'الجولات', total: 'الوقت الإجمالي', workTime: 'وقت الشغل', restTime: 'وقت الراحة',
    skipped: 'المتخطّى', perRound: 'جولة بجولة', finish: 'تم', sec: 'ث',
    nothingRecorded: 'مفيش حاجة اتسجلت في الحصة دي.',
};

export type IntervalCopy = Record<keyof typeof en, string>;
export const intervalCopy = (lang: Lang): IntervalCopy => lang === 'ar' ? ar : en;

/** The round in play, one-based, like the focus screen's set position. */
export const roundLabel = (lang: Lang, round: number, rounds: number) =>
    lang === 'ar' ? `جولة ${round} من ${rounds}` : `Round ${round} of ${rounds}`;

/** How much of the block is behind the person, in the progress line above the clock. */
export function roundsProgressLabel(lang: Lang, done: number, total: number): string {
    if (lang === 'en') return `${done} of ${total} ${total === 1 ? 'round' : 'rounds'} done`;
    if (total === 2) return `${done} من جولتين`;
    const withinHundred = total % 100;
    const noun = total === 0 || (withinHundred >= 3 && withinHundred <= 10) ? 'جولات' : 'جولة';
    return `${done} من ${total} ${noun}`;
}

/** A round count the way each language counts it, for the plan's own picker. */
export function roundOption(lang: Lang, count: number): string {
    if (lang === 'en') return `${count} ${count === 1 ? 'round' : 'rounds'}`;
    if (count === 1) return 'جولة واحدة';
    if (count === 2) return 'جولتين';
    const withinHundred = count % 100;
    return `${count} ${withinHundred >= 3 && withinHundred <= 10 ? 'جولات' : 'جولة'}`;
}
