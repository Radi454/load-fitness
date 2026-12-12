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

export function GymDefaultsCard({ lang, unit, weight, reps, timer, keepAwake, restAlert, canKeepAwake, canAlert, onChange }: {
    lang: Lang;
    unit: Unit;
    weight: number;
    reps: number;
    timer: boolean;
    /** Keep the screen awake during a session. Only offered where the device can. */
    keepAwake?: boolean;
    /** An alert when a rest finishes. Only offered where the device can. */
    restAlert?: boolean;
    canKeepAwake: boolean;
    canAlert: boolean;
    onChange: (patch: { defaultWeight?: number; defaultReps?: number; measureSetTime?: boolean; keepAwake?: boolean; restAlert?: boolean }) => void;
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

        {/* Gated on what this device can do: a switch that cannot work is worse
            than no switch, because it promises something the screen cannot keep. */}
        {canKeepAwake ? <>
            <Toggle on={!!keepAwake} onChange={(v) => onChange({ keepAwake: v })} label={t('keepAwake')} />
            <p className="ld-note-fine">{t('keepAwakeHint')}</p>
        </> : null}
        {canAlert ? <>
            <Toggle on={!!restAlert} onChange={(v) => {
                /* The permission is asked for at the moment the person asks for the
                   alert, which is the only moment the browser will grant it. */
                if (v && typeof Notification !== 'undefined' && Notification.permission === 'default') {
                    void Notification.requestPermission();
                }
                onChange({ restAlert: v });
            }} label={t('restAlert')} />
            <p className="ld-note-fine">{t('restAlertHint')}</p>
        </> : <p className="ld-note-fine">{t('restAlertOff')}</p>}
        <PickSheet open={open === 'weight'} lang={lang} title={t('defaultWeight')} values={commonWeights(unit)}
            value={toDisplay(weight, unit)} unitLabel={unit === 'kg' ? t('weightUnit') : 'lb'}
            onPick={(n) => onChange({ defaultWeight: toKg(n, unit) })} onClose={() => setOpen(null)} />
        <PickSheet open={open === 'reps'} lang={lang} title={t('defaultReps')} values={commonReps([8, 12])}
            value={reps} integer
            onPick={(n) => onChange({ defaultReps: n })} onClose={() => setOpen(null)} />
    </Card>;
}
