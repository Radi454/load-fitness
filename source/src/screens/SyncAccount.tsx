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
 *
 * One more state, and it is the one a first setup walks into: the server refused
 * an operation outright. A wrong publishable key, a project whose Auth server and
 * database do not share a JWT secret, or a policy that says no all end the same
 * way, with the operation out of the queue and nothing retrying it. The card names
 * it as a refused change rather than a network error, says how many are waiting,
 * and gives the person the only useful action: fix the setting, then ask again.
 */

import { useEffect, useState } from 'react';
import { Btn, Card, Group, Row, Sheet } from '../ui';
import { useDB } from '../lib/store';
import { FOOD_SYNC_EVENT, lastFoodSync, retryFoodSync } from '../lib/food-sync';
import type { FoodOutcome } from '../lib/sync/food';

/* The food log's own pass, for the card that signs the device in.
 *
 * The workout queue has its line and its retry here already; the food queue had
 * neither, so a refused meal was invisible. It reads the same two functions the
 * food loop publishes - lastFoodSync() for what the last pass did, retryFoodSync()
 * for the one action a refusal leaves - and re-reads on the loop's own event, so
 * the line follows the queue instead of a poll. */
function useFoodSync(): FoodOutcome | null {
    const [state, setState] = useState<FoodOutcome | null>(() => lastFoodSync());
    useEffect(() => {
        const read = () => setState(lastFoodSync());
        read();
        window.addEventListener(FOOD_SYNC_EVENT, read);
        return () => window.removeEventListener(FOOD_SYNC_EVENT, read);
    }, []);
    return state;
}

/** What the food log's last pass means, in one sentence. The order matters: a
 *  refusal is the only state with an action, so it is asked first. */
function foodLine(outcome: FoodOutcome | null, t: (key: string) => string): string {
    if (!outcome) return t('foodSyncNever');
    if (outcome.failed) return `${t('foodSyncFailed')} ${outcome.failed}`;
    if (outcome.auth !== 'ok') return t(outcome.auth === 'expired' ? 'foodSyncExpired' : 'foodSyncSignedOut');
    if (outcome.skipped === 'offline') return t('foodSyncOffline');
    if (outcome.transient || outcome.unreachable) return t('foodSyncWaiting');
    if (outcome.error) return t('foodSyncStopped');
    if (outcome.pending) return `${t('foodSyncPending')} ${outcome.pending}`;
    return t('foodSyncUpToDate');
}

const STATE_WORD: Record<string, [string, string]> = {
    idle: ['up to date', 'محدَّث'],
    syncing: ['syncing', 'جارٍ المزامنة'],
    offline: ['offline', 'دون اتصال'],
    error: ['sync error', 'خطأ في المزامنة'],
    off: ['local only', 'محلي فقط'],
};

