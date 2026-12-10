import React, { useState } from 'react';
import { Btn, Card, Chip, Num, Seg, Toggle } from '../ui';
import { useDB } from '../lib/store';
import type { ImportMode } from '../lib/storage';
import { sampleData } from '../lib/sample';
import { NUTRITION } from '../lib/features';
import { useNutritionSettings } from '../lib/nutrition-bridge';
import { EQUIPMENT, LEVELS } from '../lib/types';
import type { Lang, Level, Place, Settings, ThemeMode, Unit } from '../lib/types';
import type { ShellProps } from '../App';
import { eqLabel, lvLabel } from './shared';
import { countPhrase } from '../i18n';

export function SettingsScreen({ t, lang, onBack }: ShellProps & { onBack: () => void }) {
    const db = useDB();
    const s = db.settings;
    const [msg, setMsg] = useState('');
    const [paste, setPaste] = useState('');
    const [importMode, setImportMode] = useState<ImportMode>('merge');
    const [showBackup, setShowBackup] = useState(false);
    const [confirmClear, setConfirmClear] = useState(false);
    const set = (p: Partial<Settings>) => db.setSettings({ ...s, ...p });

    const download = () => {
        const text = db.exportBackup();
        try {
            const blob = new Blob([text], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `load-backup-${new Date().toISOString().slice(0, 10)}.json`;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            window.setTimeout(() => URL.revokeObjectURL(url), 2000);
            setMsg(t('saved'));
        } catch {
            setShowBackup(true);
            setMsg('');
        }
    };

    const doImport = (text: string, mode: ImportMode) => {
        const res = db.importBackup(text, mode);
        if (!res.ok) {
            setMsg(res.error === 'newer' ? t('importNewer')
                : res.error === 'restoreOverHistory' ? t('restoreNeedsEmpty')
                : t('importInvalid'));
            return;
        }
        if (mode === 'restore') {
            setMsg(t('restored'));
            setPaste('');
            return;
        }
        const a = res.added;
        setMsg(`${t('mergeAdded')}: ${a ? `${a.sessions} ${t('sessions')} · ${a.templates} ${t('templates')} · ${a.cardio} ${t('cardioLog')}` : ''}`);
        setPaste('');
    };

    const onFile = (file: File | null) => {
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => doImport(String(reader.result || ''), importMode);
        reader.readAsText(file);
    };

    return <>
        <section className="ld-section">
            <div className="ld-section-k">{t('tabSettings')}</div>
            <div className="ld-section-t"><span>{t('settings')}</span></div>
        </section>

        <Card>
            <div className="ld-card-h">{t('language')} · {t('theme')} · {t('units')}</div>
            <Seg label={t('language')} options={[{ id: 'ar', label: 'العربية' }, { id: 'en', label: 'English' }]} value={s.lang} onChange={(v) => set({ lang: v as Lang })} />
            <Seg label={t('theme')} options={[{ id: 'system', label: t('themeSystem') }, { id: 'light', label: t('themeLight') }, { id: 'dark', label: t('themeDark') }]} value={s.theme} onChange={(v) => set({ theme: v as ThemeMode })} />
            <Seg label={t('units')} options={[{ id: 'kg', label: 'kg' }, { id: 'lb', label: 'lb' }]} value={s.unit} onChange={(v) => set({ unit: v as Unit })} />
        </Card>

        <Card>
            <div className="ld-card-h">{t('myEquipment')}</div>
            <div className="ld-chips">
                {EQUIPMENT.map((eq) => (
                    <Chip key={eq} active={s.equipment.includes(eq)} onClick={() => set({ equipment: s.equipment.includes(eq) ? s.equipment.filter((x) => x !== eq) : [...s.equipment, eq] })}>{eqLabel(eq, lang)}</Chip>
                ))}
            </div>
            <div className="ld-inline">
                <div className="ld-inline-l">{t('place')}</div>
                <Seg label={t('place')} options={[{ id: 'gym', label: t('placeGym') }, { id: 'home', label: t('placeHome') }]} value={s.place} onChange={(v) => set({ place: v as Place })} />
            </div>
            <div className="ld-inline">
                <div className="ld-inline-l">{t('sessionLength')}</div>
                <Num value={s.timeMin} onChange={(v) => set({ timeMin: v })} step={5} min={10} max={120} suffix={t('minutesWord')} label={t('sessionLength')} />
            </div>
            <div className="ld-inline">
                <div className="ld-inline-l">{t('levelQ')}</div>
                <Seg label={t('levelQ')} options={LEVELS.map((l) => ({ id: l, label: lvLabel(l as Level, lang) }))} value={s.level} onChange={(v) => set({ level: v as Level })} />
            </div>
        </Card>

        <Card>
            <div className="ld-card-h">{t('rest')} · {t('setTimer')}</div>
            <div className="ld-editgrid">
                <label><span>{t('restSec')}</span><Num value={s.defaultRest} onChange={(v) => set({ defaultRest: v })} step={15} min={0} max={600} label={t('restSec')} /></label>
                <label><span>{t('activeSec')}</span><Num value={s.activeSet} onChange={(v) => set({ activeSet: v })} step={5} min={10} max={180} label={t('activeSec')} /></label>
            </div>
            <Toggle on={s.sound} onChange={(v) => set({ sound: v })} label={t('sound')} />
            <Toggle on={s.vibrate} onChange={(v) => set({ vibrate: v })} label={t('vibration')} />
        </Card>

        <Card>
            <div className="ld-card-h">{t('data')}</div>
            <div className="ld-kv">
                <div><span>{t('storage')}</span><b>{db.backend === 'device' ? t('storageDevice') : db.backend === 'preview' ? t('tempStorage') : t('storageChecking')}</b></div>
                <div><span>{t('kvSessions')}</span><b dir="ltr">{countPhrase(lang, db.sessions.length, 'session')}</b></div>
            </div>
            {db.writeError ? <div className="ld-warn">
                <div className="ld-warn-h">{t('writeFailed')}</div>
                <Btn size="sm" onClick={db.retryWrite}>{t('retry')}</Btn>
            </div> : null}
        </Card>

        {NUTRITION ? <NutritionSettingsCard t={t} /> : null}

        <Card>
            <div className="ld-card-h">{t('backup')}</div>
            <p className="ld-note-fine">{t('backupNote')}</p>
            <Btn variant="primary" full onClick={download}>{t('downloadBackup')}</Btn>
            <Btn full onClick={() => setShowBackup(!showBackup)}>{t('copy')}</Btn>
            {showBackup ? <textarea className="ld-input ld-ta" dir="ltr" rows={6} readOnly value={db.exportBackup()} aria-label={t('backup')} /> : null}
            <div className="ld-filterlabel">{t('importMode')}</div>
            <Seg label={t('importMode')} options={[{ id: 'merge', label: t('mergeBackup') }, { id: 'restore', label: t('restoreBackup') }]}
                value={importMode} onChange={(v) => { setImportMode(v as ImportMode); setMsg(''); }} />
            <p className="ld-note-fine">{importMode === 'restore' ? t('restoreNote') : t('mergeNote')}</p>
            <label className="ld-file">
                <span>{t('importFile')}</span>
                <input type="file" accept="application/json,.json" onChange={(e) => onFile(e.target.files ? e.target.files[0] : null)} />
            </label>
            <textarea className="ld-input ld-ta" dir="ltr" rows={4} value={paste} onChange={(e) => setPaste(e.target.value)} placeholder="{ }" aria-label={t('importFile')} />
            <Btn onClick={() => doImport(paste, importMode)} disabled={!paste.trim()}>{importMode === 'restore' ? t('restoreBackup') : t('mergeBackup')}</Btn>
            {msg ? <p className="ld-msg" role="status">{msg}</p> : null}
        </Card>

        <Card>
            <div className="ld-card-h">{t('sample')}</div>
            <p className="ld-note-fine">{t('sampleDataNote')}</p>
            <Btn onClick={() => { const d = sampleData(); db.replaceAll({ sessions: [...d.sessions, ...db.sessions], body: [...d.body, ...db.body], checkins: [...d.checkins, ...db.checkins], cardio: [...d.cardio, ...db.cardio] }); setMsg(t('saved')); }}>{t('sampleDataBtn')}</Btn>
        </Card>

        <Card>
            <div className="ld-card-h">{t('clearTraining')}</div>
            <p className="ld-note-fine">{t('clearTrainingNote')}</p>
            <Btn variant="danger" full onClick={() => {
                if (!confirmClear) { setConfirmClear(true); return; }
                db.clearTraining();
                setConfirmClear(false);
                setMsg(t('cleared'));
            }}>{confirmClear ? t('clearAgain') : t('clearTraining')}</Btn>
        </Card>

        <Card>
            <div className="ld-card-h">{t('credits')}</div>
            <p className="ld-p">{t('creditsBody')}</p>
            <p className="ld-note-fine">Everkinetic · https://everkinetic.com · CC BY-SA 4.0 · https://creativecommons.org/licenses/by-sa/4.0/</p>
            <p className="ld-note-fine">free-exercise-db · https://github.com/yuhonas/free-exercise-db · Unlicense</p>
        </Card>
    </>;
}

/* The calorie target and the card switch, read from and written to the nutrition
   database. Both are optional: no target means no goal, and the card can be
   hidden without losing anything. */
function NutritionSettingsCard({ t }: { t: ShellProps['t'] }) {
    const { settings, ready, failed, save } = useNutritionSettings();
    if (!ready) return <Card><div className="ld-card-h">{t('nutritionSettings')}</div></Card>;
    return <Card>
        <div className="ld-card-h">{t('nutritionSettings')}</div>
        <p className="ld-note-fine">{t('targetNote')}</p>
        <div className="ld-inline">
            <div className="ld-inline-l">{t('calorieTarget')}</div>
            <Num value={settings.targetKcal ?? 0} onChange={(n) => { void save({ ...settings, targetKcal: n > 0 ? n : null }); }}
                step={50} min={0} max={9000} suffix="kcal" label={t('calorieTarget')} />
        </div>
        <p className="ld-note-fine">{settings.targetKcal ? `${t('targetIs')} ${settings.targetKcal} kcal` : t('noTarget')}</p>
        <div className="ld-inline">
            <div className="ld-inline-l">{t('nutritionCard')}</div>
            <Seg label={t('nutritionCard')} options={[{ id: 'show', label: t('show') }, { id: 'hide', label: t('hide') }]}
                value={settings.showCard ? 'show' : 'hide'}
                onChange={(v) => { void save({ ...settings, showCard: v === 'show' }); }} />
        </div>
        {failed ? <p className="ld-note-fine">{t('writeFailed')}</p> : null}
    </Card>;
}
