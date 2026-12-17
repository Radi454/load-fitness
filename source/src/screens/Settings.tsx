import React, { useEffect, useState } from 'react';
import { Btn, Card, Chip, Num, Seg, Toggle } from '../ui';
import { useDB } from '../lib/store';
import { parseBackup } from '../lib/storage';
import type { ImportMode } from '../lib/storage';
import { sampleData } from '../lib/sample';
import { NUTRITION } from '../lib/features';
import { nutritionPorts } from '../lib/nutrition-ports';
import { NutritionSettingsRow } from '../features/nutrition/ui';
import { GymDefaultsCard } from '../features/workout/ui';
import { EQUIPMENT, LEVELS } from '../lib/types';
import type { Lang, Level, Place, Settings, ThemeMode, Unit } from '../lib/types';
import type { ShellProps } from '../App';
import { eqLabel, lvLabel } from './shared';
import { countPhrase } from '../i18n';
import { AdvancedSyncCard, SyncAccountCard } from './SyncAccount';

/* The largest file this app will read as a backup: 8 MB is far above a real
   LOAD file (a few hundred KB at most) and far below what would stall the tab. */
const MAX_BACKUP_BYTES = 8 * 1024 * 1024;

export function SettingsScreen({ t, lang, onBack }: ShellProps & { onBack: () => void }) {
    const db = useDB();
    const s = db.settings;
    const [msg, setMsg] = useState('');
    const [paste, setPaste] = useState('');
    const [importMode, setImportMode] = useState<ImportMode>('merge');
    const [showBackup, setShowBackup] = useState(false);
    const [confirmClear, setConfirmClear] = useState(false);
    const [backupText, setBackupText] = useState('');
    /* Bumped after an import so the nutrition row re-reads the settings it now
       holds: a restored target must show without the person reloading the app. */
    const [nutritionKey, setNutritionKey] = useState(0);
    useEffect(() => {
        if (!showBackup) return;
        let live = true;
        db.exportBackup().then((text) => { if (live) setBackupText(text); }).catch(() => { if (live) setBackupText(''); });
        return () => { live = false; };
    }, [showBackup, db]);
    /* Settings are written onto the newest state, never onto the copy this render
       captured, so a change made while this screen was open is not rolled back. */
    const set = (p: Partial<Settings>) => db.patchSettings(p);

    /* A backup is only a backup if it can be read back. The file is checked
       before the browser is asked to save it, and a failed export says so
       instead of showing the confirmation. */
    const download = async () => {
        setMsg('');
        let text: string;
        try {
            text = await db.exportBackup();
        } catch {
            setMsg(t('exportFailed'));
            return;
        }
        if (!text || !parseBackup(text).ok) { setMsg(t('exportFailed')); return; }
        try {
            const blob = new Blob([text], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `one-more-backup-${new Date().toISOString().slice(0, 10)}.json`;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            window.setTimeout(() => URL.revokeObjectURL(url), 2000);
            setMsg(t('saved'));
        } catch {
            setShowBackup(true);
            setMsg(t('exportFailed'));
        }
    };

    const doImport = async (text: string, mode: ImportMode) => {
        if (text.length > MAX_BACKUP_BYTES) { setMsg(t('fileTooBig')); return; }
        const res = await db.importBackup(text, mode);
        if (!res.ok) {
            /* The nutrition store says which record it refused and why, so the
               person is told that instead of a bare "not readable". */
            setMsg(res.error === 'write' ? t('importWriteFailed')
                : res.error === 'newer' ? t('importNewer')
                : res.error === 'restoreOverHistory' ? t('restoreNeedsEmpty')
                : res.detail ? `${t('importInvalid')} ${res.detail}`
                : t('importInvalid'));
            return;
        }
        setNutritionKey((k) => k + 1);
        if (mode === 'restore') {
            setMsg(t('restored'));
            setPaste('');
            return;
        }
        const a = res.added;
        /* One summary for one operation, nutrition included, so the user can see
           that the typed foods came back with the log. */
        const parts = a ? [
            `${a.sessions} ${t('sessions')}`,
            `${a.templates} ${t('templates')}`,
            `${a.cardio} ${t('cardioLog')}`,
            `${a.foodEntries} ${t('foodEntries')}`,
            `${a.savedMeals} ${t('savedMeals')}`,
            `${a.typedFoods} ${t('typedFoods')}`,
        ] : [];
        setMsg(`${t('mergeAdded')}: ${parts.join(' · ')}`);
        setPaste('');
    };

    const onFile = (file: File | null) => {
        if (!file) return;
        /* Refused on the size the browser already knows, before the file is read
           into memory. */
        if (file.size > MAX_BACKUP_BYTES) { setMsg(t('fileTooBig')); return; }
        const reader = new FileReader();
        reader.onload = () => doImport(String(reader.result || ''), importMode);
        reader.onerror = () => setMsg(t('importInvalid'));
        reader.readAsText(file);
    };

    return <>
        {/* The tab name and the screen name are the same word here, so a kicker
            would print it twice; the title carries the header on its own. */}
        <section className="ld-section">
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
            <div className="ld-chips ld-chipgrid">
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
            <div className="ld-inline ld-inline-stack">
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

        <GymDefaultsCard
            lang={lang}
            unit={s.unit}
            weight={s.defaultWeight}
            reps={s.defaultReps}
            timer={s.measureSetTime}
            keepAwake={!!s.keepAwake}
            restAlert={!!s.restAlert}
            canKeepAwake={typeof navigator !== 'undefined' && 'wakeLock' in navigator}
            canAlert={typeof Notification !== 'undefined'}
            onChange={(patch) => db.patchSettings(patch)}
        />

        <Card>
            <div className="ld-card-h">{t('data')}</div>
            <div className="ld-kv">
                <div><span>{t('storage')}</span><b>{db.backend === 'device' ? t('storageDevice') : db.backend === 'preview' ? t('tempStorage') : t('storageChecking')}</b></div>
                <div><span>{t('kvSessions')}</span><b dir="ltr">{countPhrase(lang, db.sessions.length, 'session')}</b></div>
            </div>
        </Card>

        {NUTRITION ? <NutritionSettingsRow key={nutritionKey} lang={lang} ports={nutritionPorts()} /> : null}

        <SyncAccountCard t={t} lang={lang} />

        <AdvancedSyncCard t={t} />

        <Card>
            <div className="ld-card-h">{t('backup')}</div>
            <p className="ld-note-fine">{t('backupNote')}</p>
            <Btn variant="primary" full onClick={download}>{t('downloadBackup')}</Btn>
            <Btn full onClick={() => setShowBackup(!showBackup)}>{t('copy')}</Btn>
            {showBackup ? <textarea className="ld-input ld-ta" dir="ltr" rows={6} readOnly value={backupText} aria-label={t('backup')} /> : null}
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
                setConfirmClear(false);
                void db.clearTraining().then((out) => {
                    /* The result is what happened, not what was asked for: a device
                       with no account has only the local half, and an account that
                       could not be reached keeps its copy until the next sync. */
                    setMsg(out.accountError
                        ? t('clearedAccountFailed')
                        : !db.session
                            ? t('cleared')
                            : out.queued
                                ? `${t('clearedAccountQueued')} ${countPhrase(lang, out.queued, 'session')}`
                                : t('clearedAccount'));
                });
            }}>{confirmClear ? t('clearAgain') : t('clearTraining')}</Btn>
        </Card>

        <Card>
            <div className="ld-card-h">{t('credits')}</div>
            <p className="ld-p">{t('creditsBody')}</p>
            {/* Attribution lines are all Latin, and in an Arabic paragraph a URL is
                reordered at its trailing slash, so the licence link read
                "/https://creativecommons.org/…". Each line is one isolated LTR run:
                the licence has to be readable as written, not as bidi renders it. */}
            <p className="ld-note-fine"><span dir="ltr">Everkinetic · https://everkinetic.com · CC BY-SA 4.0 · https://creativecommons.org/licenses/by-sa/4.0/</span></p>
            <p className="ld-note-fine"><span dir="ltr">free-exercise-db · https://github.com/yuhonas/free-exercise-db · Unlicense</span></p>
        </Card>
    </>;
}
