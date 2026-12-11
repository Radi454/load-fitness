# Gym mode: the in-progress workout screen

Path C owns this folder. It is the screen and the controls: what a person sees
while a set is running, the weight and reps pickers, the one action per step,
the rest controls, and the summary. It does not own the state model or the save
path; those belong to the state lane and are used through the interface below.

## What the app imports

One line in `source/src/style.css`:

```css
@import './features/workout/ui/gym.css';
```

`index.ts` exports `GymSession`, `GymDefaultsCard`, `buildView`, and the types.

## Wiring the screen (`screens/Session.tsx`)

`GymSession` is presentational: one `GymView` in, one `GymActions` out. The
screen builds the view with `buildView` and maps the actions onto the store
methods the state lane added. Nothing else in `Session.tsx` changes: the swap
sheet, the info sheet, the finish flow and the sounds stay where they are.

```tsx
import { GymSession, buildView } from '../features/workout/ui';
import type { GymDraftPatch } from '../features/workout/ui';

/* inside SessionScreen, after `entry`, `set`, `last` are known */
const view = buildView({
    lang, unit: db.settings.unit, active: a, entry, exercise: ex,
    last: last ? { weight: last.weight, reps: last.reps, bodyweight: last.weight <= 0 } : null,
    sessions: db.sessions, settings: db.settings, now, saving: pending,
    groupLabel: ex ? gLabel(ex.group, lang) : '',
});

const draft = (patch: GymDraftPatch) => db.patchActive({
    draft: {
        weight: patch.weight ?? view.draft.weight,
        reps: patch.reps ?? view.draft.reps,
        bodyweight: patch.bodyweight ?? (patch.weight !== undefined ? false : view.draft.bodyweight),
        source: 'draft',
    },
});

<GymSession
    view={view}
    summaryOpen={summary}
    flash={flash}
    error={db.writeError === 'set' ? t('setNotSaved') : ''}
    figure={ex ? <Figure ex={ex} height={150} playing={a.phase === 'ready'} /> : undefined}
    actions={{
        onDraft: draft,
        onPickLast: () => db.patchActive({ draft: lastDraftFor(entry.exId) }),
        onStartSet: () => void db.startSet(),
        onFinishSet: () => void db.finishSet(),
        onConfirmSet: () => void db.confirmSet({ weight, reps }),
        onLogSet: () => void db.saveSetFast({ weight, reps }),
        onPause: () => update({ pausedLeft: a.endsAt ? Math.max(0, a.endsAt - Date.now()) : 0, endsAt: null }),
        onResume: () => update({ endsAt: Date.now() + (a.pausedLeft || 0), pausedLeft: null }),
        onExtendRest: () => void db.extendRest(30000),
        onSkipRest: () => void db.skipRest(),
        onUndo: undoLast,
        onFinishSession: () => setSummary(true),
        onSwap: () => setSwapOpen(true),
        onInfo: () => setInfoOpen(true),
        onSkipExercise: skipExercise,
        onOpenSet: (i) => { seeded.current = ''; update({ ex: i, set: 0, phase: 'ready', endsAt: null, pausedLeft: null }); },
        onCloseSummary: () => setSummary(false),
        onDiscard: discard,
    }}
/>
```

The confirmation is the store's answer, not the screen's: `onConfirmSet` and
`onLogSet` call a method that resolves only after the write is on disk, and the
screen shows «تم حفظ المجموعة» on the flash the caller passes in, never on the
tap. A refusal leaves the same action live and shows the error line.

## Wiring the settings card (`screens/Settings.tsx`)

```tsx
<GymDefaultsCard
    lang={lang}
    unit={s.unit}
    weight={s.defaultWeight}
    reps={s.defaultReps}
    timer={s.measureSetTime}
    onChange={(patch) => db.patchSettings(patch)}
/>
```

Place it under the existing rest card.

## What the state lane owes this screen

The screen reads these and degrades to the fast path when they are absent, which
is the default the person asked for:

| Field | On | Meaning |
| --- | --- | --- |
| `active.draft` | `Active` | The two numbers and where they came from. The screen displays it and edits it; it never seeds it. |
| `active.setStartedAt` | `Active` | The set stopwatch counts up from here. Absent means the countdown from `endsAt`. |
| `active.restStartedAt` | `Active` | The rest that is running now, added to the total the summary shows. |
| `active.phase = 'confirm'` | `Phase` | Finished, rest running, numbers still editable. The screen offers «تأكيد». |
| `set.startedAt` / `set.finishedAt` | `SetLog` | A measured set. A set without them reads «غير مقاس», never 0:00. |
| `set.restMs` | `SetLog` | The rest taken after that set, for the summary. |
| `settings.defaultWeight` / `defaultReps` | `Settings` | The starting point a set falls back to. |
| `settings.measureSetTime` | `Settings` | Fast path (false) or measured (true). |

Seeding is the state lane's rule (draft, then the last work set today, then
settings) and is not duplicated here: `buildView` only falls back to a display
value when `active.draft` is null, so an old snapshot still renders.

## Hooks the E2E lane drives

| Attribute | Element |
| --- | --- |
| `data-gym="weight"` / `"reps"` | the element showing that number |
| `data-gym="set"` | «مجموعة 2 من 4» |
| `data-gym="last-time"` | the one-tap last-time button, whose text carries the previous load |
| `data-gym="timer"` | the set stopwatch |
| `data-gym="rest"` | the rest countdown |
| `data-gym="custom-input"` | the one number field in a picker sheet |
| `data-gym="summary-session"` / `"summary-set-time"` / `"summary-rest"` | the three summary numbers |

The action labels are «سجّل المجموعة» / Log set, «ابدأ المجموعة» / Start set,
«خلصت المجموعة» / Finish set, «تأكيد» / Confirm, «تخطَّ الراحة» / Skip rest,
«+30», «إنهاء الحصة» / Finish session.

## What is stubbed or not built here

- The screen has no opinion about `settings.activeSet`: the work phase counts up
  from `setStartedAt` and never counts down, per the spec.
- The sounds and the vibration on a timer expiry stay in `Session.tsx`; this
  folder does not play them.
- Nothing here touches the outbox. A set is written by the state lane's methods,
  which go through the existing queue, so the session still uploads as one
  operation at close.
- No screenshots of the app shell: the harness below renders the component
  alone, with the app's real CSS.

## Dev harness

```sh
node src/features/workout/ui/dev/shots.mjs            # 33 states → /downloads/gym-shots
node src/features/workout/ui/dev/shots.mjs --only 04  # one state
node src/features/workout/ui/dev/shots.mjs --audit    # every state in ar + en, flags bare keys
node src/features/workout/ui/dev/check-strings.mjs    # every key used exists, both languages filled
```

Each state asserts its own outcome before the screenshot is taken: the counter
reads 2 of 4, the timer is in range, the primary action is the right one for the
phase, a fast set reads «غير مقاس», a refused write keeps the action live. A
screenshot that only looks right is not evidence.
