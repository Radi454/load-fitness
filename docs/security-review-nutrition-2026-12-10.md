# LOAD nutrition release: security and data-handling review

**Date:** 10 December 2026
**Reviewed artifact:** integration `5ffb0feee0777797614338fd1da1bc8e9647321b`, preview `395da084d4b5c5eafa38bb32e0756c1f858a2a1d`, bundle `app.555361582c16.js` (sha256 `555361582c16c6f4416c687117d93a6754b858a43359e8bfeb4ffb9b968c6144`), served at https://radi454.github.io/load-fitness-preview/
**Reviewed by:** an independent reviewer who is not on the build team. Every claim below was produced by running the deployed build in a throwaway browser profile, or by reading the named file in the source at the integration commit.
**What this is not:** not a penetration test, not an audit, not a certification, and not a review of any commit other than the one above. Section 5 lists what was not covered. Nothing here should be read as a guarantee.
**Revision:** second version, 10 December 2026. It corrects two claims in the first version: that browser storage isolation protects the preview from the live app, and that an import is atomic. Both were wrong across the two databases this app uses. It also adds findings 9 to 12.

---

## 1. What the app holds, and what leaves the device

The app stores everything in the browser's IndexedDB, which is storage the browser gives a website on the device, tied to the site's address. There are two databases on the site's origin:

**`load-db`** (object store `state`, single record `snapshot`) holds the training side: language, theme, units, equipment, training place, rest and level settings, the setup flag, the plan position, finished sessions, templates, body and check-in records, cardio entries, and the open session if there is one.

**`load-nutrition`** (version 2) holds the food side in four stores:
- `entries`: one record per logged food, with the food's frozen snapshot, the quantity as entered, and the resolved quantity, indexed by date.
- `savedMeals`: meals the person saved, each item keeping its frozen snapshot.
- `foods`: foods the person typed in themselves, with their snapshot.
- `meta`, key `nutrition.settings`: the daily calorie target and whether the nutrition card shows on Today.

**Nothing leaves the device.** I recorded every network request the app made while opening it, searching the catalog, logging an entry, opening Settings and exporting a backup. The only origin contacted was `https://radi454.github.io`, and the only data requests were the static catalog files (`data/nutrition/manifest.json`, `data/nutrition/2026.12.3/index.json`, `data/nutrition/2026.12.3/foods/NN.json`). There were zero requests to any other origin. The catalog is read-only reference data downloaded from the same site; no log, no settings and no identifier is sent with it. There is no server component, no analytics and no third-party script.

**The backup file.** It is plain text the person produces and keeps. Its top level is `app`, `version`, `exportedAt`, `data`, and `data` carries `settings` (including `settings.nutrition`), `sessions`, `templates`, `body`, `checkins`, `cardio`, `active`, `foodEntries`, `savedMeals`, `foods`. A minimal backup with one calorie target set was 795 characters and carried `{"targetKcal":2100,"showCard":true}`. It leaves the device only if the person copies or downloads it.

**Storage protection.** The app adds none of its own. What protects the data is whatever the browser and operating system give: the storage is per-origin, so another website cannot read it, and it is readable by anyone who can use that browser profile on that device. There is no app password or lock.

**The preview build and the live app share the same storage.** This is the one place where per-origin storage works against the user. Both are served from the same origin, `https://radi454.github.io`, and differ only by path (`/load-fitness-preview/` and `/load-fitness/`), and both use the same database name, `load-db`. Browser storage is separated by origin, not by path, so the preview and the live app read and write the same data on the same browser profile. Verified on this build: a training session written in the preview was visible when the live site was opened on the same profile, and a record written in the live app was visible in the preview. Anything a person does while trying the preview, including a restore, can land in their live data. This is being changed; until the preview is on its own origin or its own database name, it should not be used on a profile that holds real history.

---

## 2. The backup file as an input

An imported file is treated as untrusted data and checked before anything is written.

**What is checked.** The text is parsed as JSON. The app field must read `load`. The file version must be an integer and no newer than the build that reads it; the nutrition payload carries its own version with the same rule. The file must carry a log, saved meals or settings. Sizes and counts are capped: 25,000,000 characters, 200,000 log entries, 5,000 saved meals, 20,000 typed foods, 200 items per meal, names 300 characters, ids 100 characters, source fields 200 characters, nutrient values up to 1,000,000,000, quantities up to 1,000,000.

