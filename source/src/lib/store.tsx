import React, { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';
import { useLocalState } from '@instinct/files';
import type { Active, BodyEntry, CardioEntry, Checkin, Session, Settings, Template } from './types';
import { DEFAULT_SETTINGS } from './types';

const CHUNK = 22;

type Saved = { ready: boolean; message?: string };

type DB = {
    ready: boolean;
    message: string;
    settings: Settings;
    sessions: Session[];
    templates: Template[];
    body: BodyEntry[];
    checkins: Checkin[];
    cardio: CardioEntry[];
    active: Active | null;
    activeBroken: boolean;
    setSettings: (s: Settings) => void;
    addSession: (s: Session) => void;
    deleteSession: (id: string) => void;
    setTemplates: (t: Template[]) => void;
    setBody: (b: BodyEntry[]) => void;
    setCheckins: (c: Checkin[]) => void;
    setCardio: (c: CardioEntry[]) => void;
    setActive: (a: Active | null) => void;
    replaceAll: (data: { sessions?: Session[]; templates?: Template[]; body?: BodyEntry[]; checkins?: Checkin[]; cardio?: CardioEntry[]; settings?: Settings }) => void;
};

const Ctx = createContext<DB | null>(null);

function readStored(key: string): string | null {
    try {
        const w = window as unknown as { localStorage?: Storage };
        return w.localStorage ? w.localStorage.getItem(key) : null;
    } catch {
        return null;
    }
}

export function useLocalMirror() {
    return useCallback((key: string, value: unknown) => {
        try {
            const w = window as unknown as { localStorage?: Storage };
            if (w.localStorage) w.localStorage.setItem(key, JSON.stringify(value));
        } catch {
            /* storage unavailable in the hosted frame; the viewer store is used instead */
        }
    }, []);
}

export function StoreProvider({ children }: { children: React.ReactNode }) {
    const [settings, setSettingsRaw, sSaved] = useLocalState('load.v1.settings', DEFAULT_SETTINGS as Settings);
    const [c0, setC0] = useLocalState('load.v1.s0', [] as Session[]);
    const [c1, setC1] = useLocalState('load.v1.s1', [] as Session[]);
    const [c2, setC2] = useLocalState('load.v1.s2', [] as Session[]);
    const [c3, setC3] = useLocalState('load.v1.s3', [] as Session[]);
    const [templates, setTemplates, tSaved] = useLocalState('load.v1.templates', [] as Template[]);
    const [body, setBody, bSaved] = useLocalState('load.v1.body', [] as BodyEntry[]);
    const [checkins, setCheckins, ckSaved] = useLocalState('load.v1.checkins', [] as Checkin[]);
    const [cardio, setCardio, caSaved] = useLocalState('load.v1.cardio', [] as CardioEntry[]);
    const [active, setActive, aSaved] = useLocalState('load.v1.active', null as Active | null);
    const mirror = useLocalMirror();
    const [localTick, setLocalTick] = useState(0);
    const localRef = useRef<Record<string, unknown>>({});

    const activeSafe = useMemo(() => {
        const a = active as Active | null;
        if (!a || typeof a !== 'object') return null;
        if (!a.session || !Array.isArray(a.session.entries) || !a.session.entries.length) return null;
        if (typeof a.ex !== 'number' || typeof a.set !== 'number') return null;
        if (!a.session.entries[a.ex]) return null;
        return a;
    }, [active]);

    const activeBroken = !!active && !activeSafe;

    const chunks = useMemo(() => [c0, c1, c2, c3], [c0, c1, c2, c3]);
    const sessions = useMemo(() => {
        const all: Session[] = [];
        chunks.forEach((c) => { if (Array.isArray(c)) all.push(...c); });
        return all.sort((a, b) => b.at - a.at);
    }, [chunks]);

    const addSession = useCallback((s: Session) => {
        const merged = [s, ...(Array.isArray(c0) ? c0 : [])];
        const keep = merged.slice(0, CHUNK);
        const spill = merged.slice(CHUNK);
        setC0(keep);
        if (spill.length) {
            const m1 = [...spill, ...(Array.isArray(c1) ? c1 : [])];
            setC1(m1.slice(0, CHUNK));
            const sp1 = m1.slice(CHUNK);
            if (sp1.length) {
                const m2 = [...sp1, ...(Array.isArray(c2) ? c2 : [])];
                setC2(m2.slice(0, CHUNK));
                const sp2 = m2.slice(CHUNK);
                if (sp2.length) setC3([...sp2, ...(Array.isArray(c3) ? c3 : [])].slice(0, CHUNK));
            }
        }
        mirror('load.v1.s0', [s, ...(Array.isArray(c0) ? c0 : [])].slice(0, CHUNK));
    }, [c0, c1, c2, c3, setC0, setC1, setC2, setC3, mirror]);

    const deleteSession = useCallback((id: string) => {
        const filter = (arr: Session[]) => (Array.isArray(arr) ? arr.filter((x) => x.id !== id) : []);
        setC0(filter(c0)); setC1(filter(c1)); setC2(filter(c2)); setC3(filter(c3));
    }, [c0, c1, c2, c3, setC0, setC1, setC2, setC3]);

    const setSettings = useCallback((s: Settings) => {
        setSettingsRaw(s);
        mirror('load.v1.settings', s);
        setLocalTick((n) => n + 1);
    }, [setSettingsRaw, mirror]);

    const replaceAll = useCallback((data: { sessions?: Session[]; templates?: Template[]; body?: BodyEntry[]; checkins?: Checkin[]; cardio?: CardioEntry[]; settings?: Settings }) => {
        if (data.sessions) {
            const list = [...data.sessions].sort((a, b) => b.at - a.at);
            setC0(list.slice(0, CHUNK));
            setC1(list.slice(CHUNK, CHUNK * 2));
            setC2(list.slice(CHUNK * 2, CHUNK * 3));
            setC3(list.slice(CHUNK * 3, CHUNK * 4));
        }
        if (data.templates) setTemplates(data.templates);
        if (data.body) setBody(data.body);
        if (data.checkins) setCheckins(data.checkins);
        if (data.cardio) setCardio(data.cardio);
        if (data.settings) setSettings(data.settings);
    }, [setC0, setC1, setC2, setC3, setTemplates, setBody, setCheckins, setCardio, setSettings]);

    const saved: Saved[] = [sSaved, tSaved, bSaved, ckSaved, caSaved, aSaved];
    const ready = saved.every((s) => !s || s.ready !== false);
    const messages = saved.filter((s) => s && s.message).map((s) => String(s.message));
    void localTick; void localRef;

    const value: DB = {
        ready,
        message: messages[0] || '',
        settings: settings && typeof settings === 'object' ? { ...DEFAULT_SETTINGS, ...(settings as Settings) } : DEFAULT_SETTINGS,
        sessions, templates: Array.isArray(templates) ? templates : [],
        body: Array.isArray(body) ? body : [], checkins: Array.isArray(checkins) ? checkins : [],
        cardio: Array.isArray(cardio) ? cardio : [], active: activeSafe, activeBroken,
        setSettings, addSession, deleteSession,
        setTemplates: (t) => { setTemplates(t); mirror('load.v1.templates', t); },
        setBody: (b) => { setBody(b); mirror('load.v1.body', b); },
        setCheckins: (c) => { setCheckins(c); mirror('load.v1.checkins', c); },
        setCardio: (c) => { setCardio(c); mirror('load.v1.cardio', c); },
        setActive: (a) => { setActive(a); mirror('load.v1.active', a); },
        replaceAll,
    };
    return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useDB(): DB {
    const v = useContext(Ctx);
    if (!v) throw new Error('store missing');
    return v;
}

export function readBackup(): unknown {
    try {
        const raw = readStored('load.v1.backup');
        return raw ? JSON.parse(raw) : null;
    } catch {
        return null;
    }
}
