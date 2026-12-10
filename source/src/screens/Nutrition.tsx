import React from 'react';
import { Btn, Card } from '../ui';
import type { ShellProps } from '../App';

/* The nutrition page: a separate screen over the four tabs, opened from the
   Today card, so the tabs stay as they are.

   The shell owns the frame and the way back. The body is features/nutrition/ui,
   mounted in the same commit that flips NUTRITION in lib/features.ts; until
   then this screen is unreachable, because the route is only registered when
   the flag is on. */
export function NutritionScreen({ t, go }: ShellProps & { onBack: () => void }) {
    return <>
        <section className="ld-section">
            <div className="ld-section-k">{t('nutritionTitle')}</div>
            <div className="ld-section-t"><span>{t('kcalToday')}</span></div>
        </section>
        <Card>
            <p className="ld-p">{t('nutritionSoon')}</p>
            <Btn full onClick={() => go('today')}>{t('backToToday')}</Btn>
        </Card>
    </>;
}
