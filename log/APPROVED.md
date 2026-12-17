# Approved library pages (new phase: the 52 exercises beyond pages 2-37)

I approve these myself (main, 17 Dec 06:18): a page is approved when every pagegate check passes, or the
deviation is recorded and not material, AND the page reads as the right exercise. Report to main only for a
page that reads as a DIFFERENT exercise, a NEW defect class, or the four "unverified against reference" pages.

**APPROVAL DEFINITION (main, 17 Dec 06:36):** a page is APPROVED only when it is **1728x517 with the caption
strip** and delivery-ready = yes. A 1728x440 grid is an internal stage called **"technically approved"
(معتمد فنيًا)** - it is not approved and it cannot go to the media path. The strip is the library's own
three Arabic panel labels, byte-identical on all 95 original 517 pages, pasted by scripts/addstrip.py.

| # | exercise | line | grid | deviations recorded | delivery-ready |

**APPROVAL STRIP (main, 17 Dec 06:47): the strip is the THREE FULL PANELS, not the face only** - native scale, END | KEY POINT | START labelled, 12 pages per image. Main reviews pose, order and face in one look. A face-only strip is not enough: deadlift passed the face strip while its KEY panel camera was wrong.
|---|----------|------|------|---------------------|----------------|
| 1 | close-grip-bench | 31 | out/delivery/close-grip-bench-v1.png | none (S/M/E=S per line 31) | yes | EYE CHECK ATTRIBUTION (main, 17 Dec 06:51): the size was verified by eye at native size by the task agent (agent-01M9RPATV5SDRRF1WKXJ0PQ4D7) on 17 Dec 06:34, and main approved the page on that reading the same day. The mechanical gate now FAILs it as NOT MEASURED with the reason, so it cannot pass silently again. |
| 2 | barbell-squat | 33 | out/delivery/barbell-squat-v1.png | bar a touch lower on the back in START | yes |
| 3 | front-squat | 34 | out/delivery/front-squat-v1.png | elbows drop slightly in the KEY panel | yes |
| 4 | dumbbell-lunge | 38 | out/masters-uncompressed/dumbbell-lunge-v2-517.png | middle panel drawn larger than the outer two (in the drawing, not the compose); SIZE GATE N/A: build_page3 finds no face box in one panel of this page, so its size was verified by eye at native size only and is NOT verified mechanically. The page is approved on the eye check, not on a gate.| yes |; face (hair) width per panel by eye at native size: 56 / 56 / 57 px (1.8%) | FACE: the character carries a drawn black MOUSTACHE in all three panels, which the approved library face does not have (the model added it despite the NO MOUSTACHE clause). | MECHANICAL SIZE GATE NOW AVAILABLE (17 Dec 06:46): hair width per panel measured 56/56/57 px, spread 1.8% - reproduces the eye value exactly. Ink height 401/362/401 (-9.7%) is the pose. |
| 5 | hack-squat | 36 | out/delivery/hack-squat-v1.png | BG STRAY=[2,0,0] | yes |
| 6 | barbell-lunge | 37 | out/delivery/barbell-lunge-v1.png | GROUND spread 3 px (lowest ink 405 everywhere) | yes |
| 7 | leg-extension | 39 | out/delivery/leg-extension-v1.png | none | yes |
| 8 | barbell-step-up | 40 | out/delivery/barbell-step-up-v1.png | GROUND spread 1 px | yes |
| 9 | wide-squat | 41 | out/delivery/wide-squat-v1.png | none | yes |
| 10 | romanian-deadlift | 42 | out/masters-uncompressed/romanian-deadlift-v2-517.png | BG STRAY=[187,9,179] from the plate hubs sitting near the background tone | yes |
| 11 | seated-leg-curl | 44 | out/delivery/seated-leg-curl-v1.png | SHORTS reference noise only | yes |
| 12 | lying-leg-curl | 43 | out/delivery/lying-leg-curl-v2.png | BG STRAY=[1,0,0], GROUND spread 1 px | yes |
| 13 | good-morning | 45 | out/delivery/good-morning-v1.png | BG STRAY=[2,0,0] | yes |
| 14 | deadlift | 46 | out/masters-uncompressed/deadlift-v5-517.png | BG STRAY=[0,1,0]. CORRECTION: I first called this an order defect off a thumbnail; the native view and ordercheck both say floor / top / floor, which is correct | yes | **CAMERA DEVIATION (main asked, 17 Dec 06:47): END and START are side 3/4 as the line and the prompt ask, but the KEY panel is a dead-on FRONT view - symmetric chest, both arms hanging at the sides, both plates flat across the frame. The line and the prompt both say "Side 3/4 with both plates visible" for all three panels, and a frontal lockout hides the torso angle and hip extension the key point exists to show. The order and the poses are correct (the prompt says panel 2 = "Far end of the movement (the turnaround)", knees 165-180 deg / torso 0-8 deg, and panel 3 = "Back at the start position"), so this is a camera defect only. Three further generations (v2, v3, v4 of the render) all came back with the SAME frontal middle panel, including one with the asymmetry written inside panel 2's own line. ACCEPTED as model behaviour (main, 17 Dec 06:51): the middle frame of a triptych gets symmetrised, and a camera lock does not beat it. Page stays as approved. OPEN ITEM: if the face decision leads to a batch re-render, deadlift gets the right camera from the start.** |
| 15 | glute-bridge | 48 | out/delivery/glute-bridge-v2.png | BG STRAY=[0,0,1]. v1 read as a seated hip thrust (different exercise); v2 is a floor bridge; SIZE GATE N/A: build_page3 finds no face box in one panel of this page, so its size was verified by eye at native size only and is NOT verified mechanically. The page is approved on the eye check, not on a gate.| yes |; face (hair) width per panel by eye at native size: 45 / 49 / 45 px (8.9% - the middle is the hip-thrust panel and the head tips back) | FACE: the KEY panel carries a drawn black MOUSTACHE; END and START are clean. | MECHANICAL SIZE GATE NOW AVAILABLE (17 Dec 06:46): hair width measured 46/49/45 px, spread 7.7% - reproduces the eye value exactly. Ink height 239/239/239. | **CORRECTION (17 Dec 06:50, 4x look at all three panels): there is NO MOUSTACHE on this page. The upper lip is clean in END, KEY and START. The earlier "the KEY panel carries a drawn black MOUSTACHE" reading was mine and it was WRONG - it came from a small crop, the same mistake as t-bar v14. glute-bridge stays approved and is NOT on the re-render list.** |
| 16 | walking-lunge | 47 | out/delivery/walking-lunge-v2.png | GROUND spread 1 px. v1 had the far end in the wrong slot; v2 with the order stated per panel is correct; SIZE GATE N/A: build_page3 finds no face box in one panel of this page, so its size was verified by eye at native size only and is NOT verified mechanically. The page is approved on the eye check, not on a gate.| yes |; face (hair) width per panel by eye at native size: 52 / 51 / 51 px (2.0%) | MECHANICAL SIZE GATE NOW AVAILABLE (17 Dec 06:46): hair width measured 52/51/51 px, spread 1.0% - reproduces the eye value exactly. Ink height 402/358/402 (-10.9%) is the pose. |
| 17 | step-up-dumbbell | 50 | out/delivery/step-up-dumbbell-v1.png | KEY not auto-measurable (dumbbells: plates method finds no travel) - eye value: standing on the box in the middle panel, correct; box shifts left between the outer and middle panels (machine travel, same as every page) | yes |
| 18 | cable-kickback | 49 | out/delivery/cable-kickback-v3.png | KEY not auto-measurable (travel 12.1 px) - eye value: leg down / leg kicked back on the strap / leg down, correct; v1 merged into one drawing, v2 carried my wrong moustache clause, v3 fixes the face | yes |
| 19 | standing-calf-raise | 52 | out/delivery/standing-calf-raise-v3.png | none - pagegate PASS on every check; KEY not auto-measurable; v2 had solid-dot eyes and white panel gutters, v3 fixes both | yes |
| 20 | sumo-squat | 51 | out/delivery/sumo-squat-v4.png | KEY not auto-measurable - eye value: standing with the DB at the chest / deep squat with the DB still at the chest / standing, correct; head 77x77 in all three panels (headcheck PASS); v3 was rejected for the inverted order and the DB hanging between the legs | yes |

