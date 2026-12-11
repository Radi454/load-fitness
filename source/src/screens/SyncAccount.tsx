/* The one screen that signs a device in to sync.
 *
 * It is a card in Settings, because that is where the other per-device decisions
 * live. Three states, and nothing else:
 *
 * - no server: the device is local only. The project URL and its publishable key
 *   are typed here once. Neither is a secret, and the app stores them as the
 *   endpoint, not as a credential.
 * - a server but no session: email and password, sent to the project's Auth
 *   server. What comes back is a session (sync/auth.ts), not a password: the
 *   password is never stored and never kept in state past the request.
 * - a session: who it is, what sync is doing, and a way out.
 *
 * The expired case is the same card with one line changed: the session is gone,
 * the workouts are still on the device, and signing in again puts the queue back
 * to work. Nothing is deleted when a session expires.
 */

import React, { useState } from 'react';
import { Btn, Card } from '../ui';
import { useDB } from '../lib/store';

const STATE_WORD: Record<string, [string, string]> = {
    idle: ['up to date', 'محدَّث'],
    syncing: ['syncing', 'جارٍ المزامنة'],
    offline: ['offline', 'دون اتصال'],
    error: ['sync error', 'خطأ في المزامنة'],
    off: ['local only', 'محلي فقط'],
};

export function SyncAccountCard({ t, lang }: { t: (key: string) => string; lang: string }) {
    const db = useDB();
    const ar = lang === 'ar';
    const [url, setUrl] = useState(db.syncEndpoint?.url ?? '');
    const [key, setKey] = useState(db.syncEndpoint?.anonKey ?? '');
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');

    const state = db.sync.state;
    const word = STATE_WORD[state] ?? STATE_WORD.idle;

    return (
        <Card>
            <div className="ld-card-h">{t('syncTitle')}</div>

            {!db.syncEndpoint ? (
                <>
                    <p className="ld-note-fine">{t('syncLocalOnly')}</p>
                    <label className="ld-inline">
                        <span className="ld-inline-l">{t('syncServerUrl')}</span>
                        <input className="ld-input" dir="ltr" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://project.supabase.co" />
                    </label>
                    <label className="ld-inline">
                        <span className="ld-inline-l">{t('syncAnonKey')}</span>
                        <input className="ld-input" dir="ltr" value={key} onChange={(e) => setKey(e.target.value)} placeholder="eyJhbGciOi..." />
                    </label>
                    <p className="ld-note-fine">{t('syncServerNote')}</p>
                    <Btn full disabled={!url.trim()} onClick={() => db.configureSync({ url, anonKey: key })}>{t('syncSaveServer')}</Btn>
                </>
            ) : db.session && db.sync.auth !== 'expired' ? (
                <>
                    <div className="ld-kv">
                        <div><span>{t('syncSignedInAs')}</span><b dir="ltr">{db.session.email ?? db.session.userId}</b></div>
                        <div><span>{t('syncTitle')}</span><b>{ar ? word[1] : word[0]}{db.sync.pending ? ` · ${db.sync.pending} ${t('syncPending')}` : ''}</b></div>
                    </div>
                    {db.sync.error ? <p className="ld-msg" role="status">{db.sync.error}</p> : null}
                    <Btn full onClick={() => { void db.signOut(); }}>{t('syncSignOut')}</Btn>
                </>
            ) : (
                <>
                    {db.sync.auth === 'expired' ? <p className="ld-msg" role="status">{t('syncExpiredNote')}</p> : null}
                    <div className="ld-kv">
                        <div><span>{t('syncTitle')}</span><b dir="ltr">{db.syncEndpoint.url}</b></div>
                    </div>
                    <label className="ld-inline">
                        <span className="ld-inline-l">{t('syncEmail')}</span>
                        <input className="ld-input" dir="ltr" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} />
                    </label>
                    <label className="ld-inline">
                        <span className="ld-inline-l">{t('syncPassword')}</span>
                        <input className="ld-input" dir="ltr" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
                    </label>
                    {db.signInState.error ? <p className="ld-msg" role="status">{db.signInState.error}</p> : null}
                    <Btn
                        variant="primary"
                        full
                        disabled={db.signInState.busy || !email.trim() || !password}
                        onClick={() => {
                            void db.signIn(email.trim(), password).then((ok) => {
                                /* The password is dropped whether or not the sign-in worked. */
                                setPassword('');
                                if (ok) setEmail('');
                            });
                        }}
                    >
                        {t('syncSignIn')}
                    </Btn>
                </>
            )}
        </Card>
    );
}
