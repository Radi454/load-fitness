#!/usr/bin/env python3
"""headwidth.py <cell.png> [...]  -- head width: the widest skin run across the face.

Main's decision (2026-12-14 00:45): the library reference is head WIDTH, not height. Width needs no
chin, no hair-to-outline separation: take the widest horizontal skin run in the head region and stop.

Definition, identical on every page:
  * skin mask (R>95, R>G+14, G>=B-6, R-B>26)
  * only the central band of the frame (0.30-0.70 of the width) so the hands and the machine are out
  * the head starts at the topmost skin row inside that band
  * head width = the widest skin run found in the first 0.45 * (band skin height) rows below it
  * if nothing is found, print NONE and let the page go to manual review (never guess)
"""
import sys
import numpy as np
from PIL import Image

BG = 236


def head_width(path):
    A = np.array(Image.open(path).convert('RGB'), dtype=np.int16)
    H, W = A.shape[:2]
    R, G, B = A[:, :, 0], A[:, :, 1], A[:, :, 2]
    skin = (R > 95) & (R > G + 14) & (G >= B - 6) & (R - B > 26)
    x0, x1 = int(0.30 * W), int(0.70 * W)
    band = skin[:, x0:x1]
    rows = np.where(band.any(axis=1))[0]
    if len(rows) == 0:
        return None, None
    y0 = int(rows.min())
    span = int(rows.max() - y0)
    win = max(8, int(0.45 * span))
    best, besty = 0, y0
    for y in range(y0, min(H, y0 + win)):
        r = band[y]
        if not r.any():
            continue
        # widest contiguous run in this row
        idx = np.where(r)[0]
        splits = np.where(np.diff(idx) > 3)[0]
        starts = np.r_[0, splits + 1]
        ends = np.r_[splits, len(idx) - 1]
        for a, b in zip(starts, ends):
            w = int(idx[b] - idx[a] + 1)
            if w > best:
                best, besty = w, y
    return (float(best) if best else None), (y0, besty, x0, x1)


if __name__ == '__main__':
    for p in sys.argv[1:]:
        w, info = head_width(p)
        print('%-52s headw=%s %s' % (p.split('/')[-1], ('%.1f' % w) if w else 'NONE', info))
