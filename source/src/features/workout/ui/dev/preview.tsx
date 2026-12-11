/* Screenshot harness for the gym-mode session screen. DEV ONLY: not imported by
 * the app.
 *
 *   ?screen=ready-fast|ready-measured|work|confirm|rest|rest-over|last-set
 *         |picker-weight|picker-reps|bodyweight|fractional|summary-measured
 *         |summary-fast|saving|error|defaults|lb|partial
 *   &lang=ar|en  &theme=light|dark
 *
 * The real component, driven by a fixture session: the draft, the phase and the
 * clock move the way the state lane's methods move them, so what a screenshot
 * shows is the component's own render, not a mock of it. */
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '../../../../style.css';
import '../gym.css';
import { Figure } from '../../../../ui';
import { EX_BY_ID } from '../../../../data/exercises';
import type { Active, Lang, Session, SessionEntry, SetLog, Settings, Unit } from '../../../../lib/types';
import { DEFAULT_SETTINGS } from '../../../../lib/types';
import { GymSession } from '../GymSession';
import { GymDefaultsCard } from '../GymDefaultsCard';
import { buildView } from '../adapter';
import type { GymDraft } from '../types';
import { GROUP_WORD } from '../../../../lib/plan';
import { gt } from '../i18n';

const params = new URLSearchParams(window.location.search);
const screen = params.get('screen') || 'ready-fast';
const lang = (params.get('lang') as Lang) || 'ar';
const theme = params.get('theme') || 'light';
document.documentElement.setAttribute('data-ld-theme', theme);
document.documentElement.setAttribute('lang', lang);
document.documentElement.setAttribute('dir', lang === 'ar' ? 'rtl' : 'ltr');

const unit: Unit = screen === 'lb' ? 'lb' : 'kg';
const measured = screen === 'ready-measured' || screen === 'work' || screen === 'confirm' || screen === 'summary-measured';
const now0 = Date.now();

const settings: Settings & { defaultWeight: number; defaultReps: number; measureSetTime: boolean } = {
    ...DEFAULT_SETTINGS,
    lang,
    unit,
    onboarded: true,
    defaultWeight: 20,
    defaultReps: 10,
    measureSetTime: measured,
};

type FxSet = Partial<SetLog> & { startedAt?: number; finishedAt?: number; restMs?: number };
type FxActive = Omit<Active, 'phase'> & {
    phase: 'ready' | 'work' | 'confirm' | 'rest';
    setStartedAt?: number | null;
    restStartedAt?: number | null;
    restingSet?: number | null;
    draft?: GymDraft | null;
};
const set = (o: FxSet): SetLog => ({ reps: 10, weight: 20, rir: 2, at: 0, done: false, kind: 'work', ...o }) as SetLog;
const entry = (exId: string, sets: SetLog[], rest = 120, target: [number, number] = [8, 12]): SessionEntry => ({ exId, sets, target, rest, active: 40 });

const session: Session = {
    id: 'fixture-gym',
    at: now0 - 14 * 60_000,
    name: 'Upper A',
    entries: [
        entry('bench-press', [
            /* A measured set carries its own stamps; a fast set has none, which is
               what the summary has to show as «غير مقاس» rather than 0:00. */
            set({
                reps: 8, weight: 60, done: true, at: now0 - 9 * 60_000,
                ...(measured ? { startedAt: now0 - 9.6 * 60_000, finishedAt: now0 - 9 * 60_000 - 18_000, restMs: 95_000 } : {}),
            }),
            set({}),
            set({}),
            set({}),
        ]),
        entry('push-up', [set({ reps: 12 }), set({ reps: 12 }), set({ reps: 12 })], 90),
        entry('barbell-squat', [set({ reps: 6 }), set({ reps: 6 })], 150),
    ],
};

const lastOf = (exId: string): { weight: number; reps: number; bodyweight: boolean } | null =>
    exId === 'bench-press' ? { weight: 60, reps: 8, bodyweight: false }
        : exId === 'push-up' ? { weight: 0, reps: 12, bodyweight: true }
        : null;