**What is validated.** Every entry, meal item, typed food and setting is checked field by field: types, required fields, date keys, quantity shape, and that the unit matches the record's basis. A refusal names the record and the reason. The tested example: a file claiming grams on a record measured in millilitres is refused with "That file is not a readable LOAD backup. foodEntries[0]: says g on a record measured in ml", and the existing log is left untouched.

**What is enforced about when it may run.** Restore requires an empty device and is refused over existing history ("restore over existing history: use merge, or reset the device first"). Merge never writes settings, so the device keeps its own, and skips ids that already exist.

**What is guaranteed about the write.** Inside one database, an import runs in a single IndexedDB transaction, and a failure part way leaves nothing behind.

That guarantee does not extend across the two databases. A restore spans both: the food log and the calorie target are written to `load-nutrition`, the sessions, open session, templates, body, check-ins, cardio and settings to `load-db`. IndexedDB transactions cannot span two databases, so the restore is two separate writes, and the confirmation can appear before the second one lands. Measured on this build: in five out of five attempts, reloading the page as the restore was confirmed left the device with the food entry and the 2,000 calorie target present and zero sessions with no open session, where the file held four sessions, an open session, one food entry and the target. See finding 9.

**What a hostile or corrupt file cannot do.** It cannot make the app contact anything, because no value in the file is used as a URL. It does not execute code by being parsed: the file is only parsed as JSON, and the values reach the interface as text through the framework's escaping. I did not attempt script injection through a crafted name, source field or id, so that is a property of how the code is written rather than a tested result. It cannot exceed the caps above, and it cannot silently drop a record, because a record that fails validation refuses the file by name.

**What it can still do.**
- A file that is well formed but numerically wrong is accepted as truth. The app has no way to know that a calorie figure is not what the label said.
- A valid file may carry up to 200,000 entries, and the import will attempt all of them. The size caps bound this, but a slow import is possible.
- The file is not signed and carries no checksum. A person cannot tell an edited file from the one they exported, and the app cannot either.

---

## 3. The shipped bundle

**Identity.** I downloaded the exact file the site serves and hashed it: `app.555361582c16.js`, sha256 `555361582c16c6f4416c687117d93a6754b858a43359e8bfeb4ffb9b968c6144`. It is byte-identical to the file committed at the preview commit, and the preview commit differs from the integration commit only by the feature flag in `features.ts`, `index.html` and the asset name.

**Development hooks and the dev harness.** I scanned the shipped bundle for these strings: `load-devtools`, `__DEV__`, `dev=1`, `applyDevParams`, `devSkipsOnboarding`, `installDevHooks`, `ports-fixture`, `sample-foods`, `fixtureDayTotals`, `dev/preview`, `shots.mjs`, `check-strings`. Every one returned zero occurrences. The development harness lives in `features/nutrition/ui/dev`, and a search of the source found no file outside that directory importing it, so there is no path from the app to it.

**URL parameters.** Only `?tab` is read in the shipped bundle. `?lang=ar` and `?theme=dark` were tested against the deployed build: the interface stayed in English and the stored settings stayed `lang: en` and `theme: system`.

**The defect this replaced.** On the previous build, `?dev=1&fresh=1` erased the log and the open session. That is fixed in the reviewed build: the acceptance suite reproduces the old failure on the old build and passes on this one, and it also pins the legitimate two-tap erase in Settings so a fix cannot remove it.

---

## 4. Third-party surface

**Exercise illustrations.** They are bundled into the app at build time (webp files under `source/src/photos/ex`, imported by `source/src/data/media.ts`) and are not fetched at runtime. Credits shown in Settings: Everkinetic, CC BY-SA 4.0, and free-exercise-db, Unlicense.

**Nutrition catalog.** Release `2026.12.3` carries 150 foods, all CC0-1.0. Sources are USDA FoodData Central (Foundation Foods, SR Legacy, FNDDS) and computed Egyptian recipes. The manifest records, for each source, the dataset version, source URL, sha256 and byte size.

**Runtime dependency on a remote service.** None beyond the static files on the same site. The request capture in section 1 found one origin only, with no third-party script, font or analytics.

**Hosting.** GitHub Pages serves the site, so the app files and the catalog are public. That is expected: they contain no user data. The user's own data never leaves the browser.

---

## 5. What this review does not cover

