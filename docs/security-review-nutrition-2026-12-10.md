# LOAD nutrition release: security and data-handling review

**Date:** 10 December 2026
**Reviewed artifact:** preview commit `d0bc6a22d0d0ae5ed4e0a2acdac24a236b5eb44f`, bundle `app.0cd366893bd7.js` (SHA-256 `0cd366893bd703522658ea89866d51241230615baf3c263652e55165197764f4`), served at https://radi454.github.io/load-fitness-preview/
**Reviewed by:** an independent reviewer outside the build team. The frozen release checks used synthetic data in throwaway Chrome profiles. Earlier findings are identified as such.
**What this is not:** not a penetration test, not an audit, not a certification, and not a review of any commit other than the one above. Section 5 lists what was not covered. Nothing here should be read as a guarantee.
**Revision:** v4, 10 December 2026. The frozen candidate passed both restore interruption cases and the nutrition-only restore on a profile with existing workout data. This revision replaces the earlier, less precise recovery and storage claims.

---

## 1. What the app holds, and what leaves the device

The app stores everything in the browser's IndexedDB, which is storage the browser gives a website on the device, tied to the site's address. There are two databases on the site's origin:

**`load-db`** (object store `state`, single record `snapshot`) holds the training side: language, theme, units, equipment, training place, rest and level settings, the setup flag, the plan position, finished sessions, templates, body and check-in records, cardio entries, and the open session if there is one.

**`load-nutrition`** (version 2) holds the food side in four stores:
- `entries`: one record per logged food, with the food's frozen snapshot, the quantity as entered, and the resolved quantity, indexed by date.
- `savedMeals`: meals the person saved, each item keeping its frozen snapshot.
- `foods`: foods the person typed in themselves, with their snapshot.
- `meta`, key `nutrition.settings`: the daily calorie target and whether the nutrition card shows on Today.

**Personal records stay in the browser in the flows examined.** An earlier preview request capture covered opening the app, searching the catalog, logging food, opening Settings and exporting a backup. It observed only the GitHub Pages origin and static resources, including catalog data. The host still receives normal requests for those assets. The capture did not show a log or settings upload; it is not a promise about future versions, browser extensions or files shared by the person.

**Backup files.** The unified export is plain JSON containing settings (including the calorie target), sessions, templates, body records, check-ins, cardio, the open session, food entries, saved meals and typed foods. The nutrition Export button produces a smaller plain JSON file containing nutrition settings, food entries, saved meals and typed foods, with no workout records. Anyone who receives either file can read what it contains.

**Storage protection.** The app adds none of its own. What protects the data is whatever the browser and operating system give: the storage is per-origin, so another website cannot read it, and it is readable by anyone who can use that browser profile on that device. There is no app password or lock.

**Preview and production use different database names, not different origins.** Both are on `https://radi454.github.io`. Earlier builds shared the workout database. The frozen preview uses suffixed database names. On one synthetic profile, the normal app paths kept the two workout fixtures separate in both directions. This prevents accidental sharing through those app paths. It is not a browser security boundary: other scripts served from the same origin are not isolated by URL path or database name.

---

## 2. The backup file as an input

An imported file is treated as untrusted data and checked before anything is written.

**What is checked.** The text is parsed as JSON. The app field must read `load`. The file version must be an integer and no newer than the build that reads it; the nutrition payload carries its own version with the same rule. The file must carry a log, saved meals or settings. Sizes and counts are capped: 25,000,000 characters, 200,000 log entries, 5,000 saved meals, 20,000 typed foods, 200 items per meal, names 300 characters, ids 100 characters, source fields 200 characters, nutrient values up to 1,000,000,000, quantities up to 1,000,000.

**What is validated.** Every entry, meal item, typed food and setting is checked field by field: types, required fields, date keys, quantity shape, and that the unit matches the record's basis. A refusal names the record and the reason. The tested example: a file claiming grams on a record measured in millilitres is refused with "That file is not a readable LOAD backup. foodEntries[0]: says g on a record measured in ml", and the existing log is left untouched.

**What is enforced about when it may run.** A unified restore is refused over existing history in either part of the log. A nutrition-only restore checks the nutrition destination and does not require erasing unrelated training. Tested here with an empty food log and both a finished and an open workout; neither workout changed. Merge skips records already present and keeps the destination settings.

