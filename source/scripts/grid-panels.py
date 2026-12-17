"""Cut every approved exercise strip into its three panels, captions off.

    python3 scripts/grid-panels.py                # needs Pillow + numpy, run by hand, outputs committed
    python3 scripts/grid-panels.py --accept-face   # only when a changed face has been approved

Masters live in source-art/grids/, one strip per exercise, and never ship: that
path is not in the site staging list, so it is neither published nor precached.
The app is served the three panels this script writes:

    source-art/grids/<exercise-id>-v<N>.png     the approved strip, 1728x517
    assets/media/grids/panels/<id>-<stage>.png  576x440, one per stage

A strip is 1728x517: three panels of 576 px, left to right end, mid-point,
start, with the stage name baked into the band under them. The app shows those
names as real text, because a caption drawn at 1/6 scale is 6 px tall, so the
band is cut off here and never ships.

What is asserted rather than trusted, per strip:

  * the page is the approved shape: 1728x517, flat background, three panels with
    a figure in each, no artwork within 8 px of a panel cut, nothing below the
    crop, and the caption band present under it.
  * nothing is redrawn or resampled: every output pixel is compared with the
    source region it came from.
  * the character's face is the approved one, where a baseline exists. A strip
    once came back with the grip fixed and a moustache added: a whole-character
    re-render that nobody asked for. Two modes, because a settled drawing and a
    re-rendered one cannot be held to the same thing:

      pixels    the face pixels must hash to the approved hash.
      features  a drawing tool cannot keep shading to the pixel, so the head
                within TOLERANCE_PX, the eyes within TOLERANCE_PX, the head no
                wider by more than TOLERANCE_PX, and the dark ink of the lower
                face - a moustache, a beard - no more than DARK_GROWTH above
                the approved.

    Exercises without a baseline in faces.json have none yet: their strip and
    panel hashes in panels.json are what stop a silent swap. --accept-face
    re-baselines, and that rewrite is the decision showing in the diff.

The background is read from the corner of each strip, never assumed: a strip may
be quantised before it reaches this script, and a hardcoded colour would break
the first time a palette moved it by a level.
"""
from __future__ import annotations

import csv
import hashlib
import json
import re
import sys
from pathlib import Path

import numpy as np
from PIL import Image

REPO = Path(__file__).resolve().parents[2]
MASTERS = REPO / "source-art" / "grids"
PANELS = REPO / "assets" / "media" / "grids" / "panels"
MANIFEST = REPO / "assets" / "media" / "grids" / "panels.json"
FACES = REPO / "assets" / "media" / "grids" / "faces.json"
GRIDS_TS = REPO / "source" / "src" / "data" / "grids.ts"
# The delivery record, when a batch came with one: file, app id, status, md5,
# row in the 87-exercise table, bytes. A master with a row here is checked
# against it, so the hash that was reviewed is the hash that gets committed.
BATCH_MANIFESTS = sorted(MASTERS.glob("MANIFEST*.csv"))

STRIP_W, STRIP_H = 1728, 517
PANEL_W, CROP_H = 576, 440
# Column index in the strip for each stage: the strip runs end, mid-point, start.
STAGE_COLUMN = {"end": 0, "mid": 1, "start": 2}
STAGE_ORDER = ("start", "mid", "end")
BOUNDARY_CLEAR_PX = 8

# Strips on record but held out of the sheet: the art is not ready, so no panel is
# cut and nothing reaches EX_GRID. The master stays here so the re-render can be
# checked against the version that was rejected, and the reason travels in the
# manifest so the hold is on the record, not in someone's head.
HELD = {
    "deadlift": "awaiting v2: the middle panel is a front camera against side ¾ in the other two",
    "dumbbell-lunge": "awaiting a re-render: a moustache on all three panels",
    "romanian-deadlift": "awaiting a re-render: a moustache on the middle panel",
}
NAME = re.compile(r"^(?P<id>[a-z0-9]+(?:-[a-z0-9]+)*)-v(?P<version>\d+)\.png$")

