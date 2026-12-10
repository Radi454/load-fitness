# Lane U handover: the sync UI states

Branch `feat/sync-ui-states`, cut from `feat/sync-supabase` (the lane S branch,
which carries `docs/sync/contract-draft.md` and the schema). The draft contract in
this tree is the attached `load-sync-contract-draft-aa7ec75e.md`; the two files
are byte-identical.

Lane U is the screens only: the four visible states of §5, account switching with
operations still pending, Arabic and English, RTL-safe. No Supabase client, no
migrations, no network. Everything is driven through one port so lane L can plug
the real client in without touching a screen.

## What the user sees

| State | English | Arabic | When |
| --- | --- | --- | --- |
| saved | Saved on this device | محفوظ على الجهاز | nothing owed, never synced |
| waiting | Waiting to sync | في انتظار المزامنة | operations queued |
| synced | Synced | متزامن | nothing owed, synced at least once |
| failed | Not synced | المزامنة وقفت | a send left work behind |

The strip sits under the masthead on every screen, one line, with the reason and
the count beside the state: `Waiting to sync · 2 changes`, or
`Not synced · Tap retry to send it again.` with a Retry button. Retry appears only
when a retry can fix the failure by itself (`retryable` in `state.ts`). A conflict
shows what happened instead of a retry that cannot work:

- `conflict_rev` → "Updated on another device. Re-reading it."
- `conflict_deleted` → "Removed on another device."

The Settings screen gets a Sync card: account, state, what is owed, last sync
time, Sync now, and the way into the accounts sheet. On a test port the card says
so in one line ("Test port: no server is connected in this build.").

Account switching (contract §5): the accounts sheet lists every account with its
own pending count. Switching is allowed with work outstanding. Leaving an account
that owes operations asks first and says how many, and that they stay with that
account. The outbox is per account in the port, so nothing crosses over.

## How it is built

`source/src/features/sync/`

| File | Holds |
| --- | --- |
| `contract.ts` | `SyncPort`, `SyncOp`, `OpOutcome`, `Account`. Types only; the rules it names are the contract's §1, §3 and §5 |
| `state.ts` | `deriveSyncState`: pure, no React, no clock. The four states and the reason line |
| `fake-port.ts` | `FakeSyncPort`: an in-memory stand-in that behaves like the contract (duplicate op ids, revision conflicts, tombstones, per-account outboxes, injected faults) |
| `useSync.tsx` | `SyncProvider` / `useSync`: reads the port, sends when asked, derives the view. One automatic attempt per queue size, never a retry loop |
| `SyncStatus.tsx` | `SyncBar` (the strip) and `SyncCard` (Settings) |
| `AccountSheet.tsx` | Account list, pending badges, the confirm step |
| `index.ts` | `createSyncPort()`: the fake port under `if (__DEV__)`, `null` otherwise |

Wiring is two lines in `App.tsx` (provider around the shell, `<SyncBar/>` under
the header) and one in `Settings.tsx` (`<SyncCard/>`).

### Why nothing ships

`createSyncPort()` returns `null` in every production build. A fake port in the
shipped bundle would let the app claim "Synced" with no server behind it, which is
exactly the kind of quiet lie this project already guards against with the P0
dev-parameter work. The gate is mechanical:

- `scripts/build.mjs` fails the build if `fake-sync-port` (the fake port's marker
  string) reaches `assets/app.*.js`.
- `scripts/check-bundle.mjs` checks the committed artifacts for the same marker.
- Verified: the marker is absent from the production bundle, and a production
  build renders no strip at all (`syncbars: 0`).

The screens and the state derivation do ship (about 13 KB of the bundle). They
render nothing until a port exists, and they are what lane L needs on day one.

### Reviewing it

```bash
cd source
npm run build:dev && npm run serve      # then open 127.0.0.1:8080/?dev=1&onboarded=1&sync=waiting
```

`?sync=saved|waiting|synced|failed|conflict` picks the state; add `&lang=ar` for
the Arabic, RTL version. Settings → Sync → Accounts opens the sheet.

## Arabic and RTL

- Every string is in `i18n.ts` with an English and an Arabic column, in the
  register the app already uses (Egyptian colloquial where the app is colloquial).
- Counted nouns go through `countPhrase`, which is why "1 change", "2 changes"
  and 11+ read correctly: `تغيير واحد`, `تغييران`, `3 تغييرات`, `11 تغيير`. A new
  `change` kind was added to the same table as `exercise`/`session`/`set`.
- The CSS uses logical properties only: `margin-inline-start`, `inset-inline`,
  `padding-inline`. There is no `left`/`right` in the stylesheet, so the strip and
  the account rows mirror from `dir` alone, with no RTL overrides to drift.
- Long reasons wrap instead of being cut. A truncated reason reads as a different
  reason.
- Checked by eye at 390×844 in both directions: the four states, the Settings
  card, the accounts sheet, and the confirm step (screenshots taken from the dev
  build, English and Arabic).

## Dead code removed (36 unused symbols found, 35 removed)

Found with `npx tsc --noEmit --noUnusedLocals --noUnusedParameters` on the base
commit: 36 symbols in 15 files.