**Write scope.** The nutrition records and its restore operation marker are written in one IndexedDB transaction within the nutrition database. IndexedDB does not offer a transaction across the two databases. Unified restore uses a journal and recovery on reopen instead of cross-database atomicity.

The frozen build was interrupted at two proven boundaries: the journal had committed but nutrition had not, and nutrition had committed the matching operation ID but the workout half had not. In both cases the app recovered the exact food entry, the non-default 2,137 kcal goal, four finished sessions and the open session at set 2. A repeat merge did not duplicate them. These tests do not establish recovery under device failure, concurrent tabs or every storage error.

**What remains unproven about untrusted files.** The importer parses JSON and validates nutrition records before applying them. The targeted tests are not evidence that every malformed input is harmless. No injection testing or import fuzzing was done.

**What it can still do.**
- A file that is well formed but numerically wrong is accepted as truth. The app has no way to know that a calorie figure is not what the label said.
- A valid file may carry up to 200,000 entries, and the import will attempt all of them. The size caps bound this, but a slow import is possible.
- The file is not signed and carries no checksum. A person cannot tell an edited file from the one they exported, and the app cannot either.

---

## 3. The shipped bundle

**Identity.** The Pages index referenced `app.0cd366893bd7.js`. The SHA-256 of the served bytes matched the bytes committed at `d0bc6a22d0d0ae5ed4e0a2acdac24a236b5eb44f`.

**Development hooks and the dev harness.** I scanned the shipped bundle for these strings: `load-devtools`, `__DEV__`, `dev=1`, `applyDevParams`, `devSkipsOnboarding`, `installDevHooks`, `ports-fixture`, `sample-foods`, `fixtureDayTotals`, `dev/preview`, `shots.mjs`, `check-strings`. Every one returned zero occurrences. The development harness lives in `features/nutrition/ui/dev`, and a search of the source found no file outside that directory importing it, so there is no path from the app to it.

**URL parameters.** In earlier deployed testing, language and theme query parameters did not change the stored settings. The frozen bundle scan above found none of the development hook markers.

**The defect this replaced.** On the previous build, `?dev=1&fresh=1` erased the log and the open session. That is fixed in the reviewed build: the acceptance suite reproduces the old failure on the old build and passes on this one, and it also pins the legitimate two-tap erase in Settings so a fix cannot remove it.

---

## 4. Third-party surface

**Exercise illustrations.** They are bundled into the app at build time (webp files under `source/src/photos/ex`, imported by `source/src/data/media.ts`) and are not fetched at runtime. Credits shown in Settings: Everkinetic, CC BY-SA 4.0, and free-exercise-db, Unlicense.

**Nutrition catalog.** Release `2026.12.3` carries 150 foods, all CC0-1.0. Sources are USDA FoodData Central (Foundation Foods, SR Legacy, FNDDS) and computed Egyptian recipes. The manifest records, for each source, the dataset version, source URL, sha256 and byte size.

**Runtime dependency on a remote service.** None beyond the static files on the same site. The request capture in section 1 found one origin only, with no third-party script, font or analytics.

**Hosting.** GitHub Pages serves static app and catalog files. The request capture described in section 1 was limited to selected flows on an earlier preview.

---

## 5. What this review does not cover

- **No server, no accounts, no authentication, no sync.** There is no sign-in, no identity and no server-side copy. Data lives in one browser profile on one device. Clearing site data, using a private window, or switching browser loses it, and the backup file is the only way to carry it to another device.
- **No encryption at rest beyond the browser's own storage.** Anyone who can use the device or that browser profile can read the whole log. There is no app password, PIN or lock.
- **Backup files are plain text.** Anyone who has a file can read every record it contains.
- **No integrity protection on the backup.** No signature, no checksum, no way to tell a genuine file from an edited one, by the person or by the app.
- **No review of the hosting or transport configuration.** No CSP review, no headers review, no review of the GitHub Pages settings, no review of the build pipeline itself.
- **No dependency audit.** The npm packages used to build and ship the app were not audited.
- **No fuzzing, no formal threat model, no penetration test.** The import validation was exercised by targeted cases, not by a fuzzer.
- **No injection testing.** I did not try to smuggle script or markup in through food names, source fields or ids, on import or through the catalog.
- **One browser, one platform.** Everything ran in Chrome on a single desktop platform. Safari, Firefox and any phone browser were not tested, and storage behaviour on iOS in particular is untested.
- **Not tested:** accessibility, RTL rendering beyond the Arabic strings being present, behaviour under storage pressure or quota exhaustion, and what the browser leaves behind at the storage-file level after "Erase training data" (only that the records are gone from IndexedDB).
- **Scope of the acceptance work was nutrition.** The workout half was covered only by the session regression and the erase path, not by a full review.
- **This covers one commit.** Any later change to storage, import, export or the catalog invalidates the relevant parts.

