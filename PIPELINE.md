# Exercise-grid pipeline (the record behind media/exercise-grids-batch*)

This is the audit trail for the LOAD exercise-visual grids: how each page was built, which gates it had to
pass, every defect that was found and fixed, and how many generations it cost. It exists so the next 25
exercises start from the working method instead of from the same mistakes.

## Order of work, per page
1. `prompts/tri2/<exercise>.txt` is the source line (one per exercise, 87 of them, from
   `specs/LOAD-exercise-assets-87-5baab008.csv`).
2. `python3 scripts/mkprompt.py <exercise>` (with `OUTDIR=prompts/p4`) transforms it: strips the moustache
   clause, replaces the per-panel expression wording with one FACE block, fixes the stray-camera template bug,
   appends the gutter / no-text / fixed-order / same-size clauses, the camera lock and the inverse middle-frame
   rule. Hand edits belong in a script (`next12_edits.py`, `fix2_edits.py`), never typed into a prompt file.
3. Generate ONE triptych: `tools image edit --model-mode smart --aspect-ratio 21:9 --image-size 2K
   --prompt-file <prompt> --reference-images '[{"file_path":"refs/reference.png"},{"file_path":"refs/head-v14.png"}]'`
   Both references are mandatory: `reference.png` is the character, `head-v14.png` is the library face.
4. Compose: `python3 scripts/build_page3.py out/renders-<id>.png out/grids/<id> [FITONLY=1 SINGLESCALE=1]`
   Visual order is END | KEY POINT | START; one scale for the page; `flatstray.py`, `pagegate.py` and
   `haircheck.py` run inside it.
5. Master: `python3 scripts/addstrip.py out/grids/<id>-v<N>.png` -> `out/masters-uncompressed/<id>-v<N>-517.png`
   (the library caption strip is copied from `refs/strip-labels.png`, never redrawn).
6. Delivery: `python3 scripts/export_delivery.py` rebuilds every approved page and the MANIFEST, and checks the
   media-path contract (1728x517, 8-bit RGB colour type 2, no alpha, 576 px slots, >=8 px clear from the cuts at
   x=576 and x=1152, nothing below y=439, caption strip sha256 prefix a57c2eb13407). It exits 3 on any failure.

## The gates, and the rules they encode
- `haircheck.py` — hair width is the pose-independent SIZE measure (ink height is not: it false-positives at
  -10% to -21% on correct squat/lunge/deadlift pages). If the top of the ink is under 25 px wide in every panel
  it is a cable or a bar, not the head: FAIL with that reason instead of passing.
- `pagegate.py` — background stray/flatness, ground band, bleed/bottom/top. If the central band's ground row is
  more than 2 px above the lowest ink, the band does not contain the shoes: NOT VERIFIED with the reason.
- `flatstray.py` — flattens stray pixels faithfully to the pagegate definition, before the gate reads them.
- A gate never passes a page it could not measure, and a gate that measures its own output is circular: the
  in-compose size gate once reported 79/79/79 on a page whose middle figure was 18% too small.
- A thumbnail is not an eye check. Crop at 3-4x at native size before claiming a face feature or a pose.

## What is NOT solved
- The middle frame of a triptych gets symmetrised by the model. A camera lock, a rewritten camera sentence and
  per-panel asymmetry all failed four times on the deadlift. Pick a camera where the middle pose cannot be
  symmetrised (bent-over or squatting), or accept the deviation and record it.
- The model does not draw plantar flexion in a seated calf-press pose: four attempts, zero measured ankle travel.
  calf-press was withdrawn from the library for that reason and must not be re-rendered without a new reason.
- A plate-ellipse measurement of "is this a 3/4 view" is NOT valid: the navy shorts and the shoes fall inside the
  same column bands. The camera verdict is by eye at 1:1.

## The record
- `log/APPROVED.md` — one row per approved page: line, grid/master, every deviation recorded, delivery state.
- `log/STATE.md` — the working log: every render, every gate number, every rejected attempt and the reason,
  the generation count and the quota.
- `log/facegrids.tsv`, `log/pagemap-extended.json`, `log/line-index.json` — the page maps the sweeps use.

## Intake on the app side (how a delivered page is accepted)
The media lane re-checks every page instead of taking the sender's manifest on trust, and a batch is
accepted only when all of this holds on the delivered files themselves:

- **The contract, measured, not quoted**: 1728x517, bit depth 8, PNG colour type 2 with no alpha, the
  corner pixel's flat colour on the border row and column, deepest ink at y<=439, zero ink within 8 px of
  the cuts at x=576 and x=1152, a figure in each of the three slots, and the caption band hashing
  a57c2eb13407.
- **The masters are the artwork that was approved**: the delivery's `panels/<id>-v<N>.png` (1728x440) must
  be pixel-identical to rows 0-440 of `source-art/grids/<id>-v<N>.png` (1728x517). Compared as arrays, not
  as md5: equal pixels prove the master is the same art, while an md5 can only prove the files match, and a
  re-encode or a re-render would keep a plausible-looking page. This is the check that separates "the same
  artwork" from "something that looks like it".
- **The face, at panel scale**: the head of each page compared against the approved character
  (`refs/head-v14.png` / the t-bar-row v14 page) by eye at the size the sheet shows it, plus the feature
  gate in `faces.json` where a baseline exists. A moustache or a moved eye is a rejection, not a note.
- **The poses, per exercise**: start -> key point -> return for a cycle, start -> key point -> lockout for a
  linear movement. See `source-art/grids/README.md` for which page follows which and why.
- **The md5 in the delivery manifest is of the finished file**, after the encode; the cut script refuses a
  master whose bytes disagree with it, so a swapped file under the same name cannot slip through.
