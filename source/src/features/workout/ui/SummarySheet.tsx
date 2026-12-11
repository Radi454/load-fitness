/* The session summary: what happened, in numbers the person can check.
 *
 * Session time and measured set time are different numbers on purpose. A set
 * logged on the fast path has no measured time, and it says «غير مقاس» rather
 * than showing a zero that would read as an instant set. */
import { Btn, Sheet } from '../../../ui';
import { fmtClock, fmtDuration } from '../../../lib/logic';
import { gt } from './i18n';
import type { GymSummary, GymView } from './types';

export function SummarySheet({ open, view, onClose, onFinish, onDiscard }: {
    open: boolean;
    view: GymView;
    onClose: () => void;
    onFinish: () => void;
    onDiscard: () => void;
}) {
    const s: GymSummary = view.summary;
    const lang = view.lang;
    /* Two different facts, two different readings: no set was measured at all
       reads «غير مقاس», and a measured set never rounds down to 0:00, because a
       zero there would claim a measurement of nothing. */
    const measured = s.measuredSets > 0;
    const measuredText = fmtClock(Math.max(1, Math.round(s.measuredMs / 1000)));
    return <Sheet open={open} onClose={onClose} title={gt(lang, 'summary')}>
        <div className="ld-kv">
            <div><span>{gt(lang, 'totalTime')}</span><b dir="ltr" data-gym="summary-session">{fmtDuration(s.sessionMs)}</b></div>
            <div><span>{gt(lang, 'measuredSets')}</span>
                <b dir="ltr" data-gym="summary-set-time">{measured ? measuredText : gt(lang, 'notMeasured')}</b></div>
            <div><span>{gt(lang, 'restTime')}</span><b dir="ltr" data-gym="summary-rest">{fmtClock(Math.round(s.restMs / 1000))}</b></div>
            <div><span>{gt(lang, 'workSets')}</span><b dir="ltr">{s.workSets}</b></div>
            <div><span>{gt(lang, 'warmupSets')}</span><b dir="ltr">{s.warmupSets}</b></div>
            <div><span>{gt(lang, 'volume')}</span><b dir="ltr">{s.volume} kg</b></div>
            <div><span>{gt(lang, 'exercises')}</span><b dir="ltr">{s.exercises}</b></div>
        </div>
        {s.unmeasuredSets > 0 ? <p className="ld-note-fine">{gt(lang, 'measuredNote')}</p> : null}
        <Btn variant="primary" size="lg" full onClick={onFinish} disabled={view.saving}>{gt(lang, 'finishSession')}</Btn>
        <Btn variant="ghost" full onClick={onClose}>{gt(lang, 'close')}</Btn>
        <Btn variant="danger" full onClick={onDiscard}>{gt(lang, 'discard')}</Btn>
    </Sheet>;
}