---

## 6. Findings with a security or data-integrity shape

### Findings carried forward from earlier review

1. **Development URL parameters erased the log.** On the build before this one, `?dev=1&fresh=1` cleared the log and the open session. Fixed. The acceptance suite reproduces the old failure and passes here, and it pins the legitimate two-tap erase.
2. **The exported backup dropped the calorie goal.** `data.settings` carried no nutrition block, so a restore brought back the log without a target. Fixed: the reviewed build writes `{"targetKcal":2100,"showCard":true}`, and a restore on a clean device brings the goal back.
3. **Import silently dropped a record whose unit contradicted its basis.** It reported "added: 0 ..." with no reason. Now refused by name and reason, and the existing log is left untouched.
4. **Typed label nutrients were stored unscaled.** A food typed as "30 g = 120 kcal" was stored as 120 kcal per 100 g. Fixed: the stored value is 400 per 100 g, and the label path and the calories-only path now agree on the same portion.
5. **A failed read blanked the saved-meal section.** One swallowed error made saved meals look absent, with no message. Fixed: the reads are separate, and a failure now says "The log could not be read."
6. **Day summaries showed 0 g for macros nobody recorded.** Fixed: an empty day reads "—" with "No value recorded".

7. **Erase controls are now scoped separately.** Settings describes what the training erase removes. The separate nutrition erase cleared the food entry, typed food and target in the tested profile; the completed workout and the open session stayed unchanged after a reload. This is not a forensic erase check.

### Remaining limitation

8. **The workout store keeps an in-memory fallback that can report a save it did not make.** `source/src/lib/store.tsx` lines 141 and 254 handle a `preview` backend that holds state in memory. It is on the workout path, predates this work, and is not exercised by the nutrition acceptance suite. It is listed here because a store that reports success without persisting is the same class of problem as finding 2.

### Frozen build rechecks

9. **Interrupted unified restore, fixed in the frozen build.** The original build could leave one half missing. A later candidate still failed to resume when interrupted before the nutrition write. Both exact interruption points now pass with a downloaded file, including the real operation marker in the second case. The erase-and-interrupt unified round trip also passes. See section 2.
10. **Preview and production storage collision, fixed for normal workout access.** A synthetic profile kept independent workout records in both directions. The two deployments still share an origin; see section 1 for the security limit.
11. **Saved-meal destination, fixed for the tested path.** A meal saved from Breakfast and opened with Dinner's Add button logged all three items into Dinner without changing the slot by hand.
12. **Separate nutrition export, restore and erase now work in the tested path.** The downloaded nutrition file restored one food and a 1,800 kcal target on a profile with one completed and one open workout. Both workout records were unchanged after restore, after nutrition erase, and after reloading.
13. **Browser test coverage expanded.** The frozen commit includes nutrition, restore-journal and isolation specs alongside the workout checks. Its committed workflow runs Playwright on a locally served nutrition-enabled preview. The results in this review are independent runs against the deployed bundle, not a claim about the status of a specific CI run.

---

## Frozen release checks

Independent Chrome run: five of five restore and isolation checks passed with the original gate spec; three of three additional checks passed. Merge reported four sessions, one food entry and one typed food, matching the stored deltas, then zero in each category when repeated. The destination target stayed unchanged. Ful medames at 250 g showed 354 kcal, whole milk at 250 ml showed 155 kcal, and a label entered as 120 kcal for 30 g showed 120 kcal after saving and after delete/undo. The details view displayed 0.38 mg for thiamin rather than rounding it to zero.

**Release-gate verdict:** ACCEPT for the exact preview artifact named above. This is not a general security guarantee.
