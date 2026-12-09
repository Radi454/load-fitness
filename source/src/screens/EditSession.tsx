import React, { useMemo, useState } from 'react';
import { Btn, Chip, Num, Sheet, Toggle } from '../ui';
import { useDB } from '../lib/store';
import { EX_BY_ID } from '../data/exercises';
import { metaOf } from '../data/extra';
import { estimateMinutes, swapOptions } from '../lib/plan';
import type { Lang, TemplateEntry } from '../lib/types';
import { EQUIPMENT } from '../lib/types';
import type { T } from '../App';
import { ExerciseCard, eqLabel, gLabel } from './shared';
import { countPhrase } from '../i18n';

export function EditSession({ open, onClose, entries, onApply, onStart, t, lang }: {
    open: boolean; onClose: () => void; entries: TemplateEntry[];
    onApply: (next: TemplateEntry[]) => void; onStart: (next: TemplateEntry[]) => void;
    t: T; lang: Lang;
}) {
    const db = useDB();
    const [draft, setDraft] = useState<TemplateEntry[]>(entries);
    const [equipment, setEquipment] = useState(db.settings.equipment);
    const [minutes, setMinutes] = useState(db.settings.timeMin);
    const [makeDefault, setMakeDefault] = useState(false);
    const [swapAt, setSwapAt] = useState<number | null>(null);

    // Re-seed the sheet each time it opens on a new session.
    const [seed, setSeed] = useState(entries);
    if (open && seed !== entries) { setSeed(entries); setDraft(entries); }

    const totalSets = draft.reduce((a, d) => a + d.sets + (d.warmup || 0), 0);
    const est = estimateMinutes(draft);
    const patch = (i: number, p: Partial<TemplateEntry>) => setDraft(draft.map((d, k) => (k === i ? { ...d, ...p } : d)));

    const persistDefaults = () => {
        if (!makeDefault) return;
        db.setSettings({ ...db.settings, equipment, timeMin: minutes });
    };

    const swapList = useMemo(() => (swapAt === null ? [] : swapOptions(draft[swapAt]?.exId || '', equipment, db.settings.level)), [swapAt, draft, equipment, db.settings.level]);

    return <>
        <Sheet open={open} onClose={onClose} title={t('editSession')}>
            <div className="ld-kv">
                <div><span>{t('sessionLength')}</span><b dir="ltr">{countPhrase(lang, est, 'minute')} ({t('estimated')})</b></div>
                <div><span>{t('totalSets')}</span><b dir="ltr">{totalSets}</b></div>
            </div>

            <h3 className="ld-h3">{t('todayEquipment')}</h3>
            <div className="ld-chips">
                {EQUIPMENT.map((eq) => (
                    <Chip key={eq} active={equipment.includes(eq)} onClick={() => setEquipment(equipment.includes(eq) ? equipment.filter((x) => x !== eq) : [...equipment, eq])}>{eqLabel(eq, lang)}</Chip>
                ))}
            </div>
            <div className="ld-inline">
                <div className="ld-inline-l">{t('todayTime')}</div>
                <Num value={minutes} onChange={setMinutes} step={5} min={10} max={120} suffix={t('minutesWord')} label={t('todayTime')} />
            </div>
            <Toggle on={makeDefault} onChange={setMakeDefault} label={t('saveAsDefault')} />
            {!makeDefault ? <p className="ld-note-fine">{t('thisSessionOnly')}</p> : null}

            <h3 className="ld-h3">{t('weightsSets')}</h3>
            <div className="ld-draft">
                {draft.map((d, i) => {
                    const ex = EX_BY_ID[d.exId];
                    if (!ex) return null;
                    return <div key={`${d.exId}-${i}`} className="ld-draftrow">
                        <div className="ld-draft-head">
                            <div className="ld-draft-txt">
                                <div className="ld-draft-name">{ex.name[lang]}</div>
                                <div className="ld-draft-meta">{gLabel(ex.group, lang)} · {eqLabel(ex.eq, lang)}</div>
                            </div>
                            <Btn size="sm" onClick={() => setSwapAt(i)}>{t('swap')}</Btn>
                            <Btn size="sm" variant="danger" ariaLabel={t('remove')} onClick={() => setDraft(draft.filter((_, k) => k !== i))}>×</Btn>
                        </div>
                        <div className="ld-draft-cfg">
                            <label><span>{t('workSets')}</span><Num value={d.sets} onChange={(v) => patch(i, { sets: v })} min={1} max={10} label={t('workSets')} /></label>
                            <label><span>{t('warmupSets')}</span><Num value={d.warmup} onChange={(v) => patch(i, { warmup: v })} min={0} max={5} label={t('warmupSets')} /></label>
                            <label><span>{t('reps')}</span><Num value={d.reps[0]} onChange={(v) => patch(i, { reps: [v, Math.max(v, d.reps[1])] as [number, number] })} min={1} max={60} label={t('reps')} /></label>
                            <label><span>{t('weight')} ({db.settings.unit})</span><Num value={d.weight} onChange={(v) => patch(i, { weight: v })} step={db.settings.unit === 'kg' ? 2.5 : 5} min={0} max={500} label={t('weight')} /></label>
                            <label><span>{t('restSec')}</span><Num value={d.rest} onChange={(v) => patch(i, { rest: v })} step={15} min={0} max={600} label={t('restSec')} /></label>
                        </div>
                    </div>;
                })}
            </div>
            {!draft.length ? <p className="ld-p">{t('emptyWorkout')}</p> : null}

            <div className="ld-row2">
                <Btn onClick={() => { persistDefaults(); onApply(draft); }} disabled={!draft.length}>{t('save')}</Btn>
                <Btn variant="primary" size="lg" disabled={!draft.length} onClick={() => { persistDefaults(); onStart(draft); }}>{t('applyAndStart')}</Btn>
            </div>
        </Sheet>

        <Sheet open={swapAt !== null} onClose={() => setSwapAt(null)} title={t('swapTitle')}>
            <p className="ld-note-fine">{t('swapKeeps')}</p>
            {swapList.length ? <div className="ld-exlist">
                {swapList.map((ex) => <ExerciseCard key={ex.id} ex={ex} lang={lang} t={t} onOpen={() => {
                    if (swapAt === null) return;
                    const meta = metaOf(ex);
                    setDraft(draft.map((d, k) => (k === swapAt ? { ...d, exId: ex.id, reps: ex.reps, rest: ex.rest, weight: 0, warmup: meta.pattern === 'core' ? 0 : d.warmup } : d)));
                    setSwapAt(null);
                }} />)}
            </div> : <p className="ld-p">{t('noSwap')}</p>}
        </Sheet>
    </>;
}