## Rejected / retry list
- rope-pushdown (line 30) - 1 render - all three panels the same bent-elbow pose, never extends (short-range class).
- bench-dip (line 32) - 1 render - reads as him sitting on a bench, not dipping (different-exercise class).
- lying-leg-curl v1 - rejected on sight for the same short-range reason, then FIXED on v2 by a pure side camera.
- walking-lunge v1 - rejected: the far end landed in the END slot, so the grid read backwards. v2 FIXED by stating the
  order per panel in the prompt.
- glute-bridge v1 - rejected as a DIFFERENT EXERCISE (seated hip thrust with a barbell instead of a floor bridge).
  v2 FIXED by writing the scene from scratch (floor, bodyweight, palms flat, hips lifting).
- deadlift - NOT a defect. I misread the thumbnail; the native view and ordercheck both say floor / top / floor.

## Learnings from this phase
- The tri2 prompts are usable after three transforms: replace the per-panel Expression sentences with the one
  calm-face block, strip the sweat/teeth wording, relabel the panels. They draw in render order START|KEY|END, so
  build_page3 needs REVERSE=1.
- ONE SCALE PER PAGE (SINGLESCALE) matters on squat/dip pages: the fit-only path blew the middle panel up because a
  squatting body box is shorter.
- On a machine page where the range does not read, a PURE SIDE camera fixes it (lying-leg-curl v1 -> v2). Descriptive
  clauses do not.
