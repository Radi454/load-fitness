/* ⓘ next to the exercise name: how to do this movement.
 *
 * A bottom sheet with the licensed drawing the app already ships (Everkinetic,
 * CC BY-SA 4.0, adapted), the steps, the muscles it works and the mistakes that
 * cost people the set. It reads and closes; it never touches the session, so
 * closing it lands on the same set with the same numbers and a clock that never
 * stopped. */
import { Figure, GridFigure, Sheet } from '../../../ui';
import { MUSCLE_LABEL } from '../../../lib/types';
import type { Exercise, Lang } from '../../../lib/types';
import { clipOf, gridOf } from '../../../data/gym-bro';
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
    /* Three exercises carry a Batch-01 draft poster instead of the Everkinetic
       plate, and the credit under the art names the right source: the batch is
       a prototype nobody approved, so it may not be credited as licensed art.
       The motion slot under the still is empty on purpose: cartoon motion may not
       explain an exercise, and the line says what the slot is waiting for. */
    const draft = clipOf(ex.id);
    /* A grid replaces the still entirely: its six frames are the explanation, so
       the sheet draws the whole sheet rather than one cell of it. */
    const grid = gridOf(ex.id);
    return <Sheet open={open} onClose={onClose} title={ex.name[lang]} subtitle={t('howTo')}>
        <div className="gb-info-art">
            {grid || draft ? <span className="gb-draft-badge">{t('draftBadge')}</span> : null}
            {grid ? <GridFigure grid={grid} full /> : <Figure ex={ex} height={210} />}
        </div>
        {!grid && draft && !draft.demo ? <p className="gb-info-pending">{t('motionPending')}</p> : null}
        <p className="gb-info-credit">{t(grid || draft ? 'draftMediaCredit' : 'mediaCredit')}</p>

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
