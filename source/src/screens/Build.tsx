import React, { useMemo, useState } from 'react';
import { Btn, Card, Chip, Num } from '../ui';
import { useDB } from '../lib/store';
import { EXERCISES, EX_BY_ID } from '../data/exercises';
import { estimateMinutes } from '../lib/plan';
import { uid } from '../lib/logic';
import type { GroupId, Template, TemplateEntry } from '../lib/types';
import { GROUPS } from '../lib/types';
import type { ShellProps } from '../App';
import { ExerciseCard, ExerciseSheet, eqLabel, gLabel } from './shared';
import { countPhrase } from '../i18n';

export function Build({ t, lang, startSession }: ShellProps) {
    const db = useDB();
    const [groups, setGroups] = useState<GroupId[]>(['chest', 'back']);
    const [count, setCount] = useState(5);
    const [draft, setDraft] = useState<TemplateEntry[]>([]);
    const [name, setName] = useState('');
    const [open, setOpen] = useState<string | null>(null);

    const pool = useMemo(() => {
        const base = groups.length ? EXERCISES.filter((e) => groups.includes(e.group) && e.group !== 'cardio') : EXERCISES.filter((e) => e.group !== 'cardio');
        return [...base].sort((a, b) => a.tier - b.tier);
    }, [groups]);

    const autoPick = () => {
        const picked: TemplateEntry[] = [];
        const perGroup = Math.max(1, Math.round(count / Math.max(1, groups.length || 3)));
        (groups.length ? groups : (['chest', 'back', 'quads'] as GroupId[])).forEach((g) => {
            pool.filter((e) => e.group === g).slice(0, perGroup).forEach((e) => picked.push({ exId: e.id, sets: 3, warmup: 1, reps: e.reps, weight: 0, rest: e.rest, active: db.settings.activeSet }));
        });
        setDraft(picked.slice(0, count));
    };

    const patch = (i: number, p: Partial<TemplateEntry>) => setDraft(draft.map((d, k) => (k === i ? { ...d, ...p } : d)));

    const saveTemplate = () => {
        const tp: Template = { id: uid('tpl'), name: name.trim() || `${t('yourWorkout')} ${db.templates.length + 1}`, at: Date.now(), entries: draft };
        db.setTemplates([tp, ...db.templates]);
        setName('');
    };

    const totalSets = draft.reduce((a, d) => a + d.sets + (d.warmup || 0), 0);

    return <>
        <section className="ld-section">
            <div className="ld-section-k">{t('tabBuild')}</div>
            <div className="ld-section-t">
                <span>{t('builderTitle')}</span>
                <span className="ld-section-m">{countPhrase(lang, draft.length, 'exercise')}</span>
            </div>
        </section>

        <Card>
            <div className="ld-card-h">{t('muscles')}</div>
            <div className="ld-chips">
                {GROUPS.filter((g) => g !== 'cardio').map((g) => (
                    <Chip key={g} active={groups.includes(g)} onClick={() => setGroups(groups.includes(g) ? groups.filter((x) => x !== g) : [...groups, g])}>{gLabel(g, lang)}</Chip>
                ))}
            </div>
            <div className="ld-inline">
                <div className="ld-inline-l">{t('howMany')}</div>
                <Num value={count} onChange={setCount} min={1} max={12} label={t('howMany')} />
                <Btn variant="primary" onClick={autoPick}>{t('autoPick')}</Btn>
            </div>
        </Card>

        <Card>
            <div className="ld-card-h">{t('yourWorkout')} · {countPhrase(lang, draft.length, 'exercise')} · {countPhrase(lang, estimateMinutes(draft), 'minute')} · {totalSets} {t('totalSetsWord')}</div>
            {!draft.length ? <p className="ld-p">{t('emptyWorkout')}</p> : null}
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
                            <div className="ld-draft-btns">
                                <Btn size="sm" variant="danger" ariaLabel={t('remove')} onClick={() => setDraft(draft.filter((_, k) => k !== i))}>×</Btn>
                            </div>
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
            <div className="ld-row2">
                <input className="ld-input" placeholder={t('newTemplateName')} value={name} onChange={(e) => setName(e.target.value)} aria-label={t('newTemplateName')} />
                <Btn onClick={saveTemplate} disabled={!draft.length}>{t('saveTemplate')}</Btn>
            </div>
            <Btn variant="primary" size="lg" full disabled={!draft.length} onClick={() => startSession(draft, name.trim() || t('yourWorkout'))}>{t('startWorkout')}</Btn>
        </Card>

        <Card>
            <div className="ld-card-h">{t('exercises')}</div>
            <div className="ld-exlist ld-exlist-compact">
                {pool.slice(0, 30).map((e) => <ExerciseCard key={e.id} ex={e} lang={lang} t={t} onOpen={() => setOpen(e.id)} />)}
            </div>
        </Card>

        <ExerciseSheet ex={open ? EX_BY_ID[open] : null} lang={lang} t={t} onClose={() => setOpen(null)}
            added={!!open && draft.some((d) => d.exId === open)}
            onAdd={() => {
                if (!open) return;
                const ex = EX_BY_ID[open];
                if (draft.some((d) => d.exId === open)) setDraft(draft.filter((d) => d.exId !== open));
                else setDraft([...draft, { exId: open, sets: 3, warmup: 1, reps: ex.reps, weight: 0, rest: ex.rest, active: db.settings.activeSet }]);
                setOpen(null);
            }} />
    </>;
}