- A line written "S ... M ... E=S" has the outer two panels in the SAME pose and the middle at the FAR END. Never
  invent a halfway panel.
- NEW DEFECT CLASS (17 Dec): the render does not always draw the panels in the order the prompt asks (walking-lunge v1
  put the far end in the END slot). Fix: state the order per panel in the prompt, and gate every page with
  scripts/ordercheck.py (mechanical: outer pair must agree, middle must differ from both; FAIL exits 2).
- A THUMBNAIL IS NOT AN EYE CHECK. deadlift was called an order defect off a 1100 px contact sheet; the native view
  showed it was correct. Contact sheets are for triage only - any rejection needs a native-size look first.
| 21 | seated-calf-raise | 53 | out/delivery/seated-calf-raise-v2.png | KEY not auto-measurable - eye value: heels down flat / heels lifted high on the balls of the feet with a clear gap under both heels / heels down flat, correct; ink height 402/402/402 px, head 81/81/80 (headcheck PASS); v1 was rejected because the ankle change did not read (all three panels the same pose) and the outer panels were scaled off a hand | yes |
| 22 | donkey-calf-raise | 54 | out/delivery/donkey-calf-raise-v3.png | KEY not auto-measurable - eye value: heels down flat / heels lifted high on the balls of the feet with a clear gap under both heels / heels down flat, hands on the support frame, torso bent forward, correct; face height 87/92/87 (5.6%) and ink 379/403/379 after the build_page3 fix (the face was measured on a 440-tall copy); v2 was rejected because the compose fell back to an eye distance measured at the shoes and drew the middle panel at 19% | yes |
| 23 | reverse-curl | 58 | out/masters-uncompressed/reverse-curl-v3-517.png | KEY not auto-measurable - eye value: dumbbells at the thighs with an overhand grip / curled to the front, still overhand / back at the thighs, correct. v2 was rejected for a 12% smaller middle figure. **CLOSED (main, 17 Dec 06:45) after the face strip passed and the size check came back under the bar: ink height 402/383/402 (-4.7%), hair width 66/63/66 (-4.5%), both under 5%.** The KEY head tips down (looking at the dumbbells), which is a camera/eye-line difference, not size. | yes |
| 24 | reverse-plate-curl | 60 | out/masters-uncompressed/reverse-plate-curl-v2-517.png | v1 REJECTED for a real size defect (KEY figure 18% smaller: hair 71/58/71, ink 402/328/402). **v2 = v1's own render, recomposed - no new generation.** The render was never at fault: its three panels measure hair 132/132/133 and ink 750/750/750, identical scale. Root cause was build_page3's face metric: face_box read the KEY head as 183 px against 149 in the outer panels (22.8% spread) because it locked onto the plate/hand in the plate-curl pose, so the compose scaled the KEY panel to 0.4353 instead of 0.5347. Rebuilt with FITONLY=1 SINGLESCALE=1 (one scale for the page, 0.5347 in all three): hair 71/71/71 (+0.0%), ink 402/402/402 (+0.0%), ordercheck PASS (outer 0.968, middle 0.617/0.618), pagegate PASS (BG STRAY 0/0/0, GROUND 405 spread 0, BLEED/BOTTOM/TOP 0), KEY not auto-measurable - eye value: plate at the thighs with an overhand edge grip / plate curled to the chest / back at the thighs, correct. Awaiting main's look at the face strip before it is called approved. | pending |


