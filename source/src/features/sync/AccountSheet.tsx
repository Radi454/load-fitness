/* Account switching with operations still pending (contract §5).
 *
 * Switching is allowed while the outbox is not empty. The pending operations
 * belong to their account and are not sent under another one, so the sheet says
 * how many are waiting and confirms before leaving an account that owes work.
 */

import { useState } from 'react';
import { Btn, Sheet } from '../../ui';
import type { Lang } from '../../lib/types';
import { countPhrase } from '../../i18n';
import type { T } from '../../App';
import { useSync } from './useSync';

export function AccountSheet({ open, onClose, t, lang }: { open: boolean; onClose: () => void; t: T; lang: Lang }) {
    const sync = useSync();
    const [confirmId, setConfirmId] = useState<string | null>(null);
    if (!sync || !sync.current) return null;

    const here = sync.pendingFor(sync.current.id);
    const target = sync.accounts.find((a) => a.id === confirmId) || null;

    const pick = (id: string) => {
        if (id === sync.current?.id) return;
        if (here > 0) { setConfirmId(id); return; }
        void sync.switchTo(id).then(onClose);
    };

    const confirm = (id: string) => {
        setConfirmId(null);
        void sync.switchTo(id).then(onClose);
    };

    if (target) {
        return <Sheet open={open} onClose={() => setConfirmId(null)} title={t('syncSwitchTitle')} subtitle={target.email}>
            <p className="ld-p">{`${countPhrase(lang, here, 'change')} ${t('syncSwitchPending')}`}</p>
            <p className="ld-note-fine">{t('syncSwitchKeep')}</p>
            <Btn variant="primary" size="lg" full onClick={() => confirm(target.id)}>{t('syncSwitchAnyway')}</Btn>
            <Btn variant="ghost" size="lg" full onClick={() => setConfirmId(null)}>{t('cancel')}</Btn>
        </Sheet>;
    }

    return <Sheet open={open} onClose={onClose} title={t('syncAccounts')}>
        <div className="ld-acc-list">
            {sync.accounts.map((a) => {
                const owed = sync.pendingFor(a.id);
                const isMe = a.id === sync.current?.id;
                return <div key={a.id} className={`ld-acc-row${isMe ? ' is-on' : ''}`}>
                    <span className="ld-acc-id">
                        <b>{a.name}</b>
                        <span className="ld-acc-mail" dir="ltr">{a.email}</span>
                        {owed > 0 ? <span className="ld-acc-badge">{countPhrase(lang, owed, 'change')}</span> : null}
                    </span>
                    {isMe
                        ? <span className="ld-acc-on">{t('syncCurrent')}</span>
                        : <Btn size="sm" onClick={() => pick(a.id)}>{t('syncSwitch')}</Btn>}
                </div>;
            })}
        </div>
        <p className="ld-note-fine">{t('syncSwitchHint')}</p>
    </Sheet>;
}
