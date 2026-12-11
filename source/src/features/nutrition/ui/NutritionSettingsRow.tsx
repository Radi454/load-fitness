/* The settings side of the nutrition card (plan §2.1): show or hide the card,
 * and set the optional calorie target.
 *
 * This is the only piece the workout settings screen has to place; the main
 * engineer owns that screen, so the row is exported here and dropped in. */
import React, { useCallback, useEffect, useState } from 'react';
import type { Lang } from '../../../lib/types';
import type { NutritionPorts } from './ports';
import { Field, Sheet } from './parts';
import { latin } from './format';
import { nt, ntFill } from './i18n';
import { NUTRITION_SCOPE_EVENT } from '../../../lib/nutrition-bridge';

export function NutritionSettingsRow({ lang, ports, onErased }: {
    lang: Lang; ports: NutritionPorts;
    /** Optional: the shell can refresh the day after a wipe. */
    onErased?: () => void;
}) {
    const [show, setShow] = useState(true);
    const [target, setTarget] = useState<number | null>(null);
    const [draft, setDraft] = useState('');
    const [open, setOpen] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [savedMsg, setSavedMsg] = useState<string | null>(null);
    const [eraseOpen, setEraseOpen] = useState(false);

    const load = useCallback(async () => {
        try {
            const s = await ports.settings.get();
            setShow(s.showCard);
            setTarget(s.targetKcal);
            setDraft(s.targetKcal === null ? '' : String(s.targetKcal));
        } catch {
            setError(nt(lang, 'settingsFailed'));
        }
    }, [ports, lang]);

    useEffect(() => { void load(); }, [load]);

    /* Another account behind the storage has its own target and card setting, so
       the row re-reads instead of showing the previous account's. */
    useEffect(() => {
        const onScope = () => { void load(); };
        window.addEventListener(NUTRITION_SCOPE_EVENT, onScope);
        return () => window.removeEventListener(NUTRITION_SCOPE_EVENT, onScope);
    }, [load]);

    const toggle = async () => {
        const next = !show;
        setShow(next);
        setError(null);
        try {
            await ports.settings.setShowCard(next);
            setSavedMsg(nt(lang, 'saved'));
        } catch {
            setShow(!next);
            setError(nt(lang, 'settingsFailed'));
        }
    };

    const saveTarget = async (raw: string) => {
        const parsed = raw.trim() ? ports.parseAmount(raw) : null;
        if (raw.trim() && parsed === null) return;
        setBusy(true);
        setError(null);
        try {
            await ports.settings.setTarget(parsed);
            setTarget(parsed);
            setOpen(false);
            setSavedMsg(nt(lang, 'saved'));
        } catch {
            setError(nt(lang, 'settingsFailed'));
        } finally {
            setBusy(false);
        }
    };

    /* The file is the store's; this only hands it to the browser to save. */
    const exportData = async () => {
        setError(null);
        setSavedMsg(null);
        try {
            const { filename, json } = await ports.backup.export();
            const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
            const a = document.createElement('a');
            a.href = url;
            a.download = filename;
            document.body.appendChild(a);
            a.click();
            a.remove();
            window.setTimeout(() => URL.revokeObjectURL(url), 10000);
            setSavedMsg(ntFill(lang, 'exported', { file: filename }));
        } catch {
            setError(nt(lang, 'exportFailed'));
        }
    };

    /* Success is only reported after the store confirms the wipe. */
    const erase = async () => {
        setBusy(true);
        setError(null);
        setSavedMsg(null);
        try {
            await ports.backup.wipe();
            setTarget(null);
            setDraft('');
            setEraseOpen(false);
            setSavedMsg(nt(lang, 'eraseDone'));
            onErased?.();
        } catch {
            setError(nt(lang, 'eraseFailed'));
        } finally {
            setBusy(false);
        }
    };

    return <div className="ld-nt-settings">
        <button type="button" className="ld-toggle-row" aria-pressed={show} onClick={toggle}>
            <span>{nt(lang, 'showCard')}</span>
            <span className={`ld-toggle${show ? ' is-on' : ''}`}><span className="ld-toggle-knob" /></span>
        </button>
        {/* The hint the toggle never explained: hiding the card keeps the log. */}
        <p className="ld-note-fine">{nt(lang, 'showCardHint')}</p>
        <div className="ld-nt-settings-row">
            <div className="ld-nt-settings-txt">
                <div className="ld-nt-settings-h">{nt(lang, 'targetTitle')}</div>
                <div className="ld-note-fine">
                    {target === null ? nt(lang, 'noTarget') : `${latin(target)} ${nt(lang, 'kcalWord')}`}
                </div>
            </div>
            <button type="button" className="ld-btn ld-btn-ghost ld-btn-sm" onClick={() => setOpen(true)}>
                {target === null ? nt(lang, 'setTarget') : nt(lang, 'changeTarget')}
            </button>
        </div>
        <div className="ld-nt-settings-row">
            <div className="ld-nt-settings-txt">
                <div className="ld-nt-settings-h">{nt(lang, 'exportTitle')}</div>
                <div className="ld-note-fine">{nt(lang, 'exportHint')}</div>
            </div>
            <button type="button" className="ld-btn ld-btn-ghost ld-btn-sm" onClick={() => { void exportData(); }}>
                {nt(lang, 'exportAction')}
            </button>
        </div>

        <div className="ld-nt-settings-row">
            <div className="ld-nt-settings-txt">
                <div className="ld-nt-settings-h">{nt(lang, 'eraseTitle')}</div>
                <div className="ld-note-fine">{nt(lang, 'eraseKeeps')}</div>
            </div>
            <button type="button" className="ld-btn ld-btn-ghost ld-btn-sm ld-nt-danger" onClick={() => setEraseOpen(true)}>
                {nt(lang, 'eraseAction')}
            </button>
        </div>

        {error ? <p className="ld-nt-err" role="alert">{error}</p> : null}
        {savedMsg && !error ? <p className="ld-msg">{savedMsg}</p> : null}

        <Sheet open={eraseOpen} onClose={() => setEraseOpen(false)} closeLabel={nt(lang, 'close')} title={nt(lang, 'eraseTitle')}>
            <p className="ld-p">{nt(lang, 'eraseWhat')}</p>
            <p className="ld-p">{nt(lang, 'eraseKeeps')}</p>
            {error ? <p className="ld-nt-err" role="alert">{error}</p> : null}
            <div className="ld-nt-actions">
                <button type="button" className="ld-btn ld-btn-quiet" onClick={() => setEraseOpen(false)}>
                    {nt(lang, 'cancel')}
                </button>
                <button type="button" className="ld-btn ld-btn-primary ld-nt-danger-solid" disabled={busy} onClick={() => { void erase(); }}>
                    {busy ? nt(lang, 'loading') : nt(lang, 'eraseConfirm')}
                </button>
            </div>
        </Sheet>

        <Sheet open={open} onClose={() => setOpen(false)} closeLabel={nt(lang, 'close')} title={nt(lang, 'targetTitle')}>
            <p className="ld-note-fine">{nt(lang, 'targetHint')}</p>
            <Field label={nt(lang, 'targetTitle')} hint={nt(lang, 'targetHint')}>
                <input className="ld-input" type="text" inputMode="numeric" value={draft}
                    placeholder={nt(lang, 'targetPlaceholder')}
                    onChange={(e) => setDraft(e.target.value)} />
            </Field>
            {error ? <p className="ld-nt-err" role="alert">{error}</p> : null}
            <div className="ld-nt-actions">
                <button type="button" className="ld-btn ld-btn-quiet" onClick={() => { setDraft(''); void saveTarget(''); }}>
                    {nt(lang, 'clearTarget')}
                </button>
                <button type="button" className="ld-btn ld-btn-primary" disabled={busy} onClick={() => { void saveTarget(draft); }}>
                    {busy ? nt(lang, 'loading') : nt(lang, 'save')}
                </button>
            </div>
        </Sheet>
    </div>;
}