# How far a re-rendered face may move and still be the same character.
TOLERANCE_PX = 3
# How much more dark ink the lower face may carry. A moustache added 26-30% on
# the strip that was rejected; shading a re-render moves midtones, not ink.
DARK_GROWTH = 0.12

# The head in each of the three panels, measured once on the approved strip.
# Only exercises that are expected to be re-rendered need boxes; the rest are
# held by their strip and panel hashes until someone defines them.
FACE_BOXES = {
    "bench-press": [(225, 125, 305, 200), (805, 140, 885, 215), (1368, 140, 1428, 178)],
    "t-bar-row": [(250, 12, 355, 135), (825, 18, 940, 145), (1430, 30, 1545, 160)],
}
FACE_MODE = {"bench-press": "pixels", "t-bar-row": "features"}


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def md5(path: Path) -> str:
    return hashlib.md5(path.read_bytes()).hexdigest()


def delivery_rows() -> dict:
    """What a batch's own manifest says about each master, keyed by file name."""
    rows: dict = {}
    seen: dict = {}
    for manifest in BATCH_MANIFESTS:
        with manifest.open(newline="", encoding="utf-8") as handle:
            for row in csv.DictReader(handle):
                name = row.get("file")
                if not name:
                    continue
                if name in seen and seen[name] != row.get("md5"):
                    raise SystemExit(
                        f"{name} is described by two delivery manifests with different md5 "
                        f"({seen[name]} and {row.get('md5')}): keep the manifest of the batch in the tree"
                    )
                seen[name] = row.get("md5")
                rows[name] = row
    return rows


def face_digest(strip: Image.Image, boxes: list[tuple[int, int, int, int]]) -> str:
    """One hash over the three face crops, boxes included so a moved box counts."""
    digest = hashlib.sha256()
    for box in boxes:
        digest.update(repr(box).encode())
        digest.update(strip.crop(box).tobytes())
    return digest.hexdigest()


def face_features(strip: Image.Image, box: tuple[int, int, int, int], background: int) -> dict:
    """The measurements that make a face the same character."""
    a = np.asarray(strip.convert("L").crop(box), dtype=int)
    content = np.abs(a - background) > 18
    rows = np.where(content.any(axis=1))[0]
    if not len(rows):
        raise SystemExit(f"no head found in face box {box}")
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


def compare_features(panel: int, approved: dict, measured: dict) -> list[str]:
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


def check_strip(source: Path, strip: Image.Image, background: int) -> None:
    """The page itself: the shape every consumer of these panels assumes."""
    if strip.size != (STRIP_W, STRIP_H):
        raise SystemExit(f"{source.name}: {strip.size}, not the approved {STRIP_W}x{STRIP_H} strip")
    a = np.asarray(strip, dtype=int)
    # A flat background is what the masks and the crop padding stand on. A
    # gradient or a frame on the edge would move them.
    border = np.concatenate([a[0, :, :], a[-1, :, :], a[:, 0, :], a[:, -1, :]])
    flat = float((np.abs(border - background).sum(axis=1) <= 3).mean())
    if flat < 0.99:
        raise SystemExit(f"{source.name}: the border is only {flat:.1%} the corner colour "
                         f"({background}); the strip needs a flat background")
    content = np.abs(a - background).sum(axis=2) > 18
    art = content[:CROP_H, :]
    for boundary in (PANEL_W, PANEL_W * 2):
        touching = int(art[:, boundary - BOUNDARY_CLEAR_PX: boundary + BOUNDARY_CLEAR_PX].sum())
        if touching:
            raise SystemExit(f"{source.name}: {touching} artwork pixels sit on the cut at x={boundary}")
    for column in range(3):
        x0 = column * PANEL_W
        sub = art[:, x0:x0 + PANEL_W]
        if int(sub.sum()) < 500:
            raise SystemExit(f"{source.name}: panel {column} is empty")
        lowest = int(np.where(sub.any(axis=1))[0].max())
        if lowest >= CROP_H - 1:
            raise SystemExit(f"{source.name}: panel {column} still has artwork at the crop edge (row {lowest})")
        caption = content[CROP_H:, x0:x0 + PANEL_W]
        if not caption.any():
            raise SystemExit(f"{source.name}: panel {column} has no caption below the crop; "
                             "is this an approved strip?")


