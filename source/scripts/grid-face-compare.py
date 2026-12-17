"""Put two strips' faces side by side at the size the sheet shows them.

    python3 scripts/grid-face-compare.py APPROVED.png CANDIDATE.png EXERCISE [--out DIR]

The reviewer judges a grid in the ⓘ sheet, where one panel is about 96 CSS px
wide on a 320 phone and 119 on a 390. A face can look identical at 576 px and
different at 96, and the other way round. So each panel is scaled to the width
it is actually displayed at - the same downscale the browser does - and the
head is cropped out of that, approved above, candidate below.

Writes one file per display width. Needs Pillow, run by hand, nothing committed.
"""
from __future__ import annotations

import sys
from pathlib import Path

from PIL import Image, ImageDraw

PANEL_W = 576
# The widths a panel is actually displayed at, plus the reviewer's 190.
DISPLAY_WIDTHS = (96, 119, 190)
MARGIN = 0.45  # how much room around the head box, as a fraction of its size

# The same boxes grid-panels.py holds the face to.
FACE_BOXES = {
    "bench-press": [(225, 125, 305, 200), (805, 140, 885, 215), (1368, 140, 1428, 178)],
    "t-bar-row": [(250, 12, 355, 135), (825, 18, 940, 145), (1430, 30, 1545, 160)],
}


def face_tile(strip: Image.Image, box: tuple[int, int, int, int], display_width: int) -> Image.Image:
    """The head as it appears in the sheet at this panel width."""
    scale = display_width / PANEL_W
    # Each box belongs to one panel: scale that panel, then crop the head from it.
    column = box[0] // PANEL_W
    panel = strip.crop((column * PANEL_W, 0, (column + 1) * PANEL_W, strip.height)).resize(
        (display_width, round(strip.height * scale)), Image.LANCZOS
    )
    w = box[2] - box[0]
    h = box[3] - box[1]
    pad_x = int(w * MARGIN * scale)
    pad_y = int(h * MARGIN * scale)
    left = int((box[0] - column * PANEL_W) * scale) - pad_x
    top = int(box[1] * scale) - pad_y
    right = int((box[2] - column * PANEL_W) * scale) + pad_x
    bottom = int(box[3] * scale) + pad_y
    return panel.crop((max(0, left), max(0, top), min(panel.width, right), min(panel.height, bottom)))


def main() -> None:
    if len(sys.argv) < 4:
        raise SystemExit(__doc__)
    approved = Image.open(sys.argv[1]).convert("RGB")
    candidate = Image.open(sys.argv[2]).convert("RGB")
    exercise = sys.argv[3]
    out = Path(sys.argv[sys.argv.index("--out") + 1]) if "--out" in sys.argv else Path("/downloads/grid-face")
    out.mkdir(parents=True, exist_ok=True)
    boxes = FACE_BOXES[exercise]

    for width in DISPLAY_WIDTHS:
        rows = [[face_tile(approved, b, width) for b in boxes],
                [face_tile(candidate, b, width) for b in boxes]]
        col_w = max(t.width for row in rows for t in row)
        row_h = max(t.height for row in rows for t in row)
        canvas = Image.new("RGB", (3 * (col_w + 8) + 8, 2 * (row_h + 8) + 8), (255, 255, 255))
        draw = ImageDraw.Draw(canvas)
        for r, row in enumerate(rows):
            for c, tile in enumerate(row):
                x = 8 + c * (col_w + 8)
                y = 8 + r * (row_h + 8)
                canvas.paste(tile, (x, y))
                draw.rectangle([x, y, x + tile.width - 1, y + tile.height - 1], outline=(210, 220, 235))
        path = out / f"{exercise}-{width}px-approved-vs-candidate.png"
        canvas.save(path)
        print(f"{path}  ({col_w}x{row_h} per tile, approved above, candidate below)")


if __name__ == "__main__":
    main()
