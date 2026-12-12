# Glacier Blue acceptance: the owner's list, one spec per item

The nine things Ibrahim named for the rebuild, and where each one is checked. Every
spec runs against any build (`LOAD_BASE_URL=<url> npx playwright test <file>`), drives
the screens by accessible name in both languages and reads numbers through the
`[data-gym]` contract, so a redesign can change every pixel without deleting a test.

| # | His words | Spec |
|---|-----------|------|
| 1 | save and reopen | `tests/glacier-acceptance.spec.ts` -> `1. a saved set survives a cold reopen...` |
| 2 | rest 0 and 30 | `tests/glacier-acceptance.spec.ts` -> `2a. a rest of 0...` and `2b. a rest of 30...` |
| 3 | +30 and skip and undo | `tests/glacier-acceptance.spec.ts` -> `3. +30 adds half a minute...` |
| 4 | rapid presses | `tests/glacier-acceptance.spec.ts` -> `4. three presses in a row...` |
| 5 | opening and closing the info panel | `tests/glacier-acceptance.spec.ts` -> `5. opening and closing the info panel...` |
| 6 | equipment switch | `tests/glacier-acceptance.spec.ts` -> `6. switching equipment off...` |
| 7 | the upgrade on the same profile with an old record and a session in progress | `tests/glacier-acceptance.spec.ts` -> `7. an old record and a session in progress...` |
| 8 | adding and repeating a meal | `tests/meal-logging.spec.ts` -> `meal logging: five items, offline, repeated, and a recipe` (already a spec; not copied) |
| 9 | two-device sync | `tests/sync-two-device.spec.ts` and `tests/sync-two-device-food.spec.ts`, collected only when `LOAD_SYNC_SPECS=1` and run by `node scripts/e2e-sync.mjs` (needs Postgres and the sync API) |

Items 1-7 had no spec of their own before this file: the info panel, the equipment
switch and Undo were not driven anywhere, and the upgrade case was covered only as an
interrupted restore. Items 8 and 9 already have specs, and a second copy of a 12k-line
sync harness is a second thing to rot, so they are pointed at rather than duplicated.

## What each test refuses to do

- It never asserts on a class name from the current design.
- Where an absence is the assertion (no rest screen, no barbell alternative), the same
  query is run first on a build that has the thing, so the test cannot pass because the
  screen never rendered.
- It waits on the stored value or the visible number, never on a tap returning.

## Screenshots

`shots-glacier.mjs` is the visual rig: eight screens (today, plans, progress, nutrition,
session, rest, info, summary) in Arabic and English at 360 and 390, written with a
manifest of paths and console errors. It exits non-zero if any screen fails to capture.

    WORKTREE=<repo>/source LABEL=<ref> node scripts/shots-glacier.mjs

It needs a dev build (`npm run build:dev`), because `?dev=1&seed=1&onboarded=1` is
stripped from a production bundle on purpose. `PROD=1` drops those parameters and shoots
what a new visitor sees.