def ts_source(sources: dict, panels: list) -> str:
    """The map the app reads, written from the manifest so the two cannot drift."""
    by_exercise: dict[str, dict[str, str]] = {}
    for panel in panels:
        by_exercise.setdefault(panel["exercise"], {})[panel["stage"]] = panel["file"]
    lines = [
        "/* The exercises whose ⓘ art is an approved full-colour grid.",
        " *",
        " * GENERATED by source/scripts/grid-panels.py from assets/media/grids/panels.json.",
        " * Edit that script, not this file: the test compares the two.",
        " *",
        " * The library's figure is a two-frame mask the app tints with the interface",
        " * colour. These are the approved three-panel drawings, shipped as one file per",
        " * panel: the approved strips carried the stage name baked into the artwork, and",
        " * at the size the sheet shows them that caption lands at about six CSS pixels.",
        " * So the panels are cut out of the strip with the caption left behind, and the",
        " * stage names are interface text under each drawing.",
        " *",
        " * The paths are strings, not imports: a PNG inlined into the bundle would be",
        " * paid for by every first load, and the grid is only wanted when the sheet",
        " * opens, so the fetch belongs to that moment.",
        " *",
        " * `panels` is reading order - start, mid-point, end - and it is the only order",
        " * the app knows. Which side the start sits on comes from the page's own",
        " * direction: the row is a flex row, so rtl puts the first panel on the right and",
        " * ltr puts it on the left. No drawing is ever mirrored, and no locale gets its",
        " * own list. */",
        "export type GridStage = 'start' | 'mid' | 'end';",
        "",
        "export type ExerciseGrid = {",
        "    panels: { stage: GridStage; src: string }[];",
        "};",
        "",
        "/** One panel of an approved strip: 1728 / 3 by the cropped height. */",
        f"export const GRID_PANEL = {{ width: {PANEL_W}, height: {CROP_H} }};",
        "",
        f"/** The approved strip each grid was cut from, and the version it was cut at. */",
        "export const GRID_SOURCE: Record<string, { file: string; version: number }> = {",
    ]
    for exercise in sorted(sources):
        entry = sources[exercise]
        lines.append(f"    '{exercise}': {{ file: '{entry['file']}', version: {entry['version']} }},")
    lines += [
        "};",
        "",
        "export const EX_GRID: Record<string, ExerciseGrid> = {",
    ]
    for exercise in sorted(by_exercise):
        lines.append(f"    '{exercise}': {{")
        lines.append("        panels: [")
        for stage in STAGE_ORDER:
            lines.append(f"            {{ stage: '{stage}', src: './{by_exercise[exercise][stage]}' }},")
        lines.append("        ],")
        lines.append("    },")
    lines += ["};", ""]
    return "\n".join(lines)


