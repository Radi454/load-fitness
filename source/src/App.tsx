import React, { useEffect, useMemo, useState } from 'react';
import { APP_NAME, makeT } from './i18n';
import { StoreProvider, useDB } from './lib/store';
import { Btn, Sheet } from './ui';
import { EX_BY_ID } from './data/exercises';
import { prepareDay } from './lib/plan';
import { PROGRAM_BY_ID } from './data/programs';
import { uid } from './lib/logic';
import { applyDevParams, devSkipsOnboarding, installDevHooks } from './lib/devtools';
import { applyOfflineUpdate, retryStaleShell, useOfflineUpdate } from './lib/sw/client';
import type { Active, Lang, Session, SessionEntry, SetLog, TemplateEntry } from './lib/types';
import { Today } from './screens/Today';
import { Plans } from './screens/Plans';
import { Library } from './screens/Library';
import { Progress } from './screens/Progress';
import { SessionScreen } from './screens/Session';
import { SettingsScreen } from './screens/Settings';
import { FirstRun } from './screens/FirstRun';
import { Build } from './screens/Build';
import { Cardio } from './screens/Cardio';
import { NutritionScreen } from './screens/Nutrition';
import { Overview, type ReviewWorkout } from './screens/Overview';
import { NUTRITION } from './lib/features';
import mark from './assets/brand/mark.png';

export type T = (key: string) => string;
export type Go = (tab: string) => void;

/* Four destinations, in the order the reference sets them: اليوم، خططي،
   التغذية، التقدّم. The exercise library is a place you go from خططي, not a
   fifth destination competing for the same thumb; its route still answers. */
const TABS = [
    { id: 'today', key: 'tabToday', icon: 'today' },
    { id: 'plans', key: 'tabPlans', icon: 'plans' },
    ...(NUTRITION ? [{ id: 'nutrition', key: 'tabNutrition', icon: 'nutrition' }] : []),
    { id: 'progress', key: 'tabProgress', icon: 'progress' },
];
const VALID = ['today', 'plans', 'library', 'build', 'cardio', 'progress', 'settings', 'session', ...(NUTRITION ? ['nutrition'] : [])];

function initialTab(): string {
    try {
        const fromHash = window.location.hash.replace('#', '').trim();
        if (VALID.includes(fromHash)) return fromHash;
        const q = new URLSearchParams(window.location.search).get('tab');
        if (q && VALID.includes(q)) return q;
    } catch { /* no location */ }
    return 'today';
}

export type ShellProps = { t: T; lang: Lang; go: Go; startSession: (entries: TemplateEntry[], name: string, plan?: { id: string; day: number }) => void; previewNext?: () => void; reviewWorkout?: (entries: TemplateEntry[], name: string, plan?: { id: string; day: number }) => void };

const ST = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };

function TabIcon({ name }: { name: string }) {
    const paths: Record<string, React.ReactNode> = {
        back: <><path d="M14.5 5.5L8 12l6.5 6.5" {...ST} /></>,
        today: <><circle cx="12" cy="12" r="3.6" {...ST} /><path d="M12 2.5v2.6M12 18.9v2.6M2.5 12h2.6M18.9 12h2.6M5.3 5.3l1.9 1.9M16.8 16.8l1.9 1.9M18.7 5.3l-1.9 1.9M7.2 16.8l-1.9 1.9" {...ST} /></>,
        plans: <><path d="M6 4.5h7.5L18 9v10.5H6z" {...ST} /><path d="M9 12.5h6M9 16h4" {...ST} /></>,
        library: <><path d="M4 6.5h16M4 12h16M4 17.5h9" {...ST} /></>,
        build: <><path d="M12 5.5v13M5.5 12h13" {...ST} /></>,
        cardio: <><path d="M2.8 12h3.6l2.1-4.4 3.1 8.8 2.1-4.4h6" {...ST} /></>,
        progress: <><path d="M5.5 19.5v-7M12 19.5v-13M18.5 19.5v-9" {...ST} /></>,
        settings: <><path d="M4 8.5h9M17 8.5h3M4 15.5h3M11 15.5h9" {...ST} /><circle cx="15" cy="8.5" r="2" {...ST} /><circle cx="9" cy="15.5" r="2" {...ST} /></>,
        nutrition: <><path d="M7 3.5v7a2 2 0 004 0v-7M9 10.5v10" {...ST} /><path d="M16.5 3.5c-1.6 2.2-2.2 3.9-2.2 5.6 0 1.6.9 2.6 2.2 2.6V20.5" {...ST} /></>,
    };
    return <span className="ld-tab-i"><svg width="19" height="19" viewBox="0 0 24 24" aria-hidden="true">{paths[name]}</svg></span>;
}

