/* The calorie target, set where the person notices it is missing.
 *
 * Settings has the same control, and this is not a second source of truth: it
 * writes through the same `ports.settings.setTarget`, which writes into whatever
 * scope the device is reading (the account's database when signed in, the
 * device's own when not). The card and the log offer it because an account with
 * no target is the normal first state of every new account, and a screen that
 * only says "no target" leaves the person to find Settings on their own.
 *
 * The value is parsed by path B (`ports.parseAmount`) and stored by path B; this
 * sheet only carries the text and reports what happened. */
import React, { useEffect, useState } from 'react';
import type { Lang } from '../../../lib/types';
import { Field, Sheet } from './parts';
import { nt } from './i18n';
import type { NutritionPorts } from './ports';

export function TargetSheet({ open, onClose, lang, ports, target, onSaved }: {
    open: boolean; onClose: () => void; lang: Lang; ports: NutritionPorts;
    /** The target in force now, so the sheet opens on it instead of empty. */
    target: number | null;
    onSaved?: (kcal: number | null) => void;
}) {
    const [draft, setDraft] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        if (!open) return;
        setDraft(target === null ? '' : String(target));
        setError(null);
        setBusy(false);
    }, [open, target]);

    const save = async (raw: string) => {
        const text = raw.trim();
        const parsed = text ? ports.parseAmount(text) : null;
        if (text && parsed === null) {
            setError(nt(lang, 'targetInvalid'));
            return;
        }
        setBusy(true);
        setError(null);
        try {
            await ports.settings.setTarget(parsed);
            onSaved?.(parsed);
            onClose();
        } catch {
            setError(nt(lang, 'settingsFailed'));
        } finally {
            setBusy(false);
        }
    };

    return <Sheet open={open} onClose={onClose} closeLabel={nt(lang, 'close')} title={nt(lang, 'targetTitle')}>
        <p className="ld-note-fine">{nt(lang, 'targetHint')}</p>
        <Field label={nt(lang, 'targetTitle')} hint={nt(lang, 'targetPromptB')}>
            <input className="ld-input" type="text" inputMode="numeric" value={draft}
                placeholder={nt(lang, 'targetPlaceholder')} aria-label={nt(lang, 'targetTitle')}
                onChange={(e) => setDraft(e.target.value)} />
        </Field>
        {error ? <p className="ld-nt-err" role="alert">{error}</p> : null}
        <div className="ld-nt-actions">
            {target !== null ? <button type="button" className="ld-btn ld-btn-quiet" disabled={busy}
                onClick={() => { void save(''); }}>{nt(lang, 'clearTarget')}</button> : null}
            <button type="button" className="ld-btn ld-btn-primary" disabled={busy}
                onClick={() => { void save(draft); }}>{busy ? nt(lang, 'loading') : nt(lang, 'save')}</button>
        </div>
    </Sheet>;
}