| File | Removed |
| --- | --- |
| `App.tsx` | `EXERCISES`, the whole `data/extra` import (`metaOf`, `needsMet`), `estimateMinutes`, `trimToMinutes`, `sampleData`, type `Settings`, type `ThemeMode` |
| `screens/Plans.tsx` | `React` default import, `useMemo`, `Chip`, `Num`, `EXERCISES`, `uid`, type `GroupId`, type `Template`, `GROUPS`, `ExerciseCard`, `ExerciseSheet`, `gLabel` |
| `screens/Progress.tsx` | `React` default import, the unused `lang` parameter of `cmpSentence` (and its call site), `const week = weeklySets(sessions, 8)` (and `weeklySets` from the import) |
| `screens/Settings.tsx` | `React` default import, the unused `onBack` prop (and the prop at its call site in `App.tsx`) |
| `screens/Today.tsx` | `React` default import, `Sheet` |
| `lib/store.tsx` | `const CHUNKS = 6` |
| `main.tsx`, `screens/Build.tsx`, `Cardio.tsx`, `EditSession.tsx`, `FirstRun.tsx`, `Library.tsx`, `Session.tsx`, `screens/shared.tsx` | the unused `React` default import (the automatic JSX runtime does not need it) |

No behaviour changed. The 16-check acceptance suite (`node scripts/e2e.mjs`)
passes on the rebuilt production bundle, including the workout session flow and
the P0 dev-parameter gates.

### What stayed, and why

- **`features/nutrition/contracts/fixtures.ts`: the unused `ResolvedQuantity`
  import stays.** That directory is the frozen nutrition contract owned by paths
  A, B, C and D, and its README says a change there is a contract change that has
  to be announced before it merges. Removing one import is harmless in itself, but
  it is still a change to a file another lane owns, and this branch was told to
  stay off the nutrition work. It is the only symbol left.
- Because of that one symbol, `tsconfig.json` still has `noUnusedLocals: false`.
  When paths A–D next touch `fixtures.ts`, flipping that flag to `true` makes this
  cleanup a permanent gate instead of a one-off pass. That is their call, not this
  branch's.
- `scripts/devtools.ts` keeps `estimateMinutes`, `trimToMinutes` and `sampleData`
  imports: it uses them for the dev hooks. Only `App.tsx`'s copies were dead.

## Bundle

| | Before | After | Delta |
| --- | --- | --- | --- |
| `assets/app.*.js` | 6,308,053 B | 6,321,194 B | +13,141 B (+0.21%) |
| `assets/app.*.css` | 687,246 B | 688,866 B | +1,620 B (+0.24%) |

The committed artifacts are rebuilt from this tree, as the repo does on every
change (`npm run build`). `npm run check:bundle` is clean, and the fake port is
absent.

## Tests

`source/tests/sync-ui.test.ts` (15 checks; the suite goes from 22 to 37, `npm test`, no browser):

- the four states, each transition, and which detail line each one gets;
- `conflict_rev` and `conflict_deleted` are failures, not retries;
- the same op id twice is `duplicate` and writes once;
- a retry after a dropped connection keeps its op id and applies once;
- a stale `baseRev` is `conflict_rev` and stays owed;
- an edit against a tombstone is `conflict_deleted` and stays owed;
- switching accounts with work pending never sends it under the other account;
- every sync string exists in both languages, and the Arabic count forms;
- the stylesheet has no physical `left`/`right` spacing.

Not covered by an automated test: the strip itself in a browser. It only exists
where a port exists, which is a dev build, and the project's e2e suite runs
against a production build. It was checked by eye instead. Once lane L lands a
live port, the strip becomes testable in the normal suite, and that is the moment
to add it.

## What lane L has to do

1. Implement `SyncPort` (`contract.ts`) over the real client: `accounts`,
   `currentAccount`, `switchAccount`, `pending`, `flush`, `subscribe`.
2. Return it from `createSyncPort()` in `features/sync/index.ts`, replacing the
   `__DEV__` branch. Nothing else changes: the screens read the port, never the
   database.
3. Keep `op_id` across retries and keep the outbox per account; the UI assumes
   both (and the tests pin them).
4. `conflict_rev` needs the refetch-and-reapply that the contract describes. The
   UI reports the conflict and stops there; it does not resolve it.

## Open contract questions this branch did not decide

The draft's four questions are still open, and two of them land in this UI:

- **Q2, "log it again" after an edit loses to a delete.** The state and the reason
  line exist ("Removed on another device."), but there is no "log it again" action
  yet, because the question is whether it appears immediately or only in a
  conflict list. Nothing here presumes either answer.
- **Q3, targets as one row or dated revisions.** No targets UI on this branch.
- **Q4, restore into a synced account.** Untouched; restore is still the existing
  backup card.

## Not done, on purpose

- Nothing pushed to `main`, the preview branch, or any nutrition branch.
- No Supabase project, key or network call anywhere in this branch.
- No change to `docs/sync/contract-draft.md`, `supabase/`, or the nutrition
  contracts: those belong to lanes S, L and the nutrition paths.