export function SyncAccountCard({ t, lang }: { t: (key: string) => string; lang: string }) {
    const db = useDB();
    const food = useFoodSync();
    const ar = lang === 'ar';
    const [url, setUrl] = useState(db.syncEndpoint?.url ?? '');
    const [key, setKey] = useState(db.syncEndpoint?.anonKey ?? '');
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    /* The setup form is the only place the project URL belongs, and it opens by
       itself only on a device that has no server at all. Every other device reads
       its project in Settings, under the advanced section, so the card below is
       the way in and nothing else. */

    const state = db.sync.state;
    const word = STATE_WORD[state] ?? STATE_WORD.idle;
    /* A refused change comes first and replaces "up to date", because a device with
       an operation the server would not take is not up to date with the account, and
       saying both on one line reads as a contradiction. The rest of the line stays:
       other operations may be waiting, and sync may still be offline or running. */
    const line = [
        db.sync.failed ? `${db.sync.failed} ${t('syncRefused')}` : null,
        db.sync.pending ? `${db.sync.pending} ${t('syncPending')}` : null,
        db.sync.failed && state === 'idle' ? null : (ar ? word[1] : word[0]),
    ].filter(Boolean).join(' · ');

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
                    <Btn full disabled={!url.trim()} onClick={() => { db.configureSync({ url, anonKey: key }); }}>{t('syncSaveServer')}</Btn>
                </>
            ) : db.session && db.sync.auth !== 'expired' ? (
                <>
                    <div className="ld-kv">
                        <div><span>{t('syncSignedInAs')}</span><b dir="ltr">{db.session.email ?? db.session.userId}</b></div>
                        <div><span>{t('syncTitle')}</span><b>{line}</b></div>
                        <div><span>{t('foodSyncTitle')}</span><b>{foodLine(food, t)}</b></div>
                    </div>
                    {food && food.failed ? (
                        <Btn full onClick={retryFoodSync}>{t('foodSyncRetry')}</Btn>
                    ) : null}
                    {db.sync.failed ? (
                        <p className="ld-msg" role="status">{t(`syncWhy_${db.sync.errorKind ?? 'other'}`)}</p>
                    ) : db.sync.error ? (
                        <p className="ld-msg" role="status">{db.sync.error}</p>
                    ) : null}
                    {db.sync.failed ? (
                        <>
                            <p className="ld-msg" role="alert">{t('syncRefusedNote')}</p>
                            <Btn full onClick={() => { void db.retryFailed(); }}>{t('syncRetry')}</Btn>
                        </>
                    ) : null}
                    {/* While the sign-out runs, no second press and no new edit: the
                        notice and the deliberate way out are on the banner, which is
                        on every screen. */}
                    <Btn full disabled={db.signingOut} onClick={() => { void db.signOut(); }}>{t('syncSignOut')}</Btn>
                </>
            ) : (
                <>
                    {db.sync.auth === 'expired' ? <p className="ld-msg" role="status">{t('syncExpiredNote')}</p> : null}
                    {/* One press, in either language. It leaves this page for Google and
                        comes back to this build's own directory; the way back is handled
                        once at boot, by the same path a password sign-in uses. */}
                    <Btn
                        variant="primary"
                        full
                        disabled={db.signInState.busy}
                        onClick={() => { db.signInWithGoogle(); }}
                    >
                        {t('syncGoogle')}
                    </Btn>
                    <p className="ld-note-fine">{t('syncGoogleNote')}</p>
                    {/* What the press changes, said where the press is. Signing in
                        does not move anything: the device keeps its own records in its
                        own database and the account has its own, which is why they come
                        back on sign-out. Saying it here is the difference between a
                        person choosing this and a person discovering it afterwards. */}
                    <p className="ld-note-fine">{t('syncSwitchNote')}</p>
                    <div className="ld-or"><span>{t('syncGoogleOr')}</span></div>
                    <label className="ld-inline">
                        <span className="ld-inline-l">{t('syncEmail')}</span>
                        <input className="ld-input" dir="ltr" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} />
                    </label>
                    <label className="ld-inline">
                        <span className="ld-inline-l">{t('syncPassword')}</span>
                        <input className="ld-input" dir="ltr" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
                    </label>
                    {db.signInState.error ? (
                        <p className="ld-msg" role="status">
                            {db.signInState.error === 'google-cancelled' ? t('syncGoogleCancelled')
                                : db.signInState.error === 'google-stale' ? t('syncGoogleStale')
                                    : db.signInState.error}
                        </p>
                    ) : null}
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
                    {/* Neither way in is required: the app is whole without an
                        account, and saying so here is what makes the button an offer
                        rather than a gate. */}
                    <p className="ld-note-fine">{t('syncNoAccountNote')}</p>
                </>
            )}
        </Card>
    );
}

/** The project this device syncs with, moved out of the sign-in card and into
 *  its own section in Settings.
 *
 *  Signing in is one thing to do: who you are. A server override sitting under
 *  the email field made the screen read as a form with an escape hatch, and the
 *  person who wants it is the person who already knows to look in Settings. The
 *  control is still one press away, it names the project the device is on, and
 *  the test harness reaches it by the same name a person reads. */
export function AdvancedSyncCard({ t }: { t: (key: string) => string }) {
    const db = useDB();
    const [open, setOpen] = useState(false);
    const [url, setUrl] = useState(db.syncEndpoint?.url ?? '');
    const [key, setKey] = useState(db.syncEndpoint?.anonKey ?? '');
    const host = db.syncEndpoint ? db.syncEndpoint.url.replace(/^https?:\/\//, '') : '';
    const openSheet = () => {
        setUrl(db.syncEndpoint?.url ?? '');
        setKey(db.syncEndpoint?.anonKey ?? '');
        setOpen(true);
    };
    return <>
        <Group>
            <Row icon="settings" title={t('syncAdvanced')} meta={host} onClick={openSheet} />
        </Group>
        <Sheet open={open} onClose={() => setOpen(false)} title={t('syncAdvanced')} subtitle={t('syncAdvancedHint')}>
            <label className="ld-inline">
                <span className="ld-inline-l">{t('syncServerUrl')}</span>
                <input className="ld-input" dir="ltr" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://project.supabase.co" />
            </label>
            <label className="ld-inline">
                <span className="ld-inline-l">{t('syncAnonKey')}</span>
                <input className="ld-input" dir="ltr" value={key} onChange={(e) => setKey(e.target.value)} placeholder="eyJhbGciOi..." />
            </label>
            <p className="ld-note-fine">{t('syncServerNote')}</p>
            <Btn variant="primary" full disabled={!url.trim()} onClick={() => { db.configureSync({ url, anonKey: key }); setOpen(false); }}>{t('syncSaveServer')}</Btn>
        </Sheet>
    </>;
}
