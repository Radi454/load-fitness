"""Cut the two approved exercise grids into their three panels, captions off,
and refuse a strip whose face is not the approved character's.

    python3 scripts/grid-panels.py                # needs Pillow, run by hand, outputs committed
    python3 scripts/grid-panels.py --accept-face   # only when a changed face has been approved

The approved files (assets/media/grids/bench-press-v15.png and
t-bar-row-v14.png) are 1728x517 strips of three panels with the stage name
baked into the artwork under each one. The app shows those stage names as real
text, because a caption drawn at 1/6 scale is 6 px tall and a caption in the
interface is not. So the strip is cut here, never re-rendered:

    panels/<exercise>-<stage>.png     576x440, the panel's own pixels, no caption

Three things are asserted rather than trusted:

  * nothing is cut. Each panel's artwork ends above CROP_H and no figure comes
    within 8 px of a panel boundary, so a third of the strip is a clean cut.
  * nothing is redrawn or resampled. Every output pixel is compared with the
    source region it came from; a mismatch fails the run.
  * the character's face is the approved one. A strip once came back with the
    grip fixed and a moustache added: a whole-character re-render that nobody
    asked for, caught by eye and only by eye. The face boxes below are measured
    once on the approved strips and recorded in faces.json, and a strip whose
    face fails its check aborts the run.

Two acceptance modes, and the reason there are two:

  pixels    the strict one, for a grid whose art is settled: the face pixels
            must hash to the approved hash. Nothing about the character may
            move, at all.
  features  for a strip that a drawing tool re-renders, where shading cannot be
            held to the pixel: the head must sit within TOLERANCE_PX of where
            it sat, the eyes within TOLERANCE_PX, the head must not change
            width, and the dark mass in the lower face - a moustache, a beard, a
            new feature - must not grow by more than DARK_GROWTH. That is what
            the reviewer accepts: the same character's features, not the same
            bytes.

Either way `--accept-face` re-baselines faces.json for an approved change, and
that rewrite is the decision showing in the diff. It is a decision, not a
convenience.

The stage order in the file is left to right: end, mid-point, start. That is
artwork, not reading order: which end comes first is the document's business
(rtl puts the start on the right, ltr on the left), so the files are named by
stage and the app lays them out.
"""
from __future__ import annotations

import hashlib
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image

REPO = Path(__file__).resolve().parents[2]
GRIDS = REPO / "assets" / "media" / "grids"
OUT = GRIDS / "panels"
MANIFEST = GRIDS / "panels.json"
FACES = GRIDS / "faces.json"

# One panel of the strip, and the row below which only the baked-in caption lives.
PANEL_W = 576
CROP_H = 440
# Column index in the file for each stage: the strip runs end, mid-point, start.
STAGE_COLUMN = {"end": 0, "mid": 1, "start": 2}
SOURCES = {
    "bench-press": "bench-press-v15.png",
    "t-bar-row": "t-bar-row-v14.png",
}
BOUNDARY_CLEAR_PX = 8

# The head in each of the three panels, measured once on the approved strips.
# Boxes stop above the hands and the bar so a legitimate grip change is not
# mistaken for a changed character, and are wide enough to hold the whole face:
# the eyes, the nose and the mouth are what makes a face the approved face.
# How far a re-rendered face may move and still be the same character.
TOLERANCE_PX = 3
# How much more dark ink the lower face may carry. A moustache added 26-30% on
# the strip that was rejected; shading a re-render moves midtones, not ink.
DARK_GROWTH = 0.12

# The mode each exercise's face is held to: strict pixels where the art is
# settled, features where a drawing tool re-renders the pose.
FACE_MODE = {
    "bench-press": "pixels",
    "t-bar-row": "features",
}

FACE_BOXES = {
    "bench-press": [(225, 125, 305, 200), (805, 140, 885, 215), (1368, 140, 1428, 178)],
    "t-bar-row": [(250, 12, 355, 135), (825, 18, 940, 145), (1430, 30, 1545, 160)],
}


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def face_digest(strip: Image.Image, boxes: list[tuple[int, int, int, int]]) -> str:
    """One hash over the three face crops, boxes included so a moved box counts."""
    digest = hashlib.sha256()
    for box in boxes:
        digest.update(repr(box).encode())
        digest.update(strip.crop(box).tobytes())
    return digest.hexdigest()


