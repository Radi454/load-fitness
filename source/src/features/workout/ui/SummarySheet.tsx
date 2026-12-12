/* The session summary: what happened, in numbers the person can check.
 *
 * Three numbers answer the question the person actually has: how long the
 * session took, how many working sets went in, and whether anything beat what
 * they had done before. Everything else the log keeps lives in history, which
 * this sheet links to instead of repeating.
 *
 * Session time and measured set time are different numbers on purpose. A set
 * with no measured time says «غير مقاس» rather than showing a zero that would
 * read as an instant set. */
import { Btn, Sheet } from '../../../ui';
import { fmtClock, fmtDuration } from '../../../lib/logic';
import { gt } from './i18n';
import type { GymSummary, GymView } from './types';

export function SummarySheet({ open, view, onClose, onFinish, onDiscard, onHistory }: {
    open: boolean;
    view: GymView;
    onClose: () => void;
    onFinish: () => void;
    onDiscard: () => void;
    onHistory: () => void;
}) {
    const s: GymSummary = view.summary;
    const lang = view.lang;
    /* Two different facts, two different readings: no set was measured at all
       reads «غير مقاس», and a measured set never rounds down to 0:00, because a
       zero there would claim a measurement of nothing. */
    const measured = s.measuredSets > 0;
    const measuredText = fmtClock(Math.max(1, Math.round(s.measuredMs / 1000)));
    return <Sheet open={open} onClose={onClose} title={gt(lang, 'summary')}>
        <div className="gb-sum">
            <div className="gb-sum-main">
                <div className="gb-sum-k">{gt(lang, 'totalTime')}</div>
                <div className="gb-sum-v" dir="ltr" data-gym="summary-session">{fmtDuration(s.sessionMs)}</div>
            </div>
            <div className="gb-sum-row">
                <div>
                    <div className="gb-sum-k">{gt(lang, 'workSets')}</div>
                    <div className="gb-sum-n" dir="ltr">{s.workSets}</div>
                </div>
                <div>
                    <div className="gb-sum-k">{gt(lang, 'restTime')}</div>
                    <div className="gb-sum-n" dir="ltr" data-gym="summary-rest">{fmtClock(Math.round(s.restMs / 1000))}</div>
                </div>
                <div>
                    <div className="gb-sum-k">{gt(lang, 'measuredSets')}</div>
                    <div className="gb-sum-n" dir="ltr" data-gym="summary-set-time">{measured ? measuredText : gt(lang, 'notMeasured')}</div>
                </div>
            </div>
        </div>

        <div className={`gb-sum-record${view.records.length ? ' is-on' : ''}`}>
            <div className="gb-sum-k">{gt(lang, 'record')}</div>
            {view.records.length
                ? view.records.map((r, i) => <div key={i} className="gb-sum-record-l"><b>{r.name}</b> · {r.text}</div>)
                : <div className="gb-sum-record-l">{gt(lang, 'noRecord')}</div>}
        </div>

        <div className="ld-kv">
            <div><span>{gt(lang, 'warmupSets')}</span><b dir="ltr">{s.warmupSets}</b></div>
            <div><span>{gt(lang, 'volume')}</span><b dir="ltr">{s.volume} kg</b></div>
            <div><span>{gt(lang, 'exercises')}</span><b dir="ltr">{s.exercises}</b></div>
        </div>
        {s.unmeasuredSets > 0 ? <p className="ld-note-fine">{gt(lang, 'measuredNote')}</p> : null}

        <Btn variant="ghost" full onClick={onHistory}>{gt(lang, 'openHistory')}</Btn>
        <Btn variant="primary" size="lg" full onClick={onFinish} disabled={view.saving}>{gt(lang, 'finishSession')}</Btn>
        <Btn variant="ghost" full onClick={onClose}>{gt(lang, 'close')}</Btn>
        <Btn variant="danger" full onClick={onDiscard}>{gt(lang, 'discard')}</Btn>
    </Sheet>;
}