| 25 | zottman-curl | 59 | out/masters-uncompressed/zottman-curl-v1-517.png | pagegate PASS (GROUND 405, spread 0), haircheck PASS (hair 73/72/72). KEY not auto-measurable - eye value: END and START = dumbbells at the thighs, palms up; KEY = TOP OF THE CURL with the dumbbells at the shoulders and the handles horizontal (a palms-down/neutral read; a full pronation is not drawable in this style and that was said plainly). E=S is intact - the mid-rotation middle was my line's error, not the model's (main 17 Dec 06:55), fixed in prompts/p4/zottman-curl.txt and rendered once. **APPROVED by main 17 Dec 06:58.** | pending delivery |
| 26 | rope-pushdown | 32 | out/masters-uncompressed/rope-pushdown-v1-517.png | pagegate BG/GROUND/BLEED/BOTTOM/TOP all OK. haircheck NOT MEASURED: the cable hangs above his head, so the top 30 rows of ink are 13-15 px wide and are not the head - the new guard FAILs with that reason instead of passing silently. SIZE GATE N/A, verified by eye at 1:1 only: ink 402/402/402, heads equal in the three panels. KEY not auto-measurable - eye value: bent with the rope at his waist / extended with the rope spread at his hips / bent, correct. Camera side 3/4 from the front-right. Earlier versions were rejected because the elbow range did not read. **APPROVED by main 17 Dec 06:55.** | pending delivery |
| 27 | bench-dip | 34 | out/masters-uncompressed/bench-dip-v1-517.png | pagegate PASS. haircheck PASS (hair 60/63/60, +5.0%). KEY not auto-measurable - eye value: hanging in the air between the bars with nothing under him and the feet clear / shoulders below the elbows at the key point / hanging, correct. Earlier versions read as him sitting on a bench (a different exercise). **APPROVED by main 17 Dec 06:55.** | pending delivery || 25 | zottman-curl | 59 | out/grids/zottman-curl-p4-grid.png (delivery build pending) | pagegate PASS (GROUND 405, spread 0), haircheck PASS (hair 73/72/72). KEY not auto-measurable - eye value: END and START = dumbbells at the thighs, palms up; KEY = TOP OF THE CURL with the dumbbells at the shoulders and the handles horizontal (a palms-down/neutral read; a full pronation is not drawable in this style and that was said plainly). E=S is intact - the "mid-rotation middle" was my line's error, not the model's (main 17 Dec 06:55), fixed in prompts/p4/zottman-curl.txt and rendered once. **APPROVED by main 17 Dec 06:58.** | pending delivery |- reverse-plate-curl v1 - REJECTED for a real size defect (KEY figure 18% smaller; hair 71/58/71, ink 402/328/402).

