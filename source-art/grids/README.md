# Grid art rules

The masters in this directory are the source of truth for the ⓘ sheet art. The app
ships only the three panels cut out of each strip, in `assets/media/grids/panels/`,
and `src/data/grids.ts` is generated from `assets/media/grids/panels.json`. Never
edit a shipped panel by hand.

## Delivery spec

- `<app-exercise-id>-v<N>.png`, 1728x517, 8-bit, colour type 2.
- Three 576 px columns, captioned. Column 0 = end, column 1 = mid, column 2 = start.
  The strip is read right to left, so the start sits in the rightmost column.
- Stage captions are baked into the strip (band below y=440, sha256 a57c2eb13407).
  The pipeline crops them off and the app draws the stage names as interface text,
  because the baked caption lands at about 6 CSS px at the size the sheet shows it.
- Keep 8 px clear of both cuts, nothing below y=439, flat corner background, and the
  outer border row and column the corner colour.
- Every delivered file is checked against its manifest md5. A file whose bytes do not
  match the row is refused, so a swapped master cannot slip through.

## Pose convention: per exercise, not one rule

Two storyboards are in use, and both are correct. The rule follows the movement.

**Cycle.** Start and end are the same position; the middle panel is the movement's
key point. This is the default for a rep that returns to where it began:
barbell-lunge, barbell-squat, barbell-step-up, cable-kickback, close-grip-bench,
deadlift, donkey-calf-raise, dumbbell-lunge, front-squat, glute-bridge, good-morning,
hack-squat, leg-extension, lying-leg-curl, romanian-deadlift, seated-calf-raise,
seated-leg-curl, standing-calf-raise, step-up-dumbbell, sumo-squat, walking-lunge,
wide-squat.

Deadlift is a cycle: bar on the floor (start) → lockout (mid) → bar back on the floor
(end). Its end panel is bent, and that is correct. Do not redraw it standing.

**Linear.** The end is not the start; the end is the lockout. Two approved strips
follow this:

- bench-press v15: first panel is the bar at the chest, last panel is the arms
  extended.
- t-bar-row v14: first panel is the arms extended, last panel is the finished pull.

Do not "fix" either of them into a cycle.

Check it by measuring before you judge: compare ink height and silhouette of column 2
(start) against column 0 (end). Equal height means a cycle. A machine that stands
still across all three panels inflates silhouette overlap, so an automated overlap
check alone throws false alarms on machine exercises — look at the three panels.

Open inconsistency, left as delivered: close-grip-bench is a cycle while bench-press
v15 is linear. If the set is ever redrawn as one style, decide which wins and change
both in the same batch.

## The face

The approved character is t-bar-row v14's face: big round eye with white and outline,
thick angled brows, a smiling mouth, a chin dimple. A redraw keeps that face. The
pipeline compares every delivered strip against the baseline in
`assets/media/grids/faces.json`; a strip whose head moved, whose eye moved, or whose
lower face gained dark ink is refused. Settled art is compared on pixels, re-rendered
art on features, and the baseline is recorded on the final encoded file.

A moustache on a redrawn page has been rejected before. Check the face against the
approved page before anything ships.
