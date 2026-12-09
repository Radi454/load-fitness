import React, { useEffect, useMemo, useState } from 'react';
import { makeT } from './i18n';
import { StoreProvider, useDB } from './lib/store';
import { EX_BY_ID } from './data/exercises';
import { uid } from './lib/logic';
import type { Active, Lang, Session, SessionEntry, TemplateEntry, ThemeMode } from './lib/types';
import { sampleData } from './lib/sample';
import { Builder, Cardio, Home, Library, Progress, SessionScreen, SettingsScreen } from './screens';

export type T = (key: string) => string;

const TABS = [
    { id: 'today', key: 'tabToday' },
    { id: 'library', key: 'tabLibrary' },
    { id: 'build', key: 'tabBuild' },
    { id: 'cardio', key: 'tabCardio' },
    { id: 'progress', key: 'tabProgress' },
    { id: 'settings', key: 'tabSettings' },
];

const VALID = ['today', 'library', 'build', 'cardio', 'progress', 'settings', 'session'];

function initialTab(): string {
    try {
        const fromHash = window.location.hash.replace('#', '').trim();
        if (VALID.includes(fromHash)) return fromHash;
        const q = new URLSearchParams(window.location.search).get('tab');
        if (q && VALID.includes(q)) return q;
        const seg = window.location.pathname.split('/').filter(Boolean).pop() || '';
        if (VALID.includes(seg)) return seg;
    } catch {
        /* no location */
    }
    return 'today';
}

function Shell() {
    const db = useDB();
    const lang = db.settings.lang;
    const t = useMemo<T>(() => makeT(lang), [lang]);
    const [tab, setTab] = useState(initialTab);
    const [draft, setDraft] = useState<TemplateEntry[]>([]);

    useEffect(() => {
        const q = new URLSearchParams(window.location.search);
        const l = q.get('lang');
        const th = q.get('theme');
        if (l === 'ar' || l === 'en' || th === 'dark' || th === 'light' || th === 'system') {
            db.setSettings({ ...db.settings, ...(l ? { lang: l as Lang } : {}), ...(th ? { theme: th as ThemeMode } : {}) });
        }
        if (q.get('seed') === '1' && db.sessions.length === 0) db.replaceAll(sampleData());
        if (q.get('reset') === '1') {
            db.replaceAll({ sessions: [], templates: [], body: [], checkins: [], cardio: [] });
            db.setActive(null);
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

    const startSession = (entries: TemplateEntry[], name: string) => {
        const built: SessionEntry[] = entries.map((e) => {
            const ex = EX_BY_ID[e.exId];
            return {
                exId: e.exId,
                target: e.reps,
                rest: e.rest || (ex ? ex.rest : 120),
                active: e.active || db.settings.activeSet,
                sets: Array.from({ length: Math.max(1, e.sets) }, () => ({ reps: e.reps[0], weight: e.weight, rir: 2, at: 0, done: false })),
            };
        });
        const session: Session = { id: uid('s'), at: Date.now(), name, entries: built };
        const active: Active = { session, ex: 0, set: 0, phase: 'ready', endsAt: null, pausedLeft: null, startedAt: Date.now() };
        db.setActive(active);
        setTab('session');
    };

    const props = { t, lang, go: setTab, draft, setDraft, startSession };
    return <div className="ld-app" dir={lang === 'ar' ? 'rtl' : 'ltr'} lang={lang}>
        <header className="ld-bar">
            <div className="ld-brand">
                <span className="ld-mark">LOAD</span>
                <span className="ld-brand-sub">{t('tagline')}</span>
            </div>
            <div className="ld-store" title={t('storage')}>{db.ready ? t('storage') : t('storageOff')}</div>
        </header>
        <nav className="ld-tabs" aria-label="sections">
            {TABS.map((x) => <button key={x.id} type="button" onClick={() => setTab(x.id)}
                className={`ld-tab${tab === x.id ? ' is-on' : ''}`} aria-current={tab === x.id}>{t(x.key)}</button>)}
        </nav>
        <main className="ld-main">
            {tab === 'today' ? <Home {...props} /> : null}
            {tab === 'library' ? <Library {...props} /> : null}
            {tab === 'build' ? <Builder {...props} /> : null}
            {tab === 'cardio' ? <Cardio {...props} /> : null}
            {tab === 'progress' ? <Progress {...props} /> : null}
            {tab === 'settings' ? <SettingsScreen {...props} /> : null}
            {tab === 'session' ? <SessionScreen {...props} /> : null}
        </main>
    </div>;
}

type BoundaryProps = { db: ReturnType<typeof useDB>; children: React.ReactNode };

class Boundary extends React.Component<BoundaryProps, { err: string | null }> {
    state = { err: null as string | null };

    componentDidMount() {
        window.addEventListener('error', this.onGlobal);
        window.addEventListener('unhandledrejection', this.onReject);
    }

    componentWillUnmount() {
        window.removeEventListener('error', this.onGlobal);
        window.removeEventListener('unhandledrejection', this.onReject);
    }

    onGlobal = (e: ErrorEvent) => { this.setState({ err: 'error: ' + (e.message || 'unknown') }); };

    onReject = (e: PromiseRejectionEvent) => { this.setState({ err: 'rejection: ' + String((e.reason && (e.reason.message || e.reason)) || 'unknown') }); };

    static getDerivedStateFromError(e: unknown) {
        return { err: 'render: ' + String((e as Error)?.message || e) };
    }

    render() {
        if (this.state.err) {
            return <div className="ld-crash" dir="ltr">
                <b>Something went wrong</b>
                <pre>{this.state.err}</pre>
                <div className="ld-crash-btns">
                    <button type="button" onClick={() => this.setState({ err: null })}>Dismiss</button>
                    <button type="button" onClick={() => { this.props.db.setActive(null); this.setState({ err: null }); }}>Drop workout in progress</button>
                </div>
            </div>;
        }
        return this.props.children;
    }
}

function Inner() {
    const db = useDB();
    return <Boundary db={db}><Shell /></Boundary>;
}

class OuterBoundary extends React.Component<{ children: React.ReactNode }, { err: string | null }> {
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
                    <button type="button" onClick={() => { window.location.search = '?reset=1'; }}>Clear saved data and restart</button>
                </div>
            </div>;
        }
        return this.props.children;
    }
}

export function App() {
    return <OuterBoundary><StoreProvider><Inner /></StoreProvider></OuterBoundary>;
}