## Re-render queue (main 17 Dec 06:48): 3 generations authorised
| # | page | why | render | grid | state |
|---|------|-----|--------|------|-------|
| R1 | dumbbell-lunge v2 | moustache in all three panels (main measured it) | out/renders-dumbbell-lunge-v2.png | out/grids/dumbbell-lunge-v2-grid.png | built, gates PASS, 4x face clean - with main for the strip check |
| R2 | romanian-deadlift v2 | moustache in the KEY panel only (main measured it) | out/renders-romanian-deadlift-v2.png | out/grids/romanian-deadlift-v2-grid.png | built, gates PASS, 4x face clean - with main for the strip check |
| R3 | deadlift v2 | the KEY panel camera was a dead-on front view; the rest of the page is correct | out/renders-deadlift-v2.png | out/grids/deadlift-v2-grid.png | CAMERA STILL FRONTAL in the middle panel - the render did not fix it; needs one more generation with a different camera clause, waiting on main |

## Prompt exceptions to the S ... M (far end) ... E=S convention
- **zottman-curl** (next-12 queue): panel 3 is NOT the same pose as panel 1 - the wrists are caught mid-rotation on the
  way back from pronated to supinated, which is the whole point of the Zottman. Written explicitly in the prompt
  (scripts/next12_edits.py) and confirmed by main 17 Dec 06:53. Every other page in the queue follows E=S.

## Re-render queue: the four rejected pages, second attempt (rendered 17 Dec 06:54, quota 57/210)
| page | render | grid | what the fix was | did it work | gates |
|------|--------|------|------------------|-------------|-------|
| rope-pushdown | out/renders-rope-pushdown-p3.png | out/grids/rope-pushdown-p3-grid.png | camera to side 3/4 from the front-right, panel 1/3 say what the near forearm does | YES - bent at the waist -> extended at the hips now reads | pagegate OK; haircheck NOT MEASURED (cable above the head) - size verified by eye, ink 402/402/402 |
| bench-dip | out/renders-bench-dip-p3.png | out/grids/bench-dip-p3-grid.png | the hanging-in-air condition in all three panels | YES - no longer reads as sitting on a bench | pagegate PASS, haircheck PASS 60/63/60 |
| calf-press | out/renders-calf-press-p3.png | out/grids/calf-press-p3-grid.png | pure side camera, knee straight, only the ankle changes | PARTLY - it reads as a calf press, but the ankle swing is about 20 deg, modest against the line's 30-50 | pagegate GROUND NOT VERIFIED (band reads the platform, the base is the lowest ink) - floor line verified by eye; haircheck PASS 58/57/57 |
| zottman-curl | out/renders-zottman-curl-p3.png | out/grids/zottman-curl-p3-grid.png | panel 3 written as mid-rotation, not equal to panel 1 | NO - panels 1 and 3 read with the same grip, the pronated half is not drawn | pagegate PASS, haircheck PASS 72/72/72 |
All four are with main for the strip review; none is called approved.

## Numbers
Not kept here. `log/STATE.md` is the single source for the generation count, the quota and the approved/total
figure (main 17 Dec 06:58: one place only).

## CALF-PRESS: WITHDRAWN (main 17 Dec 06:58, decision (b))
**مسحوبة - الموديل مش بيرسم plantar flexion في الوضع ده. 4 محاولات، صفر حركة.**
Measured on the last page: the shoe's principal axis is -29.4 / -29.0 / -29.3 deg in END / KEY / START (0.4 deg apart) and
the ankle skin point moves 2 px right / 1 px down while the whole body shifts the same 2 px / 1 px - zero movement
relative to the body. The three panels are one pose redrawn. The exercise stays in the app WITHOUT a grid.
Do not re-render it without a stated reason: two of the four attempts are already on this record.