def face_features(strip: Image.Image, box: tuple[int, int, int, int]) -> dict:
    """The measurements that make a face the same character.

    Inside the box: where the head starts, where the eyes are, how wide the head
    is, and how much dark ink the lower face carries. Dark ink is the thing a
    moustache adds and shading does not.
    """
    x0, y0, x1, y1 = box
    grey = strip.convert("L").crop(box)
    a = np.asarray(grey, dtype=int)
    content = np.abs(a - 236) > 18
    rows = np.where(content.any(axis=1))[0]
    head_top = int(rows.min())
    dark = a < 100
    upper = dark[: max(6, int(head_top + 0.40 * (a.shape[0] - head_top))), :]
    ys, xs = np.where(upper)
    if not len(xs):
        raise SystemExit(f"no eyes found in face box {box}")
    eye = (round(float(xs.mean()), 1), round(float(ys.mean()), 1))
    band = content[max(0, int(eye[1]) - 8): int(eye[1]) + 8, :]
    cols = np.where(band.any(axis=0))[0]
    head_width = int(cols.max() - cols.min() + 1) if len(cols) else 0
    lower = dark[int(eye[1]) + 6:, :]
    return {
        "headTop": head_top,
        "eyeX": eye[0],
        "eyeY": eye[1],
        "headWidth": head_width,
        "lowerDark": int(lower.sum()),
    }


def compare_features(exercise: str, panel: int, approved: dict, measured: dict) -> list[str]:
    """Every way this face is not the approved one, named."""
    problems = []
    if abs(measured["headTop"] - approved["headTop"]) > TOLERANCE_PX:
        problems.append(f"panel {panel}: the head sits {measured['headTop'] - approved['headTop']:+}px "
                        f"(allowed {TOLERANCE_PX})")
    if abs(measured["eyeX"] - approved["eyeX"]) > TOLERANCE_PX:
        problems.append(f"panel {panel}: the eyes moved {measured['eyeX'] - approved['eyeX']:+.1f}px across "
                        f"(allowed {TOLERANCE_PX})")
    if abs(measured["eyeY"] - approved["eyeY"]) > TOLERANCE_PX:
        problems.append(f"panel {panel}: the eyes moved {measured['eyeY'] - approved['eyeY']:+.1f}px down "
                        f"(allowed {TOLERANCE_PX})")
    if abs(measured["headWidth"] - approved["headWidth"]) > TOLERANCE_PX:
        problems.append(f"panel {panel}: the head is {measured['headWidth'] - approved['headWidth']:+}px wide "
                        f"(allowed {TOLERANCE_PX})")
    grew = measured["lowerDark"] / max(1, approved["lowerDark"])
    if grew > 1 + DARK_GROWTH:
        problems.append(f"panel {panel}: the lower face carries {measured['lowerDark']} dark pixels against "
                        f"{approved['lowerDark']} approved ({grew - 1:+.0%}); a moustache or a beard is a new feature")
    return problems