/* The one place the app's mark is drawn, and the only place it is placed. The approved
   file is cropped to the face and its frame with the wordmark left out: the name is text
   in the header right here, so a wordmark inside the image would print it twice. The
   favicons and site.webmanifest's icons are the same crop at launcher sizes, made by
   scripts/brand-icons.py. Nothing else in the app draws a mark. */
function Logo() {
    return <span className="ld-logo" aria-hidden="true">
        <img src={mark} alt="" width={34} height={34} decoding="async" />
    </span>;
}

function Shell() {
    const db = useDB();
    const lang = db.settings.lang;
    const t = useMemo<T>(() => makeT(lang), [lang]);
    const [tab, setTab] = useState(initialTab);
    const [sessionFrom, setSessionFrom] = useState('today');
    const [askSetup, setAskSetup] = useState(false);
    /* 'ready' once a new build has installed and is waiting for a tap. */
    const offlineUpdate = useOfflineUpdate();

    const go: Go = (next) => {
        if (next === 'session') setSessionFrom(tab === 'session' ? 'today' : tab);
        setTab(next);
        try {
            if (window.history && window.location.hash !== `#${next}`) {
                window.history.pushState({ tab: next }, '', `#${next}`);
            }
        } catch { /* ignore */ }
    };

    useEffect(() => {
        const onPop = () => setTab(initialTab());
        window.addEventListener('popstate', onPop);
        window.addEventListener('hashchange', onPop);
        return () => { window.removeEventListener('popstate', onPop); window.removeEventListener('hashchange', onPop); };
    }, []);

    /* Development-only URL parameters (language, theme, seeded or erased data).
       Compiled out of the production build: see lib/devtools.ts. */
    useEffect(() => {
        /* `if (__DEV__) { ... }` and not an early return: the bundler folds the
           whole block away when __DEV__ is false, which is what removes the
           destructive parameters from the production bundle. */
        if (__DEV__) {
            applyDevParams(db);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    /* The page's own language and direction, not only the app div's: index.html
       ships lang="ar" dir="rtl" for the first paint, and a screen reader keys off
       the document element, so switching to English has to move it there too. */
    useEffect(() => {
        const root = document.documentElement;
        root.setAttribute('lang', db.settings.lang);
        root.setAttribute('dir', db.settings.lang === 'ar' ? 'rtl' : 'ltr');
    }, [db.settings.lang]);

    useEffect(() => {
        const root = document.documentElement;
        const mq = window.matchMedia('(prefers-color-scheme: dark)');
        const apply = () => {
            const dark = db.settings.theme === 'dark' || (db.settings.theme === 'system' && mq.matches);
            root.setAttribute('data-ld-theme', dark ? 'dark' : 'light');
        };
        apply();
        mq.addEventListener('change', apply);
        return () => mq.removeEventListener('change', apply);
    }, [db.settings.theme]);

    useEffect(() => {
        let skip = false;
        if (__DEV__) skip = devSkipsOnboarding();
        if (db.ready && !db.settings.onboarded && !db.active && !skip) setAskSetup(true);
    }, [db.ready, db.settings.onboarded, db.active]);

    // A running session is never replaced silently: the caller continues it, and
    // a deliberate fresh start goes through this sheet first.
    const [pendingStart, setPendingStart] = useState<null | { entries: TemplateEntry[]; name: string; plan?: { id: string; day: number } }>(null);
    const [showNext, setShowNext] = useState(false);
    /* The workout being reviewed before it starts. It is not a session yet: the
       overview reads it, and its Start button is what calls startSession. */
    const [review, setReview] = useState<ReviewWorkout | null>(null);
    const startSession = (entries: TemplateEntry[], name: string, plan?: { id: string; day: number }) => {
        if (db.active) {
            setPendingStart({ entries, name, plan });
            go('session');
            return;
        }
        beginSession(entries, name, plan);
    };

    /* Writes the session to the device before the screen that shows it, so a
       session started and closed again within the debounce window is not lost. */
    const beginSession = async (entries: TemplateEntry[], name: string, plan?: { id: string; day: number }) => {
        const built: SessionEntry[] = entries.map((e) => {
            const ex = EX_BY_ID[e.exId];
            const sets: SetLog[] = [];
            for (let i = 0; i < Math.max(0, e.warmup); i += 1) {
                sets.push({ reps: e.reps[0], weight: 0, rir: 2, at: 0, done: false, kind: 'warmup' });
            }
            for (let i = 0; i < Math.max(1, e.sets); i += 1) {
                sets.push({ reps: e.reps[0], weight: e.weight || 0, rir: 2, at: 0, done: false, kind: 'work' });
            }
            return {
                exId: e.exId,
                target: e.reps,
                rest: typeof e.rest === 'number' ? e.rest : (ex ? ex.rest : 120),
                active: e.active || db.settings.activeSet,
                sets,
            };
        });
        const session: Session = { id: uid('s'), at: Date.now(), name, entries: built, planId: plan?.id, planDay: plan?.day };
        const active: Active = { session, ex: 0, set: 0, phase: 'ready', endsAt: null, pausedLeft: null, startedAt: Date.now() };
        /* The screen follows the write, never the intent. A start the device refused
           leaves nothing to show: navigating would open a session that a reopen does
           not have, and the person would log sets into a session that is not on disk.
           They stay where they are, with the notice saying the start did not save. */
        if (!(await db.setActive(active))) return;
        go('session');
    };

    // The next session, read only: the day after the one in progress, or the plan's
    // next day when the running session is a free one.
    const nextPreview = useMemo(() => {
        const pid = db.settings.planId;
        const plan = pid ? PROGRAM_BY_ID[pid] : null;
        if (!plan) return null;
        const active = db.active;
        if (!active) return null;
        let dayIndex: number;
        let sub: string;
        if (active.session.planId === plan.id && typeof active.session.planDay === 'number') {
            const cur = active.session.planDay % plan.days.length;
            dayIndex = (cur + 1) % plan.days.length;
            // The plan name is already in the big title, so the line under it
            // names the day being played by its own label (B, C, ...).
            const base = plan.name[lang].split('·')[0].trim();
            const full = plan.days[cur].name[lang];
            const own = base && full.startsWith(base) ? full.slice(base.length).trim() : '';
            sub = `${t('afterYouFinish')} ${own || full}`;
        } else {
            dayIndex = db.settings.planDay % plan.days.length;
            sub = t('nextInPlan');
        }
        const prep = prepareDay({ programId: plan.id, dayIndex, owned: db.settings.equipment, level: db.settings.level, minutes: db.settings.timeMin });
        return { title: plan.days[dayIndex].name[lang], sub, prep };
    }, [db.settings.planId, db.settings.planDay, db.settings.equipment, db.settings.level, db.settings.timeMin, db.active, lang, t]);

    const props: ShellProps = { t, lang, go, startSession, reviewWorkout: (entries, name, plan) => { setReview({ entries, name, plan }); go('overview'); }, previewNext: nextPreview ? () => setShowNext(true) : undefined };

    /* The focus screen owns the whole phone while it is open: the shell's header
       would put a second title and a second way back over a screen that already
       has both, and a thumb on the way out of a set does not need a tab bar. It is
       read from the session itself, so a reload lands on the same screen with the
       same shell around it. */
    const focusScreen = tab === 'session' && !!(db.active && db.active.focusAt);

    return <div className="ld-app" dir={lang === 'ar' ? 'rtl' : 'ltr'} lang={lang}>
        {focusScreen ? null : <header className="ld-mast">
            <div className="ld-mast-id">
                <Logo />
                {/* The name, and under it the one line that says what the app is
                    for. It lives here and nowhere else: a tagline on every screen is
                    noise, and the masthead is the one place every screen shares. */}
                <span className="ld-mast-txt">
                    <span className="ld-mark">{t('appName')}</span>
                    <span className="ld-brand-sub">{t('tagline')}</span>
                </span>
            </div>
            {/* A session replaces the way in with the way back. Where the device
                stores its data is a setting, and it lives in Settings with the
                other per-device facts instead of over every screen. */}
            {tab === 'session' ? <button type="button" className="ld-mast-back" onClick={() => go(sessionFrom)}>
                <TabIcon name="back" />
                <span className="ld-mast-back-l">{t('back')}</span>
            </button> : null}
            <button type="button" className="ld-mast-settings" aria-label={t('tabSettings')} title={t('tabSettings')} onClick={() => go('settings')}>
                <TabIcon name="settings" />
            </button>
        </header>}
        {/* A session is a place, not a destination: the bar would let a thumb
            wander out of a workout in progress, so it steps aside until the
            session is closed and the header carries the way back. */}
        {tab === 'session' ? null : <nav className="ld-tabs ld-bottomnav" aria-label="sections"
            style={{ gridTemplateColumns: `repeat(${TABS.length}, minmax(0, 1fr))` }}>
            {TABS.map((x) => {
                const current = tab === x.id || (tab === 'session' && sessionFrom === x.id);
                return <button key={x.id} type="button" onClick={() => go(x.id)} aria-current={current ? 'true' : 'false'}
                    className={`ld-tab${current ? ' is-on' : ''}`}>
                    <TabIcon name={x.icon} />
                    <span className="ld-tab-l">{t(x.key)}</span>
                </button>;
            })}
        </nav>}
        {/* The network was slow or the host was not answering, so this page came
            out of the cache. Say it, and keep asking for the real one. */}
        {offlineUpdate === 'stale' ? <div className="ld-banner ld-update" role="status">
            <div>{t('shellSaved')}</div>
            <Btn size="sm" onClick={retryStaleShell}>{t('shellCheckNow')}</Btn>
        </div> : null}
        {/* A new build is installed and waiting: the running one keeps working
            until the user taps, so a session in progress is never interrupted. */}
        {offlineUpdate === 'ready' ? <div className="ld-banner ld-update" role="status">
            <div>{t('updateReady')}</div>
            <Btn size="sm" variant="primary" onClick={applyOfflineUpdate}>{t('updateNow')}</Btn>
        </div> : null}
        {/* One notice, on every screen: a refused set is reported where the user
            is, not only on the screen that happened to start the write. */}
        {db.writeError && (db.writeError !== 'close' || db.active) ? <div className="ld-banner" role="alert">
            <div>{db.writeError === 'set'
                ? (db.active ? t('saveFailed') : t('setLost'))
                : db.writeError === 'close' ? t('closeFailed')
                : db.writeError === 'start' ? t('startFailed') : t('writeFailed')}</div>
            {/* A refused set is recorded with Log set, not retried from here. */}
            {db.writeError === 'save' ? <Btn size="sm" onClick={db.retryWrite}>{t('retry')}</Btn> : null}
            {/* The sign-out was refused because something is not saved yet. Retry
                saves it; this loses it on purpose, after being told. */}
            {db.signOutBlocked ? <Btn size="sm" onClick={() => { void db.signOutAnyway(); }}>{t('syncSignOutAnyway')}</Btn> : null}
        </div> : null}
        <main className="ld-main">
            {tab === 'today' && askSetup ? <FirstRun open onClose={() => setAskSetup(false)} t={t} lang={lang} /> : null}
            {tab === 'today' ? <Today {...props} /> : null}
            {tab === 'plans' ? <Plans {...props} /> : null}
            {tab === 'library' ? <Library {...props} /> : null}
            {tab === 'build' ? <Build {...props} /> : null}
            {tab === 'cardio' ? <Cardio t={t} lang={lang} go={go} startSession={startSession} /> : null}
            {tab === 'progress' ? <Progress {...props} /> : null}
            {tab === 'settings' ? <SettingsScreen {...props} onBack={() => go('today')} /> : null}
            {tab === 'session' ? <SessionScreen {...props} /> : null}
            {/* A reviewed workout is not a session: the overview reads it, and a
                reload with #overview falls back to Today rather than an empty screen. */}
            {tab === 'overview' ? (review
                ? <Overview t={t} lang={lang} workout={review} onBack={() => go('build')}
                    onStart={() => { const r = review; setReview(null); startSession(r.entries, r.name, r.plan); }} />
                : <Today {...props} />) : null}
            {NUTRITION && tab === 'nutrition' ? <NutritionScreen lang={lang} go={go} /> : null}
        </main>
        {tab === 'session' ? null : <div className="ld-navspace" aria-hidden="true" />}
        <Sheet open={showNext} onClose={() => setShowNext(false)} title={nextPreview ? nextPreview.title : t('nextPreview')} subtitle={nextPreview ? nextPreview.sub : undefined}>
            {nextPreview ? <>
                <div className="ld-sheet-body">
                    <div className="ld-hero-list">
                        {nextPreview.prep.entries.map((e) => <span key={e.exId} className="ld-hero-pill">{EX_BY_ID[e.exId]?.name[lang] || e.exId}</span>)}
                    </div>
                    <p className="ld-note-fine">{t('aboutMin')} {nextPreview.prep.minutes} {t('minutesWord')}</p>
                    {nextPreview.prep.replaced.length ? <p className="ld-note-fine">{t('swappedForEquipment')} {nextPreview.prep.replaced.map((r) => `${EX_BY_ID[r.from]?.name[lang] || r.from} ← ${EX_BY_ID[r.to]?.name[lang] || r.to}`).join(' · ')}</p> : null}
                    {nextPreview.prep.dropped.length ? <p className="ld-note-fine">{t('droppedForEquipment')} {nextPreview.prep.dropped.map((d) => EX_BY_ID[d]?.name[lang] || d).join(' · ')}</p> : null}
                    {nextPreview.prep.trimmed ? <p className="ld-note-fine">{t('shortenedToFit')}</p> : null}
                    <p className="ld-note-fine">{t('previewOnly')}</p>
                </div>
                <Btn variant="primary" size="lg" full onClick={() => { setShowNext(false); go('session'); }}>{t('backToWorkout')}</Btn>
            </> : null}
        </Sheet>
        <Sheet open={!!pendingStart} onClose={() => setPendingStart(null)} title={t('activeExists')}>
            <p className="ld-p">{t('activeExistsHint')}</p>
            <Btn variant="primary" size="lg" full onClick={() => { setPendingStart(null); go('session'); }}>{t('resumeWorkout')}</Btn>
            <Btn variant="ghost" size="lg" full onClick={() => {
                const p = pendingStart;
                setPendingStart(null);
                if (p) beginSession(p.entries, p.name, p.plan);
            }}>{t('startFresh')}</Btn>
        </Sheet>
    </div>;
}

class Boundary extends React.Component<{ children: React.ReactNode }, { err: string | null }> {
    state = { err: null as string | null };

    static getDerivedStateFromError(e: unknown) {
        return { err: String((e as Error)?.message || e) };
    }

    render() {
        if (this.state.err) {
            return <div className="ld-crash" dir="ltr">
                <b>The app could not start</b>
                <pre>{this.state.err}</pre>
                <div className="ld-crash-btns">
                    <button type="button" onClick={() => { window.location.hash = ''; window.location.reload(); }}>Reload</button>
                </div>
            </div>;
        }
        return this.props.children;
    }
}

function Gate() {
    const db = useDB();
    if (!db.ready) {
        /* The name comes from the i18n table, not from a literal: the boot screen
           is drawn before the settings are read, so it cannot know the language
           yet, and APP_NAME is the value `appName` carries in every language. */
        return <div className="ld-app ld-boot" dir="rtl"><div className="ld-boot-mark">{APP_NAME}</div></div>;
    }
    return <Shell />;
}

/* Dev-only test hooks; compiled out of the production build. */
if (__DEV__) {
    installDevHooks();
}
export function App() {
    return <Boundary><StoreProvider><Gate /></StoreProvider></Boundary>;
}