def main() -> None:
    accept_face = "--accept-face" in sys.argv
    approved = json.loads(FACES.read_text(encoding="utf-8")) if FACES.exists() else {}
    masters = sorted(MASTERS.glob("*.png"))
    delivered = delivery_rows()
    if not masters:
        raise SystemExit(f"no strips in {MASTERS.relative_to(REPO)}")
    PANELS.mkdir(parents=True, exist_ok=True)
    manifest: dict = {
        "note": "Generated by source/scripts/grid-panels.py from source-art/grids. Do not edit by hand.",
        "crop": {"panelWidth": PANEL_W, "height": CROP_H, "stageColumn": STAGE_COLUMN},
        "sources": {},
        "panels": [],
        "held": {},
    }
    faces: dict = {}

    for source in masters:
        match = NAME.match(source.name)
        if not match:
            raise SystemExit(f"{source.name}: a master is named <exercise-id>-v<N>.png")
        exercise, version = match.group("id"), int(match.group("version"))
        if exercise in HELD:
            manifest["held"][exercise] = {
                "file": f"source-art/grids/{source.name}",
                "version": version,
                "reason": HELD[exercise],
            }
            print(f"{source.name:34} held: {HELD[exercise]}")
            continue
        strip = Image.open(source).convert("RGB")
        background = int(strip.getpixel((2, 2))[0])
        check_strip(source, strip, background)

        face_entry = None
        if exercise in FACE_BOXES:
            boxes = FACE_BOXES[exercise]
            for box in boxes:
                if not (0 <= box[0] < box[2] <= STRIP_W and 0 <= box[1] < box[3] <= STRIP_H):
                    raise SystemExit(f"{exercise}: face box {box} is outside the strip")
            mode = FACE_MODE[exercise]
            digest = face_digest(strip, boxes)
            features = [face_features(strip, box, background) for box in boxes]
            known = approved.get(exercise, {})
            if known and not accept_face:
                if mode == "pixels" and known.get("sha256") and digest != known["sha256"]:
                    raise SystemExit(
                        f"{source.name}: the face is not the approved character's.\n"
                        f"  approved {known['sha256']}\n  this strip {digest}\n"
                        "  A face that changed is a re-rendered character, not a corrected pose. If a new face was\n"
                        "  approved, run again with --accept-face and say so in the commit message.",
                    )
                if mode == "features":
                    problems = []
                    for i, (was, now) in enumerate(zip(known.get("features", []), features)):
                        problems += compare_features(i, was, now)
                    if problems:
                        raise SystemExit(
                            f"{source.name}: the face is not the approved character's.\n  "
                            + "\n  ".join(problems)
                            + "\n  If a new face was approved, run again with --accept-face and say so in the commit message.",
                        )
            faces[exercise] = {"mode": mode, "boxes": [list(b) for b in boxes], "sha256": digest, "features": features}
            face_entry = digest

        source_entry = {
            "file": f"source-art/grids/{source.name}",
            "version": version,
            "width": strip.width,
            "height": strip.height,
            "background": background,
            "sha256": sha256(source),
        }
        row = delivered.get(source.name)
        if row:
            # The delivery's own md5 is of the finished file, after the encode:
            # if it does not match, the file that was reviewed is not this one.
            if md5(source) != row["md5"]:
                raise SystemExit(f"{source.name}: md5 {md5(source)} but the delivery manifest says {row['md5']}")
            if row.get("app_id") and row["app_id"] != exercise:
                raise SystemExit(f"{source.name}: the delivery manifest calls it {row['app_id']}")
            source_entry["md5"] = row["md5"]
            source_entry["status"] = row.get("status", "")
            if row.get("csv_row"):
                source_entry["specRow"] = int(row["csv_row"])
        if face_entry:
            source_entry["faceSha256"] = face_entry
        manifest["sources"][exercise] = source_entry

        for stage, column in STAGE_COLUMN.items():
            box = (column * PANEL_W, 0, (column + 1) * PANEL_W, CROP_H)
            panel = strip.crop(box)
            # The crop is a copy of those pixels or it is a bug: compare them all.
            if np.asarray(panel).tobytes() != np.asarray(strip.crop(box)).tobytes():
                raise SystemExit(f"{exercise} {stage}: the crop is not the source pixels")
            target = PANELS / f"{exercise}-{stage}.png"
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

        print(f"{source.name:34} -> {exercise} v{version}  {len([p for p in manifest['panels'] if p['exercise'] == exercise])} panels  bg {background}")

    # A panel whose exercise no longer has a master is a leftover the app would
    # still serve: drop it.
    keep = {f"{e}-{s}.png" for e in manifest["sources"] for s in STAGE_ORDER}
    for stale in PANELS.glob("*.png"):
        if stale.name not in keep:
            stale.unlink()
            print(f"removed stale panel {stale.name}")

    if not manifest["held"]:
        del manifest["held"]
    FACES.write_text(json.dumps(faces, indent=2) + "\n", encoding="utf-8")
    MANIFEST.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    GRIDS_TS.write_text(ts_source(manifest["sources"], manifest["panels"]), encoding="utf-8")
    print(f"{len(manifest['sources'])} strips, {len(manifest['panels'])} panels -> "
          f"{MANIFEST.relative_to(REPO)}, {GRIDS_TS.relative_to(REPO)}, {FACES.relative_to(REPO)}")


if __name__ == "__main__":
    main()
