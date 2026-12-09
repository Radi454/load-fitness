import React, { useMemo, useState } from 'react';
import { Btn, Card, Chip } from '../ui';
import { useDB } from '../lib/store';
import { EXERCISES, EX_BY_ID } from '../data/exercises';
import { needsMet, metaOf } from '../data/extra';
import { searchExercises } from '../lib/search';
import { estimateMinutes } from '../lib/plan';
import type { EquipId, GroupId, TemplateEntry } from '../lib/types';
import { EQUIPMENT, GROUPS } from '../lib/types';
import type { ShellProps } from '../App';
import { ExerciseCard, ExerciseSheet, eqLabel, gLabel } from './shared';
import { countPhrase } from '../i18n';

export function Library({ t, lang, startSession }: ShellProps) {
    const db = useDB();
    const [q, setQ] = useState('');
    const [group, setGroup] = useState<GroupId | 'all'>('all');
    const [eq, setEq] = useState<EquipId | 'all'>('all');
    const [mineOnly, setMineOnly] = useState(false);
    const [open, setOpen] = useState<string | null>(null);
    const [added, setAdded] = useState<string[]>([]);

    const list = useMemo(() => {
        let base = EXERCISES.filter((e) => e.group !== 'cardio');
        if (group !== 'all') base = base.filter((e) => e.group === group);
        if (eq !== 'all') base = base.filter((e) => e.eq === eq);
        if (mineOnly) base = base.filter((e) => needsMet(metaOf(e).needs, db.settings.equipment));
        return searchExercises(base, q);
    }, [q, group, eq, mineOnly, db.settings.equipment]);

    const add = (id: string) => {
        if (added.includes(id)) { setAdded(added.filter((x) => x !== id)); return; }
        setAdded([...added, id]);
    };

    const entries: TemplateEntry[] = added.map((id) => {
        const ex = EX_BY_ID[id];
        return { exId: id, sets: 3, warmup: 1, reps: ex.reps, weight: 0, rest: ex.rest, active: db.settings.activeSet };
    });

    return <>
        <Card>
            <input className="ld-input" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('searchHint')} aria-label={t('search')} />
            <div className="ld-chips">
                <Chip active={group === 'all'} onClick={() => setGroup('all')}>{t('all')}</Chip>
                {GROUPS.filter((g) => g !== 'cardio').map((g) => <Chip key={g} active={group === g} onClick={() => setGroup(g)}>{gLabel(g, lang)}</Chip>)}
            </div>
            <div className="ld-chips">
                <Chip active={eq === 'all'} onClick={() => setEq('all')}>{t('equipment')}: {t('all')}</Chip>
                {EQUIPMENT.map((k) => <Chip key={k} active={eq === k} onClick={() => setEq(k)}>{eqLabel(k, lang)}</Chip>)}
            </div>
            <div className="ld-chips">
                <Chip active={mineOnly} onClick={() => setMineOnly(!mineOnly)}>{t('myEquipment')}</Chip>
            </div>
            <div className="ld-count">{countPhrase(lang, list.length, 'exercise')}</div>
        </Card>

        {list.length ? <div className="ld-exlist">
            {list.map((e) => <ExerciseCard key={e.id} ex={e} lang={lang} t={t} onOpen={() => setOpen(e.id)} />)}
        </div> : <Card><p className="ld-p">{t('noResults')}</p></Card>}

        {added.length ? <div className="ld-addbar">
            <div className="ld-addbar-txt">{countPhrase(lang, added.length, 'exercise')} · {countPhrase(lang, estimateMinutes(entries), 'minute')}</div>
            <Btn variant="primary" onClick={() => { startSession(entries, t('yourWorkout')); setAdded([]); }}>{t('startWorkout')}</Btn>
        </div> : null}

        <ExerciseSheet ex={open ? EX_BY_ID[open] : null} lang={lang} t={t} onClose={() => setOpen(null)}
            added={!!open && added.includes(open)} onAdd={() => { if (open) { add(open); setOpen(null); } }} />
    </>;
}
