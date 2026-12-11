/* The nutrition card on the day screen (plan §2.1): «1,450 من 2,000 سعرة», an
 * optional target, «أضف أكل», «أضف أول أكلة» on an empty day, usable with no
 * target at all, and hideable from settings.
 *
 * It sits under the workout card and reads nothing but its ports. */
import React, { useCallback, useEffect, useState } from 'react';
import type { Lang } from '../../../lib/types';
import type { DayView, NutritionPorts } from './ports';
import { knownTotal } from './ports';
import { Btn, Card } from '../../../ui';
import { Amount, Failure, TargetBar } from './parts';
import { MacroCells } from './QuantityPicker';
import { countWord, nt } from './i18n';
import { keyOf } from './format';
import { failureKind } from './errors';
import { NUTRITION_SCOPE_EVENT } from '../../../lib/nutrition-bridge';

export function NutritionCard({ lang, ports, onOpen, onAdd }: {
    lang: Lang; ports: NutritionPorts; onOpen: () => void; onAdd: () => void;
}) {
    const [view, setView] = useState<DayView | null>(null);
    const [target, setTarget] = useState<number | null>(null);
    const [show, setShow] = useState(true);
    const [failed, setFailed] = useState<'storage_unavailable' | 'failed' | null>(null);
    const [tick, setTick] = useState(0);

    const load = useCallback(async () => {
        setFailed(null);
        try {
            const today = keyOf(ports.now());
            const [settings, day] = await Promise.all([ports.settings.get(), ports.log.day(today)]);
            setShow(settings.showCard);
            setTarget(settings.targetKcal);
            setView(day);
        } catch (e) {
            setFailed(failureKind(e));
        }
    }, [ports]);

    useEffect(() => { void load(); }, [load, tick]);

    /* A different account behind the storage is a different day: re-read rather
       than leave the previous account's numbers on the card. */
    useEffect(() => {
        const onScope = () => setTick((n) => n + 1);
        window.addEventListener(NUTRITION_SCOPE_EVENT, onScope);
        return () => window.removeEventListener(NUTRITION_SCOPE_EVENT, onScope);
    }, []);

    if (!show) return null;

    if (failed) {
        return <Card className="ld-nt-card">
            <div className="ld-card-h">{nt(lang, 'cardKicker')}</div>
            <Failure
                title={failed === 'storage_unavailable' ? nt(lang, 'storageUnavailable') : nt(lang, 'loadFailed')}
                hint={failed === 'storage_unavailable' ? nt(lang, 'storageUnavailableHint') : nt(lang, 'loadFailedHint')}
                retryLabel={nt(lang, 'retry')} onRetry={() => setTick((n) => n + 1)} />
        </Card>;
    }

    const kcal = view?.totals.energy.kcal ?? null;
    const entries = view?.totals.entries ?? 0;
    const empty = view !== null && entries === 0;
    const hasTarget = target !== null && target > 0;
    const over = hasTarget && kcal !== null && kcal > (target as number);

    return <Card className="ld-nt-card">
        <div className="ld-card-hrow">
            <div className="ld-card-h">{nt(lang, 'cardKicker')}</div>
            <button type="button" className="ld-mini-btn" onClick={onOpen}>{nt(lang, 'openLog')}</button>
        </div>

        <div className="ld-nt-card-main">
            <div className="ld-nt-card-kcal">
                <Amount lang={lang} value={kcal} unit="kcal" className="ld-nt-card-big" />
                {hasTarget ? <>
                    <span className="ld-nt-card-of">{nt(lang, 'ofTargetWord')}</span>
                    <Amount lang={lang} value={target} unit="kcal" className="ld-nt-card-target" />
                </> : null}
            </div>
            {empty ? null : <div className="ld-nt-card-sub">
                {view === null
                    ? nt(lang, 'loading')
                    : hasTarget
                        ? `${nt(lang, 'caloriesToday')} · ${nt(lang, 'targetProgress')}`
                        : `${nt(lang, 'noTarget')} · ${nt(lang, 'setTargetHint')}`}
            </div>}
        </div>

        {hasTarget && kcal !== null ? <TargetBar ratio={kcal / (target as number)} over={over} /> : null}
        {over ? <p className="ld-note-fine">{nt(lang, 'overTarget')}</p> : null}
        {view && view.totals.energyBreakdown.fromMacros > 0 ? <p className="ld-note-fine">{nt(lang, 'energyPartlyEstimated')}</p> : null}
        {view && view.totals.energyBreakdown.unknown > 0 ? <p className="ld-note-fine">{nt(lang, 'energyPartlyUnknown')}</p> : null}

        {empty
            ? <p className="ld-note-fine">{nt(lang, 'cardEmptyHint')}</p>
            : view ? <MacroCells lang={lang} amounts={{
                /* Unknown, not zero: see knownTotal in ports.ts. */
                protein_g: knownTotal(view.totals, 'protein_g'),
                carb_g: knownTotal(view.totals, 'carb_g'),
                fat_g: knownTotal(view.totals, 'fat_g'),
            }} /> : null}

        {view && !empty ? <p className="ld-note-fine">
            <bdi className="ld-nt-num">{entries}</bdi> {countWord(lang, entries, 'item')}
            {!hasTarget ? ` · ${nt(lang, 'cardNoTargetHint')}` : ''}
        </p> : null}

        <Btn variant="primary" size="lg" full onClick={onAdd}>{empty ? nt(lang, 'addFirstMeal') : nt(lang, 'addFood')}</Btn>
    </Card>;
}
