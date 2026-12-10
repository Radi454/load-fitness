import React, { useMemo, useState } from 'react';
import { Btn, Card, Chip, Toggle } from '../ui';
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
    const [showFilters, setShowFilters] = useState(false);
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
        <section className="ld-section">
            <div className="ld-section-k">{t('tabLibrary')}</div>
            <div className="ld-section-t">
                <span>{t('exercisesTitle')}</span>
                <span className="ld-section-m">{countPhrase(lang, list.length, 'exercise')}</span>
            </div>
        </section>

        <div className="ld-libbar">
            <input className="ld-input ld-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('searchHint')} aria-label={t('search')} />
            <button type="button" className={`ld-filterbtn${showFilters || eq !== 'all' || mineOnly ? ' is-on' : ''}`} onClick={() => setShowFilters(!showFilters)} aria-expanded={showFilters}>
                <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
                    <path d="M4 7h16M7 12h10M10 17h4" />
                </svg>
                <span>{t('filters')}</span>
            </button>
        </div>

        <div className="ld-groupscroll">
            <Chip active={group === 'all'} onClick={() => setGroup('all')}>{t('all')}</Chip>
            {GROUPS.filter((g) => g !== 'cardio').map((g) => <Chip key={g} active={group === g} onClick={() => setGroup(g)}>{gLabel(g, lang)}</Chip>)}
        </div>

        {showFilters ? <Card>
            <div className="ld-filtergroup">
                <div className="ld-filterlabel">{t('equipment')}</div>
                <div className="ld-chips">
                    <Chip active={eq === 'all'} onClick={() => setEq('all')}>{t('all')}</Chip>
                    {EQUIPMENT.map((k) => <Chip key={k} active={eq === k} onClick={() => setEq(k)}>{eqLabel(k, lang)}</Chip>)}
                </div>
                <Toggle on={mineOnly} onChange={setMineOnly} label={t('myEquipment')} />
            </div>
        </Card> : null}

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
