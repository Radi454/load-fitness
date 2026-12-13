# ONE MORE release status

Last checked on 13 December 2026, Cairo time.

The integrated candidate starts at `081aa2d` on `release/one-more-audit`. It combines the sync, database, and catalog fixes in draft PR #18 with Focus, Tabata, and the approved Gym Bro identity. The public deployment remains on main. The candidate is pending release review.

Local checks on the combined tree passed type checking, the production build, bundle and feature gates, and 486 unit tests. Both batches of Chrome tests passed, with 37 for workout, timers, and branding and 9 for nutrition. The browser checks ran on the same integrated preview build with isolated storage. The production build also passed all 50 service-worker checks, including offline cold starts, slow and rejected responses, and switching to a new version.

## Requirements and evidence

| Area | Current evidence | Acceptance still needed |
| --- | --- | --- |
| Workout creation, set logging, history, and resume | The hosted identity build passed Chrome checks for set logging, reload, finish, and history. The local production build passed all 12 upgrade checks from main `bb6888c`, including the saved history, active set, and work and warm-up counts. | Verify nutrition history through a production-mode upgrade. |
| Focus and Tabata | All six dedicated Chrome tests passed on the hosted `8e332bf` preview. The integrated branch waits for the interval start write before opening the screen and checks the refusal and retry in Chrome. | Review the combined hosted build. The release build currently gates both flows to preview under the Focus switch. Change the release gate only when the flows are cleared to ship. |
| ONE MORE name, Gym Bro mark, and icons | Four Chrome tests passed on the hosted `780e87f` build, covering the mark at 320, 360, and 390 px in both languages, manifest and icons, and a workout regression. Both local preview URLs serve the manifest and icons. | Check installation on iOS and Android if they are part of the release target. |
| Nutrition, custom foods, portions, and goals | The hosted PR #18 candidate passed 16 targeted Chrome checks across workout and nutrition. The unit suite skipped four tests that require the Egyptian sample fixture. | Restore or supply that fixture and verify catalog coverage for the foods planned for release. |
| Login, Google sign-in, and sync | PR #18 CI passed synthetic Auth/PostgREST, two-device, and mock Google tests. The integrated tree passed 91 PGlite checks and 5 two-connection checks against a disposable PostgreSQL 18.3 cluster. | Apply the four candidate migrations to staging. Verify real Google, account isolation, offline reconnect, and two-device sync using test accounts. |
| Progress, onboarding, accessibility, and performance | Core screens exist and the build completed. The build audit reports 68 of 70 existing exercise plates have at least one whole-figure frame. | Check real-data analytics, onboarding and recovery, keyboard and screen reader operation, mobile layouts, and load time on the combined candidate. |
| New Gym Bro exercise photos | Instinct’s 9:59 p.m. Telegram update reported zero publishable grids. | Review the bench press and T-bar grids frame by frame for bar continuity, grip, joint position, and a complete rep sequence, then record a decision per image. |

## Release backlog

| Priority | Work | Owner | Exit criteria |
| --- | --- | --- | --- |
| P1 | Verify the combined hosted candidate | Engineering and QA | One preview URL, a matching source SHA, and passed workout, nutrition, identity, timer, and recovery checks. |
| P1 | Verify staging auth and migration behavior | Engineering and QA | Migration version recorded, real Google test and separate-account read/write checks pass, and deployment and rollback steps verified. |
| P1 | Verify nutrition storage upgrade | QA | A profile with existing nutrition data retains its records and can still write after it loads the new production build. The workout upgrade passed locally. |
| P2 | Approve the new exercise plates | Design and QA | Bench and T-bar accepted at mobile size and every additional plate reviewed before it is included. |

## Delivery links

- [Database, sync, and catalog draft PR](https://github.com/Radi454/load-fitness/pull/18)
- [Focus and Tabata preview](https://radi454.github.io/load-fitness-preview/8e332bf/)
- [ONE MORE identity preview](https://radi454.github.io/load-fitness-preview/one-more-780e87f/)

To start the local preview, run `npm ci`, `npm run build:preview`, and `node scripts/serve-preview.mjs` from `source/`, then open `http://127.0.0.1:8080/load-fitness-preview/`. Set `LOAD_DB_SUFFIX=-preview` and `LOAD_BASE_URL` to that URL for the Playwright suite. Keep staging migrations and production publishing pending until the combined build and migration checks are recorded.