def main() -> None:
    accept_face = "--accept-face" in sys.argv
    approved = json.loads(FACES.read_text(encoding="utf-8")) if FACES.exists() else {}
    OUT.mkdir(parents=True, exist_ok=True)
    manifest: dict = {
        "note": "Generated by source/scripts/grid-panels.py from the approved strips. Do not edit by hand.",
        "crop": {"panelWidth": PANEL_W, "height": CROP_H, "stageColumn": STAGE_COLUMN},
        "sources": {},
        "panels": [],
    }
    faces: dict = {}

    for exercise, filename in SOURCES.items():
        source = GRIDS / filename
        strip = Image.open(source).convert("RGB")
        if strip.size != (PANEL_W * 3, 517):
            raise SystemExit(f"{source} is {strip.size}, not the approved 1728x517 strip")
        px = strip.load()

        def content(x: int, y: int) -> bool:
            r, g, b = px[x, y]
            return abs(r - 236) + abs(g - 236) + abs(b - 236) > 18

        # Nothing may cross a panel boundary, or the third-of-the-strip cut would
        # slice a figure in half.
        for boundary in (PANEL_W, PANEL_W * 2):
            touching = sum(
                1 for y in range(CROP_H) for x in range(boundary - BOUNDARY_CLEAR_PX, boundary + BOUNDARY_CLEAR_PX) if content(x, y)
            )
            if touching:
                raise SystemExit(f"{source}: {touching} artwork pixels sit on the cut at x={boundary}")

        # Nothing may be lost at the bottom of the crop, and the caption must be
        # entirely below it.
        for column in range(3):
            x0 = column * PANEL_W
            lowest_art = max(y for y in range(CROP_H) for x in range(x0, x0 + PANEL_W) if content(x, y))
            if lowest_art >= CROP_H - 1:
                raise SystemExit(f"{source}: panel {column} still has artwork at the crop edge (row {lowest_art})")
            caption_top = next(
                (y for y in range(CROP_H, strip.height) if any(content(x, y) for x in range(x0, x0 + PANEL_W))),
                None,
            )
            if caption_top is None:
                raise SystemExit(f"{source}: panel {column} has no caption below the crop; is this the approved strip?")

        # The face is the character. A strip whose face pixels moved is a
        # different character, whatever the commit message says.
        boxes = FACE_BOXES[exercise]
        for box in boxes:
            if not (0 <= box[0] < box[2] <= strip.width and 0 <= box[1] < box[3] <= strip.height):
                raise SystemExit(f"{exercise}: face box {box} is outside the strip")
        mode = FACE_MODE[exercise]
        digest = face_digest(strip, boxes)
        features = [face_features(strip, box) for box in boxes]
        known = approved.get(exercise, {})
        if known and not accept_face:
            if mode == "pixels":
                if known.get("sha256") and digest != known["sha256"]:
                    raise SystemExit(
                        f"{source}: the face is not the approved character's.\n"
                        f"  approved {known['sha256']}\n  this strip {digest}\n"
                        "  A face that changed is a re-rendered character, not a corrected pose. If a new face was\n"
                        "  approved, run again with --accept-face and say so in the commit message.",
                    )
            else:
                problems = []
                for i, (was, now) in enumerate(zip(known.get("features", []), features)):
                    problems += compare_features(exercise, i, was, now)
                if problems:
                    raise SystemExit(
                        f"{source}: the face is not the approved character's.\n  "
                        + "\n  ".join(problems)
                        + "\n  If a new face was approved, run again with --accept-face and say so in the commit message.",
                    )
        faces[exercise] = {"mode": mode, "boxes": [list(b) for b in boxes], "sha256": digest, "features": features}

        manifest["sources"][exercise] = {
            "file": f"assets/media/grids/{filename}",
            "width": strip.width,
            "height": strip.height,
            "sha256": sha256(source),
            "faceSha256": digest,
        }

        for stage, column in STAGE_COLUMN.items():
            box = (column * PANEL_W, 0, (column + 1) * PANEL_W, CROP_H)
            panel = strip.crop(box)
            if panel.size != (PANEL_W, CROP_H):
                raise SystemExit(f"{exercise} {stage}: cropped to {panel.size}")
            # The crop is a copy of those pixels or it is a bug: compare them all.
            for y in range(CROP_H):
                for x in range(PANEL_W):
                    if panel.getpixel((x, y)) != strip.getpixel((box[0] + x, y)):
                        raise SystemExit(f"{exercise} {stage}: pixel {x},{y} changed in the crop")
            target = OUT / f"{Path(filename).stem.replace('-v15', '').replace('-v14', '')}-{stage}.png"
            panel.save(target, format="PNG", optimize=True)
            manifest["panels"].append({
                "exercise": exercise,
                "stage": stage,
                "file": f"assets/media/grids/panels/{target.name}",
                "width": PANEL_W,
                "height": CROP_H,
                "sourceBox": list(box),
                "sha256": sha256(target),
            })
            print(f"{target.name}  {PANEL_W}x{CROP_H}  from {filename} column {column}  {sha256(target)[:16]}")

    FACES.write_text(json.dumps(faces, indent=2) + "\n", encoding="utf-8")
    MANIFEST.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(f"wrote {FACES.relative_to(REPO)} and {MANIFEST.relative_to(REPO)}")


if __name__ == "__main__":
    main()
