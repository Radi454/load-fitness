# Gym Bro Assets — Batch 01 / experimental
DO NOT SHIP: no asset is production-approved. This package contains three procedural 2D motion prototypes and 13 draft UI WebP files. The original face is clipped from the supplied reference, with simplified editable body shapes; it is not a finished character rig. The joints are schematic rather than anatomically validated. The two squat timings (6 seconds) were chosen provisionally because the exercise CSV is missing. Bench timing follows the brief. Poster is the opening frame. GIF timing is 6 seconds at approximately 12fps; MP4 24fps. UI reactions use a subtle bob/scale loop of reference pose art, not articulated animation. Hero has no dumbbell, so U10 remains incomplete. UI images derive from earlier mascot explorations, not a newly approved master sheet. No actual mobile integration or human exercise technique review performed. No commercial rights assessment of the supplied reference performed.

## Inputs missing
instinct-exercise-assets-87.csv: 84 exercise IDs and row-level instructions unavailable. UI table was supplied inline. U01–U03 and U14–U16 deliberately not produced here. Do not invent missing IDs.

## Rebuild
Python 3, Pillow, numpy, scipy, ffmpeg and ffprobe. Run `python source/render.py`, `python source/ui_render.py`, `python source/verify.py` from the package. The editable rig is procedural Python, not a native animation project. Change joint positions in frame(), palette at top, facial layer in source/head.png. Source art included. No app code was modified.
