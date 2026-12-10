import React, { useState } from 'react';
import { Btn, Card, Chip, Seg } from '../ui';
import { useDB } from '../lib/store';
import { EQUIPMENT, LEVELS } from '../lib/types';
import type { EquipId, Lang, Level, Place } from '../lib/types';
import type { T } from '../App';
import { eqLabel, lvLabel } from './shared';

const GYM: EquipId[] = ['barbell', 'dumbbell', 'bench', 'machine', 'cable', 'pullup-bar', 'kettlebell', 'band', 'bodyweight'];
const HOME: EquipId[] = ['dumbbell', 'bench', 'pullup-bar', 'band', 'kettlebell', 'bodyweight'];
const TIMES = [20, 30, 45, 60];

export function FirstRun({ open, onClose, t, lang }: { open: boolean; onClose: () => void; t: T; lang: Lang }) {
    const db = useDB();
    const [place, setPlace] = useState<Place>(db.settings.place);
    const [equipment, setEquipment] = useState<EquipId[]>(db.settings.equipment);
    const [timeMin, setTimeMin] = useState(db.settings.timeMin);
    const [level, setLevel] = useState<Level>(db.settings.level);

    if (!open) return null;

    const finish = (save: boolean) => {
        if (save) db.setSettings({ ...db.settings, place, equipment, timeMin, level, onboarded: true });
        else db.setSettings({ ...db.settings, onboarded: true });
        onClose();
    };

    return <>
        <section className="ld-section">
            <div className="ld-section-k">{t('setup')}</div>
            <div className="ld-section-t"><span>{t('quickSetup')}</span></div>
        </section>

        <Card>
            <p className="ld-p">{t('quickSetupIntro')}</p>

            <div className="ld-inline">
                <div className="ld-inline-l">{t('place')}</div>
                <Seg label={t('place')} options={[{ id: 'gym', label: t('placeGym') }, { id: 'home', label: t('placeHome') }]}
                    value={place} onChange={(v) => { const p = v as Place; setPlace(p); setEquipment(p === 'gym' ? GYM : HOME); }} />
            </div>

            <div className="ld-filterlabel">{t('equipment')}</div>
            <div className="ld-chips">
                {EQUIPMENT.map((eq) => (
                    <Chip key={eq} active={equipment.includes(eq)} onClick={() => setEquipment(equipment.includes(eq) ? equipment.filter((x) => x !== eq) : [...equipment, eq])}>{eqLabel(eq, lang)}</Chip>
                ))}
            </div>

            <div className="ld-inline">
                <div className="ld-inline-l">{t('timeQ')}</div>
                <Seg label={t('timeQ')} options={TIMES.map((m) => ({ id: String(m), label: `${m}` }))} value={String(timeMin)} onChange={(v) => setTimeMin(Number(v))} />
            </div>

            <div className="ld-inline">
                <div className="ld-inline-l">{t('levelQ')}</div>
                <Seg label={t('levelQ')} options={LEVELS.map((l) => ({ id: l, label: lvLabel(l as Level, lang) }))} value={level} onChange={(v) => setLevel(v as Level)} />
            </div>

            <Btn variant="primary" size="lg" full onClick={() => finish(true)}>{t('save')}</Btn>
            <Btn variant="ghost" full onClick={() => finish(false)}>{t('skip')}</Btn>
        </Card>
    </>;
}
