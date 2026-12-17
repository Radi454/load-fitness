#!/usr/bin/env python3
"""headmetric.py <cell.png> [...]  -- UNRELIABLE, DO NOT GATE ON THIS YET.

Measured wrong on 2026-12-14 in four designs (numbers in log/STATE.md, section 00:44-00:47):
  dark-blob hair search locks onto the cable machine weight stack (p09 key 329 vs 163/162);
  skin-width chin search runs down the chest (p10 282-287, p04 key 315);
  first-contiguous-run chin stops immediately (25/17/38, and NONE for p09 key);
  hair width taken from the top 14 rows is the DUMBBELL when the arms are overhead (hw=205),
  which then makes the whole window wrong.
Next idea: flood fill inside the head's black outline from a seed in the face, or a hand-measured
head on p09 plus a validated hair-to-chin ratio.

headmetric.py <cell.png> [...]  -- pose-invariant head height: hair top to chin.

Main's library reference is the HEAD, not the skin mask: skin height changes with the pose (fists
above the head in an overhead key panel, shorter forehead-to-shin when seated), so it cannot compare
pages. The head does not change with the pose, the seat or the equipment in frame.

Definition used here, deliberately geometric so it is the same on every page:
  hair top  = top edge of the character's hair (the topmost large near-black blob in the upper half)
  face width= widest skin run inside the central band of the hair, in the rows just under the hair
  chin      = the last row, going down from the hair, where the skin run is still at least half of
              that face width (the jaw), searched within 2.2 hair widths below the hair top
  head      = chin - hair_top + 1, in pixels
"""
import sys
import numpy as np
from PIL import Image
from scipy import ndimage as ndi

BG = 236


def head_h(path):
    A = np.array(Image.open(path).convert('RGB'), dtype=np.int16)
    H, W = A.shape[:2]
    R, G, B = A[:, :, 0], A[:, :, 1], A[:, :, 2]
    skin = (R > 95) & (R > G + 14) & (G >= B - 6) & (R - B > 26)
    # the head is the top of the FIGURE, found in the central band of the frame: a dark-blob search
    # picks up the cable machine's weight stack on the cable pages (it is the darkest thing in
    # frame), so the search is anchored to the body instead.
    ink = (np.abs(A - BG).max(axis=2) > 18)
    x0b, x1b = int(0.28 * W), int(0.72 * W)
    band_ink = ink[:, x0b:x1b]
    rows = np.where(band_ink.any(axis=1))[0]
    if len(rows) == 0:
        return None, None
    y0h = int(rows.min())
    # hair width = the widest dark run in the first rows under the top
    dark = A.max(axis=2) < 95
    seg = dark[y0h:y0h + 14, x0b:x1b]
    cols = np.where(seg.any(axis=0))[0]
    if len(cols) == 0:
        return None, None
    x0, x1 = x0b + int(cols.min()), x0b + int(cols.max())
    if x1 - x0 < 12:
        return None, None
    hw = float(x1 - x0)
    cx = (x0 + x1) / 2.
    band = skin[:, int(max(0, cx - 0.45 * hw)):int(min(W, cx + 0.45 * hw))]
    widths = band.sum(axis=1).astype(float)
    lo, hi = y0h, min(H, int(y0h + 1.55 * hw))
    seg = widths[lo:hi]
    if len(seg) == 0 or seg.max() <= 0:
        return None, None
    face_max = float(seg.max())
    ok = seg >= 0.60 * face_max
    # the chin is where the FIRST contiguous skin run under the hair ends: taking the LAST row over
    # the threshold runs the search down the chest and inflates the head (measured 282-315 px where
    # the head is ~100-180).
    rows = np.where(ok)[0]
    if len(rows) == 0:
        return None, None
    chin = int(lo + rows.max())
    return float(chin - y0h + 1), (y0h, chin, int(hw))


if __name__ == '__main__':
    for p in sys.argv[1:]:
        h, info = head_h(p)
        print('%-52s head=%s %s' % (p.split('/')[-1], ('%.1f' % h) if h else 'NONE', info))
