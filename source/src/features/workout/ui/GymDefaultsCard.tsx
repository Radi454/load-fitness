/* Settings → workout: the weight and reps a set starts from, and whether the set
 * timer is on. The fast path stays the default; the timer is the opt-in.
 *
 * This card is props-only on purpose: the three fields live in the shared
 * Settings type, which the state lane owns. Settings.tsx renders it with the
 * values it holds and writes them back through patchSettings. */
import React from 'react';
import { Card, Toggle } from '../../../ui';
import { gt } from './i18n';
import { commonWeights, trimNum } from './gym';
import { toDisplay, toKg } from '../../../lib/logic';
import { PickSheet } from './PickSheet';
import { commonReps } from './gym';
import type { Lang, Unit } from '../../../lib/types';

export function GymDefaultsCard({ lang, unit, weight, reps, timer, onChange }: {
    lang: Lang;
    unit: Unit;
    weight: number;
    reps: number;
    timer: boolean;
    onChange: (patch: { defaultWeight?: number; defaultReps?: number; measureSetTime?: boolean }) => void;
}) {
    const [open, setOpen] = React.useState<'weight' | 'reps' | null>(null);
    const t = (k: string) => gt(lang, k);
    return <Card>
        <div className="ld-card-h">{t('defaultsTitle')}</div>
        <div className="ld-gm-defaults">
            <button type="button" className="ld-gm-pick" onClick={() => setOpen('weight')}
                aria-label={`${t('defaultWeight')}: ${trimNum(toDisplay(weight, unit))}`}>
                <span className="ld-gm-pick-k">{t('defaultWeight')}</span>
                <span className="ld-gm-pick-v" dir="ltr">{trimNum(toDisplay(weight, unit))}<span className="ld-gm-pick-u">{unit === 'kg' ? t('weightUnit') : 'lb'}</span></span>
            </button>
            <button type="button" className="ld-gm-pick" onClick={() => setOpen('reps')}
                aria-label={`${t('defaultReps')}: ${reps}`}>
                <span className="ld-gm-pick-k">{t('defaultReps')}</span>
                <span className="ld-gm-pick-v" dir="ltr">{reps}</span>
            </button>
        </div>
        <p className="ld-note-fine">{t('defaultsHint')}</p>
        <Toggle on={timer} onChange={(v) => onChange({ measureSetTime: v })} label={t('timerOn')} />
        <p className="ld-note-fine">{t('timerHint')}</p>
        <PickSheet open={open === 'weight'} lang={lang} title={t('defaultWeight')} values={commonWeights(unit)}
            value={toDisplay(weight, unit)} unitLabel={unit === 'kg' ? t('weightUnit') : 'lb'}
            onPick={(n) => onChange({ defaultWeight: toKg(n, unit) })} onClose={() => setOpen(null)} />
        <PickSheet open={open === 'reps'} lang={lang} title={t('defaultReps')} values={commonReps([8, 12])}
            value={reps} integer
            onPick={(n) => onChange({ defaultReps: n })} onClose={() => setOpen(null)} />
    </Card>;
}
