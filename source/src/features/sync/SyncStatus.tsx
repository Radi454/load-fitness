import { useState } from 'react';
import { Btn, Card } from '../../ui';
import type { Lang } from '../../lib/types';
import { countPhrase } from '../../i18n';
import type { T } from '../../App';
import { useSync } from './useSync';
import { AccountSheet } from './AccountSheet';

/* Numbers keep Latin digits in Arabic, the same choice fmtDate makes. */
function clock(t: number, lang: Lang): string {
    try {
        return new Date(t).toLocaleTimeString(lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB', { hour: '2-digit', minute: '2-digit' });
    } catch {
        return new Date(t).toISOString().slice(11, 16);
    }
}

/** The one-line state strip under the header: saved, waiting, synced, failed. */
export function SyncBar({ t, lang }: { t: T; lang: Lang }) {
    const sync = useSync();
    if (!sync || !sync.current) return null;
    const view = sync.view;
    const label = sync.busy ? t('syncBusy') : t(view.labelKey);
    /* The label already says which state this is, so the second line only adds
       what the label cannot: how much is owed, or why the send failed. */
    const detail = view.state === 'failed' && view.detailKey
        ? t(view.detailKey)
        : view.pending > 0
            ? countPhrase(lang, view.pending, 'change')
            : '';

    return <div className={`ld-syncbar is-${view.state}`}>
        <span className="ld-sync-dot" aria-hidden="true" />
        <span className="ld-sync-t" role="status" aria-live="polite">{label}</span>
        {detail ? <span className="ld-sync-n">{detail}</span> : null}
        {view.retryable ? <Btn size="sm" className="ld-sync-btn" onClick={() => { void sync.syncNow(); }}>{t('retry')}</Btn> : null}
    </div>;
}

/** The Settings card: state, account, what is owed, and the way to the accounts sheet. */
export function SyncCard({ t, lang }: { t: T; lang: Lang }) {
    const sync = useSync();
    const [open, setOpen] = useState(false);
    if (!sync || !sync.current) return null;
    const view = sync.view;
    const label = sync.busy ? t('syncBusy') : t(view.labelKey);
    const detail = view.detailKey ? t(view.detailKey) : '';

    return <Card>
        <div className="ld-card-h">{t('syncTitle')}</div>
        <div className="ld-kv">
            <div><span>{t('syncAccount')}</span><b dir="ltr">{sync.current.email}</b></div>
            <div><span>{t('syncTitle')}</span><b>{label}</b></div>
            <div><span>{t('syncPending')}</span><b>{countPhrase(lang, view.pending, 'change')}</b></div>
            <div><span>{t('syncLastSynced')}</span><b>{sync.lastSyncedAt ? clock(sync.lastSyncedAt, lang) : t('syncNever')}</b></div>
        </div>
        {detail ? <p className="ld-note-fine">{detail}</p> : null}
        <div className="ld-inline">
            <Btn onClick={() => { void sync.syncNow(); }} disabled={sync.busy || !sync.online}>{t('syncNow')}</Btn>
            <Btn onClick={() => setOpen(true)}>{t('syncAccounts')}</Btn>
        </div>
        {sync.port.kind === 'fake' ? <p className="ld-note-fine">{t('syncTestPort')}</p> : null}
        <AccountSheet open={open} onClose={() => setOpen(false)} t={t} lang={lang} />
    </Card>;
}
