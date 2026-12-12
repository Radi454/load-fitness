# Gym mode: the in-progress workout screen

Path C owns this folder. It is the screen and the controls: what a person sees
while a set is running, the weight and reps pickers, the one action per step,
the rest controls, and the summary. It does not own the state model or the save
path; those belong to the state lane and are used through the interface below.

## What the app imports

`source/src/style.css` carries the stylesheet import (already added):

```css
@import './features/workout/ui/gym.css';
```

`index.ts` exports `GymSession`, `GymDefaultsCard`, `buildView`, and the types.

## Where it is wired

`screens/Session.tsx` is the owner of this screen and renders `<GymSession>`:
the old inline flow is gone, not kept beside it. That file owns the talk to the
state lane (`db.startSet`, `db.finishSet`, `db.confirmSet`, `db.saveSetFast`,
`db.skipRest`, `db.extendRest`, `db.settleRest`, `db.setDraft`,
`db.undoLastSet`), the swap and info sheets, the sounds, and the finish flow.
`buildView` turns `active` into the screen's view; the screen never reads the
store and never writes a set.

The draft is seeded from `seedDraft` (the state lane's rule: the person's own
draft, then the last work set today, then the settings) on the set the person is
on, and only when the state holds no draft. A stored draft always wins, so a
reload lands on the same numbers.

`screens/Settings.tsx` renders `<GymDefaultsCard>` with `settings.defaultWeight`,
`settings.defaultReps` and `settings.measureSetTime`, and writes them back
through `db.patchSettings`.

### The one action, per state

| State | Primary | Notes |
| --- | --- | --- |
| ready, first set, measured | ابدأ المجموعة / Start set | starts the stopwatch |
| ready, after a set, measured | ابدأ المجموعة التالية / Start the next set | the rest ended; starting stays the person's call |
| ready, fast path | سجّل المجموعة / Log set | writes the set and starts the rest in one tap |
| work | خلصت المجموعة / Finish set | pause and resume sit under the clock |
| confirm | تأكيد / Confirm | the rest is already running and the numbers are still editable |
| rest, before the deadline | none | only +30 and skip |
| every set recorded | إنهاء الحصة / Finish session | opens the summary first |

The summary sheet's own button is what closes the session, and the plan card's
button reads «ملخص الحصة» / Session summary, so no two buttons on the screen
carry the same name.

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
| `data-gym="rest-timer"` | the rest countdown |
| `data-gym="ready"` / `"rest"` / `"finish"` | the primary button in the bar, reporting the phase it acts in (the countdown is `rest-timer`, so the two never share a value) |
| `data-gym="custom-input"` | the one number field in a picker sheet |
| `data-gym="summary-session"` / `"summary-set-time"` / `"summary-rest"` | the three summary numbers |

The action labels are «سجّل المجموعة» / Log set, «ابدأ المجموعة» / Start set,
«خلصت المجموعة» / Finish set, «تأكيد» / Confirm, «تخطَّ الراحة» / Skip rest,
«+30», «إنهاء الحصة» / Finish session.

## What is stubbed or not built here

- The screen has no opinion about `settings.activeSet`: the work phase counts up
  from `setStartedAt` and never counts down, per the spec. The field stays in
  `Settings` unused so old backups keep validating.
- The sounds and the vibration on a timer expiry stay in `Session.tsx`; this
  folder does not play them.
- Nothing here touches the outbox. A set is written by the state lane's methods,
  which go through the existing queue, so the session still uploads as one
  operation at close.
- A rep count is a whole number: the custom reps field accepts the characters you
  type, holds a fractional value as invalid with the confirm disabled and the
  reason shown, and never rounds it and never drops the dot into a bigger number.
  The weight field takes a fraction, because 17.5 kg is a weight.
- Bodyweight is offered on a movement whose own equipment is bodyweight. A
  loaded movement done on a bar (weighted pull-up) has no bodyweight option yet.

## Dev harness

```sh
node src/features/workout/ui/dev/shots.mjs              # 31 states → /downloads/gym-shots
node src/features/workout/ui/dev/shots.mjs --half 1     # half the states (the run is long)
node src/features/workout/ui/dev/shots.mjs --only 04    # one state
node src/features/workout/ui/dev/shots.mjs --no-build   # reuse the last dev build
node src/features/workout/ui/dev/check-strings.mjs      # every key used exists, both languages filled
```

This is not a component harness any more: it builds the app, serves it, seeds the
same IndexedDB snapshot the e2e suite seeds, opens the session screen and drives
it with real clicks against the real store. Each state asserts its own outcome
before the screenshot: the counter, the numbers, the source line, the one action
for the phase, and the store's own answer afterwards (the confirmed set is on
disk with its measured stamps, a draft edit reached the disk, two taps wrote one
set, an expired rest was settled onto the set it followed). A picture that only
looks right is not evidence.