function scenario(): { active: FxActive; summaryOpen: boolean; saving: boolean; error: string } {
    const base = { session, ex: 0, set: 1, startedAt: session.at } as FxActive;
    switch (screen) {
        case 'ready-measured':
        case 'saving':
            return { active: { ...base, phase: 'ready', endsAt: null, pausedLeft: null, draft: { weight: 20, reps: 10, bodyweight: false, source: 'settings' } }, summaryOpen: false, saving: screen === 'saving', error: '' };
        case 'work':
            return { active: { ...base, phase: 'work', endsAt: null, pausedLeft: null, setStartedAt: now0 - 42_000, draft: { weight: 20, reps: 10, bodyweight: false, source: 'settings' } }, summaryOpen: false, saving: false, error: '' };
        case 'confirm':
            return { active: { ...base, phase: 'confirm', endsAt: now0 + 72_000, pausedLeft: null, restStartedAt: now0 - 48_000, restingSet: 1, setStartedAt: now0 - 90_000, draft: { weight: 25, reps: 8, bodyweight: false, source: 'draft' } }, summaryOpen: false, saving: false, error: '' };
        case 'rest':
            return { active: { ...base, phase: 'rest', endsAt: now0 + 38_000, pausedLeft: null, restStartedAt: now0 - 82_000, restingSet: 1, draft: { weight: 20, reps: 10, bodyweight: false, source: 'settings' } }, summaryOpen: false, saving: false, error: '' };
        case 'rest-over':
            return { active: { ...base, phase: 'rest', endsAt: now0 - 4_000, pausedLeft: null, restStartedAt: now0 - 124_000, restingSet: 1, draft: { weight: 20, reps: 10, bodyweight: false, source: 'settings' } }, summaryOpen: false, saving: false, error: '' };
        case 'last-set': {
            const lastSession: Session = { ...session, entries: session.entries.map((e, i) => i === 0 ? { ...e, sets: e.sets.map((s) => ({ ...s, done: true, at: now0 - 60_000, reps: 8, weight: 60 })) } : e) };
            return { active: { ...base, session: lastSession, ex: 2, set: 1, phase: 'rest', endsAt: now0 - 2_000, pausedLeft: null, restStartedAt: now0 - 150_000, draft: { weight: 40, reps: 6, bodyweight: false, source: 'lastSet' } }, summaryOpen: false, saving: false, error: '' };
        }
        case 'bodyweight':
            return { active: { ...base, ex: 1, set: 0, phase: 'ready', endsAt: null, pausedLeft: null, draft: { weight: 0, reps: 12, bodyweight: true, source: 'draft' } }, summaryOpen: false, saving: false, error: '' };
        case 'fractional':
            return { active: { ...base, phase: 'ready', endsAt: null, pausedLeft: null, draft: { weight: 17.5, reps: 13, bodyweight: false, source: 'draft' } }, summaryOpen: false, saving: false, error: '' };
        case 'summary-measured':
            return { active: { ...base, phase: 'rest', endsAt: now0 - 1_000, pausedLeft: null, restStartedAt: now0 - 121_000, draft: { weight: 20, reps: 10, bodyweight: false, source: 'settings' } }, summaryOpen: true, saving: false, error: '' };
        case 'summary-fast':
            return { active: { ...base, phase: 'ready', endsAt: null, pausedLeft: null, draft: { weight: 20, reps: 10, bodyweight: false, source: 'settings' } }, summaryOpen: true, saving: false, error: '' };
        case 'error':
            return { active: { ...base, phase: 'ready', endsAt: null, pausedLeft: null, draft: { weight: 20, reps: 10, bodyweight: false, source: 'settings' } }, summaryOpen: false, saving: false, error: gt(lang, 'setNotSaved') };
        case 'partial':
            return {
                active: {
                    ...base, set: 2, phase: 'ready', endsAt: null, pausedLeft: null,
                    session: { ...session, entries: session.entries.map((e, i) => i === 0 ? { ...e, sets: e.sets.map((s, k) => ({ ...s, done: k < 2, at: k < 2 ? now0 - 60_000 : 0 })) } : e) },
                    draft: { weight: 60, reps: 8, bodyweight: false, source: 'lastSet' },
                }, summaryOpen: false, saving: false, error: '',
            };
        case 'ready-fast':
        default:
            return { active: { ...base, phase: 'ready', endsAt: null, pausedLeft: null, draft: { weight: 20, reps: 10, bodyweight: false, source: 'settings' } }, summaryOpen: false, saving: false, error: '' };
    }
}

