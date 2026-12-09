import React, { useEffect, useMemo, useState } from 'react';
import { makeT } from './i18n';
import { StoreProvider, useDB } from './lib/store';
import { EX_BY_ID } from './data/exercises';
import { uid } from './lib/logic';
import { sampleData } from './lib/sample';
import type { Active, Lang, Session, SessionEntry, SetLog, Settings, TemplateEntry, ThemeMode } from './lib/types';
import { NavBar } from './ui';
import { Today } from './screens/Today';
import { Plans } from './screens/Plans';
import { Library } from './screens/Library';
import { Progress } from './screens/Progress';
import { SessionScreen } from './screens/Session';
import { SettingsScreen } from './screens/Settings';
import { FirstRun } from './screens/FirstRun';

export type T = (key: string) => string;
export type Go = (tab: string) => void;

const TABS = [
    { id: 'today', key: 'tabToday', icon: 'today' },
    { id: 'plans', key: 'tabPlans', icon: 'plans' },
    { id: 'library', key: 'tabLibrary', icon: 'library' },
    { id: 'progress', key: 'tabProgress', icon: 'progress' },
];
const VALID = ['today', 'plans', 'library', 'progress', 'settings', 'session'];

function initialTab(): string {
    try {
        const fromHash = window.location.hash.replace('#', '').trim();
        if (VALID.includes(fromHash)) return fromHash;
        const q = new URLSearchParams(window.location.search).get('tab');
        if (q && VALID.includes(q)) return q;
    } catch { /* no location */ }
    return 'today';
}

export type ShellProps = { t: T; lang: Lang; go: Go; startSession: (entries: TemplateEntry[], name: string, plan?: { id: string; day: number }) => void };

function Shell() {
    const db = useDB();
    const lang = db.settings.lang;
    const t = useMemo<T>(() => makeT(lang), [lang]);
    const [tab, setTab] = useState(initialTab);
    const [askSetup, setAskSetup] = useState(false);

    const go: Go = (next) => {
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

    useEffect(() => {
        const q = new URLSearchParams(window.location.search);
        const l = q.get('lang');
        const th = q.get('theme');
        const dev = q.get('dev') === '1';
        const patch: Partial<Settings> = {};
        if (l === 'ar' || l === 'en') patch.lang = l as Lang;
        if (th === 'dark' || th === 'light' || th === 'system') patch.theme = th as ThemeMode;
        if (dev && q.get('onboarded') === '1' && !db.settings.onboarded) {
            patch.onboarded = true;
            setAskSetup(false);
        }
        if (Object.keys(patch).length) db.patchSettings(patch);
        if (!dev) return;
        if (q.get('fresh') === '1') {
            db.clearTraining();
            db.patchSettings({ onboarded: false });
            return;
        }
        if (q.get('seed') === '1' && !db.sessions.length) {
            const s = sampleData();
            db.replaceAll({ sessions: s.sessions, body: s.body, checkins: s.checkins, cardio: s.cardio });
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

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
        const q = new URLSearchParams(window.location.search);
        const skip = q.get('dev') === '1' && q.get('onboarded') === '1';
        if (db.ready && !db.settings.onboarded && !db.active && !skip) setAskSetup(true);
    }, [db.ready, db.settings.onboarded, db.active]);

    const startSession = (entries: TemplateEntry[], name: string, plan?: { id: string; day: number }) => {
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
                rest: e.rest || (ex ? ex.rest : 120),
                active: e.active || db.settings.activeSet,
                sets,
            };
        });
        const session: Session = { id: uid('s'), at: Date.now(), name, entries: built, planId: plan?.id, planDay: plan?.day };
        const active: Active = { session, ex: 0, set: 0, phase: 'ready', endsAt: null, pausedLeft: null, startedAt: Date.now() };
        db.setActive(active);
        go('session');
    };

    const props: ShellProps = { t, lang, go, startSession };
    const storageLabel = db.backend === 'device' ? t('storageDevice') : db.backend === 'preview' ? t('storagePreview') : t('storageChecking');

    if (tab === 'session') {
        return <div className="ld-app" dir={lang === 'ar' ? 'rtl' : 'ltr'} lang={lang}>
            <SessionScreen {...props} />
        </div>;
    }

    return <div className="ld-app" dir={lang === 'ar' ? 'rtl' : 'ltr'} lang={lang}>
        <header className="ld-bar">
            <div className="ld-brand">
                <span className="ld-mark">LOAD</span>
                <span className="ld-brand-sub">{t('tagline')}</span>
            </div>
            <div className="ld-bar-right">
                <span className="ld-store" title={storageLabel}>{db.backend === 'device' ? t('storage') : storageLabel}</span>
                <button type="button" className="ld-gear" aria-label={t('settings')} onClick={() => go('settings')}>
                    <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
                        <circle cx="12" cy="12" r="3" /><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M18.4 5.6L17 7M7 17l-1.4 1.4" />
                    </svg>
                </button>
            </div>
        </header>
        <main className="ld-main">
            {tab === 'today' ? <Today {...props} /> : null}
            {tab === 'plans' ? <Plans {...props} /> : null}
            {tab === 'library' ? <Library {...props} /> : null}
            {tab === 'progress' ? <Progress {...props} /> : null}
            {tab === 'settings' ? <SettingsScreen {...props} onBack={() => go('today')} /> : null}
        </main>
        <NavBar label={t('appName')} current={tab} onGo={go} items={TABS.map((x) => ({ id: x.id, label: t(x.key), icon: x.icon }))} />
        <FirstRun open={askSetup} onClose={() => setAskSetup(false)} t={t} lang={lang} />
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
        return <div className="ld-app ld-boot" dir="rtl"><div className="ld-boot-mark">LOAD</div></div>;
    }
    return <Shell />;
}

export function App() {
    return <Boundary><StoreProvider><Gate /></StoreProvider></Boundary>;
}