- **No server, no accounts, no authentication, no sync.** There is no sign-in, no identity and no server-side copy. Data lives in one browser profile on one device. Clearing site data, using a private window, or switching browser loses it, and the backup file is the only way to carry it to another device.
- **No encryption at rest beyond the browser's own storage.** Anyone who can use the device or that browser profile can read the whole log. There is no app password, PIN or lock.
- **The backup file is plain text.** Anyone who has the file has the whole log.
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

### Fixed, with evidence on the reviewed build

1. **Development URL parameters erased the log.** On the build before this one, `?dev=1&fresh=1` cleared the log and the open session. Fixed. The acceptance suite reproduces the old failure and passes here, and it pins the legitimate two-tap erase.
2. **The exported backup dropped the calorie goal.** `data.settings` carried no nutrition block, so a restore brought back the log without a target. Fixed: the reviewed build writes `{"targetKcal":2100,"showCard":true}`, and a restore on a clean device brings the goal back.
3. **Import silently dropped a record whose unit contradicted its basis.** It reported "added: 0 ..." with no reason. Now refused by name and reason, and the existing log is left untouched.
4. **Typed label nutrients were stored unscaled.** A food typed as "30 g = 120 kcal" was stored as 120 kcal per 100 g. Fixed: the stored value is 400 per 100 g, and the label path and the calories-only path now agree on the same portion.
5. **A failed read blanked the saved-meal section.** One swallowed error made saved meals look absent, with no message. Fixed: the reads are separate, and a failure now says "The log could not be read."
6. **Day summaries showed 0 g for macros nobody recorded.** Fixed: an empty day reads "—" with "No value recorded".

### Open

7. **"Erase training data" leaves the food log in place.** Verified on the reviewed build: one nutrition entry before the erase, one after. The second-tap confirmation reads "Tap again to erase everything", which overstates what the button does. Either the button should clear both databases, or the wording should say the food log is kept.
8. **The workout store keeps an in-memory fallback that can report a save it did not make.** `source/src/lib/store.tsx` lines 141 and 254 handle a `preview` backend that holds state in memory. It is on the workout path, predates this work, and is not exercised by the nutrition acceptance suite. It is listed here because a store that reports success without persisting is the same class of problem as finding 2.
9. **Restore is not atomic across the two databases.** The restore writes nutrition and then the workout half, in two separate IndexedDB transactions, and the confirmation returns before the second one lands. Reproduced five times out of five: a backup holding four sessions, an open session, one 629 kcal entry and a 2,000 target was restored on an empty device, the page was reloaded as the confirmation appeared, and the device came back with the entry and the target but zero sessions and no open session. The person is left with a log that looks restored and training history that is silently missing. A restore that fails or is interrupted should end in either the old state or the new one, never a mix. Open; an acceptance test that kills the page mid-restore and requires one of the two whole states now exists and fails on this build.
10. **The preview build and the live app share one set of data.** Same origin, same database name, so the same browser profile holds one log for both. Verified in both directions on this build: a session written in the preview is visible in the live app, and a record written in the live app is visible in the preview. A restore or a delete done while trying the preview can hit real history. Open; being changed. The acceptance test that writes in one and reads in the other exists and fails on this build.
11. **A saved meal does not remember which meal it was saved from.** `SavedMeal` in `source/src/features/nutrition/contracts/log.ts` has no meal field, so the review sheet can only default to the nearest meal at the time of re-logging. A person who saves their usual breakfast and re-logs it in the evening gets it logged as dinner unless they change the slot by hand. Not security-shaped, recorded because it changes what the log says about when food was eaten.
12. **There is no separate way to wipe or export the food log.** "Erase training data" clears the workout half and leaves the food log in place (finding 7), and the only export is the whole backup file. A person who wants to clear or hand over just their food history has no way to do either. Both were requested and are not in this build.

---

## Baseline verified on this build, and not to be regressed

These passed on `app.555361582c16.js` and are the floor for any later build: saving a meal; restoring a backup after a delay; deleting an entry and undoing it; merging the same file twice; Ful at 250 g reading 354 kcal; milk at 250 ml reading 155 kcal; a label typed as 30 g = 120 kcal stored as 400 kcal per 100 g.

The two catalog figures behind those numbers check out against the shipped catalog: whole milk is 62 kcal per 100 ml, so 250 ml is 155 kcal, and Ful medames is 141.6 kcal per 100 g, so 250 g is 354 kcal.