function Harness() {
    const start = scenario();
    const [active, setActive] = useState<FxActive>(start.active);
    const [draft, setDraft] = useState<GymDraft>(start.active.draft ?? { weight: 20, reps: 10, bodyweight: false, source: 'settings' });
    const [saving, setSaving] = useState(start.saving);
    const [summaryOpen, setSummaryOpen] = useState(start.summaryOpen);
    const [flash, setFlash] = useState('');
    const [now, setNow] = useState(Date.now());
    useEffect(() => {
        const id = window.setInterval(() => setNow(Date.now()), 500);
        return () => window.clearInterval(id);
    }, []);

    if (screen === 'defaults') {
        const [w, setW] = useState(20);
        const [r, setR] = useState(10);
        const [timer, setTimer] = useState(false);
        return <div className="ld-app" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
            <GymDefaultsCard lang={lang} unit={unit} weight={w} reps={r} timer={timer}
                onChange={(p) => { if (p.defaultWeight !== undefined) setW(p.defaultWeight); if (p.defaultReps !== undefined) setR(p.defaultReps); if (p.measureSetTime !== undefined) setTimer(p.measureSetTime); }} />
        </div>;
    }

    const withDraft: FxActive = { ...active, draft };
    const entryNow = withDraft.session.entries[withDraft.ex];
    const exercise = EX_BY_ID[entryNow.exId];
    const view = buildView({
        lang, unit, active: withDraft, entry: entryNow, exercise,
        last: lastOf(entryNow.exId),
        sessions: [],
        settings: { ...settings, measureSetTime: measured },
        now,
        saving,
        groupLabel: GROUP_WORD[exercise.group][lang],
    });

    const draftEdit = (patch: { weight?: number; reps?: number; bodyweight?: boolean }) => {
        setDraft((d) => ({
            weight: patch.weight !== undefined ? patch.weight : patch.bodyweight ? 0 : d.weight,
            reps: patch.reps !== undefined ? patch.reps : d.reps,
            bodyweight: patch.bodyweight !== undefined ? patch.bodyweight : d.bodyweight,
            source: 'draft',
        }));
    };

    const actions = {
        onDraft: draftEdit,
        onPickLast: () => { const l = lastOf(entryNow.exId); if (l) setDraft({ ...l, source: 'lastSession' }); },
        onStartSet: () => { setActive((a) => ({ ...a, phase: 'work', setStartedAt: Date.now(), endsAt: null })); },
        onFinishSet: () => { setActive((a) => ({ ...a, phase: 'confirm', restStartedAt: Date.now(), endsAt: Date.now() + entryNow.rest * 1000 })); },
        onConfirmSet: () => {
            setSaving(true);
            window.setTimeout(() => {
                setSaving(false);
                setFlash(gt(lang, 'saved'));
                setActive((a) => ({ ...a, phase: 'rest', endsAt: Date.now() + entryNow.rest * 1000, restStartedAt: Date.now() }));
            }, 250);
        },
        onLogSet: () => {
            setSaving(true);
            window.setTimeout(() => {
                setSaving(false);
                setFlash(gt(lang, 'saved'));
                setActive((a) => ({ ...a, phase: 'rest', endsAt: Date.now() + entryNow.rest * 1000, restStartedAt: Date.now() }));
            }, 250);
        },
        onPause: () => setActive((a) => ({ ...a, pausedLeft: 0 })),
        onResume: () => setActive((a) => ({ ...a, pausedLeft: null })),
        onExtendRest: () => setActive((a) => ({ ...a, endsAt: (a.endsAt || Date.now()) + 30_000 })),
        onSkipRest: () => setActive((a) => ({ ...a, phase: 'ready', endsAt: null, restStartedAt: null } as typeof a)),
        onUndo: () => setActive((a) => ({ ...a, phase: 'ready', endsAt: null } as typeof a)),
        onFinishSession: () => setSummaryOpen(true),
        onSwap: () => undefined,
        onInfo: () => undefined,
        onSkipExercise: () => undefined,
        onOpenSet: (i: number) => setActive((a) => ({ ...a, ex: i, set: 0, phase: 'ready', endsAt: null } as typeof a)),
        onCloseSummary: () => setSummaryOpen(false),
        onDiscard: () => setSummaryOpen(false),
    };

    return <div className="ld-app" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
        <GymSession view={view} actions={actions} summaryOpen={summaryOpen} flash={flash} error={start.error}
            figure={exercise ? <Figure ex={exercise} height={150} playing={false} /> : undefined} />
        <div className="ld-navspace" />
    </div>;
}

createRoot(document.getElementById('root') as HTMLElement).render(<Harness />);
