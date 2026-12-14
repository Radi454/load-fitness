/* ⓘ next to the exercise name: how to do this movement.
 *
 * A bottom sheet with the licensed drawing the app already ships (Everkinetic,
 * CC BY-SA 4.0, adapted), the steps, the muscles it works and the mistakes that
 * cost people the set. It reads and closes; it never touches the session, so
 * closing it lands on the same set with the same numbers and a clock that never
 * stopped. */
import { Figure, Sheet } from '../../../ui';
import { MUSCLE_LABEL } from '../../../lib/types';
import type { Exercise, Lang } from '../../../lib/types';
import { gt } from './i18n';

export function InfoSheet({ open, ex, lang, onClose }: {
    open: boolean;
    ex: Exercise | null;
    lang: Lang;
    onClose: () => void;
}) {
    if (!open || !ex) return null;
    const t = (k: string) => gt(lang, k);
    const join = (list: string[]) => list.map((m) => (MUSCLE_LABEL[m] ? MUSCLE_LABEL[m][lang] : m)).join(lang === 'ar' ? '، ' : ', ');
    return <Sheet open={open} onClose={onClose} title={ex.name[lang]} subtitle={t('howTo')}>
        <div className="gb-info-art"><Figure ex={ex} height={210} /></div>
        <p className="gb-info-credit">{t('mediaCredit')}</p>

        <div className="gb-info-kv">
            <span>{t('muscles')}</span>
            <b>{join(ex.primary)}{ex.secondary.length ? ` · ${join(ex.secondary)}` : ''}</b>
        </div>

        <h3 className="gb-info-h">{t('steps')}</h3>
        <ol className="gb-info-list">{ex.steps[lang].map((s, i) => <li key={i}>{s}</li>)}</ol>

        <h3 className="gb-info-h">{t('mistakes')}</h3>
        <ul className="gb-info-list is-warn">{ex.mistakes[lang].map((s, i) => <li key={i}>{s}</li>)}</ul>
    </Sheet>;
}
